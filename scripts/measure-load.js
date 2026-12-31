// How many visitors one server process can take: `npm run measure:load` (builds first), or
// `npm run measure:load -- --seconds 10`. Starts the production server with a stand-in backend and asks as fast as it can.
// Exit code 1 when a request failed. Not in CI: the numbers say as much about the computer as about the app.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const PORT = 3957;
const BACKEND = PORT + 1;
const METRICS = PORT + 2;
const SIGNED_IN = { cookie: "app-access-token=measured" }; // ACCESS_COOKIE in src/service/session.ts

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Why this build says nothing about production; undefined = measure it. */
function unfit(serverBundle) {
    if (/\bjsxDEV\b/.test(serverBundle)) return "dist/ holds a development build. Run `npm run build` first.";
    return undefined;
}

/** Requests per second, and what the slowest of 2, 20 and 100 visitors waited, in ms. */
function summarize(times, seconds) {
    const sorted = [...times].sort((a, b) => a - b);
    const at = (share) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0);
    return { perSecond: Math.round(times.length / seconds), p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}

function get(port, url, options = {}) {
    return new Promise((resolve, reject) => {
        const request = http.get({ host: "127.0.0.1", port, path: url, ...options }, (response) => {
            let body = "";
            response.setEncoding("latin1");
            response.on("data", (chunk) => {
                body += chunk;
            });
            response.on("end", () => resolve({ status: response.statusCode, body }));
            response.on("error", reject);
        });
        request.on("error", reject);
    });
}

/** The backend, as far as a page load needs it: a signed-in user, after `delay` ms. `/delay/<ms>` changes that. */
function runBackend() {
    let delay = 20;
    const user = { type: "users", id: "1", attributes: { email: "demo@example.com", name: "Demo", role: "user" } };
    const answer = JSON.stringify({ jsonapi: { version: "1.1" }, data: user });
    http.createServer((req, res) => {
        if (req.url.startsWith("/delay/")) {
            delay = Number(req.url.slice("/delay/".length));
            res.end();
            return;
        }
        setTimeout(() => res.setHeader("Content-Type", "application/vnd.api+json").end(answer), delay);
    }).listen(BACKEND, "127.0.0.1");
}

/** Asks for `url` with `visitors` at once, each the next time as soon as it has its answer; gives back the failures. */
async function measure(name, url, visitors, seconds, headers = {}) {
    const agent = new http.Agent({ keepAlive: true, maxSockets: visitors });
    const times = [];
    let failed = 0;
    const start = performance.now();
    const visit = async () => {
        while (performance.now() - start < seconds * 1000) {
            const asked = performance.now();
            const { status } = await get(PORT, url, { agent, headers }).catch(() => ({ status: 0 }));
            if (status === 200) times.push(performance.now() - asked);
            else failed++;
        }
    };
    await Promise.all(Array.from({ length: visitors }, visit));
    const { perSecond, p50, p95, p99 } = summarize(times, (performance.now() - start) / 1000);
    agent.destroy();
    const memory = /^process_resident_memory_bytes (\S+)/m.exec((await get(METRICS, "/metrics")).body)?.[1];
    console.log(
        `${name.padEnd(44)} ${String(visitors).padStart(4)} at once ${String(perSecond).padStart(6)}/s   ` +
            `p50 ${p50}, p95 ${p95}, p99 ${p99} ms   ${Math.round(memory / 1e6)} MB   ${failed} failed`
    );
    return failed;
}

async function main(root, seconds) {
    const bundle = path.join(root, "dist/server/server.js");
    const reason = unfit(fs.readFileSync(bundle, "utf8"));
    if (reason) throw new Error(reason);

    const backend = spawn(process.execPath, [__filename, "--backend"], { stdio: "inherit" });
    const server = spawn(process.execPath, ["--enable-source-maps", bundle], {
        cwd: root,
        stdio: ["ignore", "ignore", "ignore"],
        env: {
            ...process.env,
            NODE_ENV: "production",
            PORT: String(PORT),
            API_BASE_URL: `http://127.0.0.1:${BACKEND}`,
            METRICS_ADDRESS: `127.0.0.1:${METRICS}`,
            MOCK_AUTH: "false",
        },
    });
    const backendTakes = (ms) => get(BACKEND, `/delay/${ms}`);
    try {
        const deadline = Date.now() + 20_000;
        while (!(await get(PORT, "/healthz").catch(() => undefined))) {
            if (Date.now() > deadline || server.exitCode !== null) throw new Error("The server doesn't start.");
            await sleep(200);
        }
        await measure("(warming up)", "/auth/login", 20, 3);

        let failed = 0;
        for (const visitors of [1, 50, 200]) failed += await measure("A page, guest", "/auth/login", visitors, seconds);
        for (const visitors of [50, 200])
            failed += await measure("A page, signed in; backend takes 20 ms", "/", visitors, seconds, SIGNED_IN);
        for (const visitors of [50, 200])
            failed += await measure("An /api call; backend takes 20 ms", "/api/me", visitors, seconds, SIGNED_IN);

        // A backend that hangs must not take the pages with it that don't need it
        await backendTakes(3000);
        const slow = measure("A page, signed in; backend takes 3 s", "/", 300, seconds * 2, SIGNED_IN);
        await sleep(1500);
        failed += await measure("Meanwhile: a page, guest", "/auth/login", 5, seconds);
        failed += await slow;
        await backendTakes(20);
        failed += await measure("Afterwards: a page, signed in", "/", 50, seconds, SIGNED_IN);
        return failed;
    } finally {
        server.kill();
        backend.kill();
    }
}

module.exports = { summarize, unfit };

if (require.main === module) {
    const option = process.argv.indexOf("--seconds");
    const seconds = option === -1 ? 5 : Number(process.argv[option + 1]);
    if (process.argv.includes("--backend")) runBackend();
    else if (!(seconds > 0)) {
        console.error("--seconds needs a number");
        process.exitCode = 1;
    } else {
        main(path.join(__dirname, ".."), seconds).then(
            (failed) => {
                if (failed > 0) console.error(`${failed} requests failed.`);
                process.exitCode = failed > 0 ? 1 : 0;
            },
            (err) => {
                console.error(err.message);
                process.exitCode = 1;
            }
        );
    }
}
