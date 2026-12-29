// AD-36: fails when a newer release of the Node in the Dockerfile fixes a security hole. The image is pinned, so it
// never changes by itself, and npm audit knows only packages. Needs the network, no install.
// Exit codes: 0 = pass, 1 = the Dockerfile needs a newer Node, 2 = the check itself could not run.
const fs = require("node:fs");
const path = require("node:path");

/** Node's own list of releases; `security` is true for one that fixes a hole. */
const RELEASES_URL = "https://nodejs.org/dist/index.json";

const parts = (version) => version.replace(/^v/, "").split(".").map(Number);

function isNewer(a, b) {
    const [left, right] = [parts(a), parts(b)];
    const at = left.findIndex((number, i) => number !== right[i]);
    return at !== -1 && left[at] > right[at];
}

/** Prints the verdict and returns the exit code. */
async function run({ dockerfile, releases, log }) {
    let used;
    let list;
    try {
        used = /^ARG NODE_IMAGE=node:(\d+\.\d+\.\d+)-/m.exec(dockerfile())?.[1];
        if (!used) throw new Error("no exact Node version in the Dockerfile (ARG NODE_IMAGE=node:x.y.z-...)");
        list = await releases();
        // Also when the list has another form one day: then this check would pass for ever.
        if (
            !Array.isArray(list) ||
            !list.some(({ version, security }) => version === `v${used}` && typeof security === "boolean")
        ) {
            throw new Error(`Node ${used} is not in Node's list of releases`);
        }
    } catch (error) {
        log(`Node check could not run: ${error.message}`);
        return 2;
    }
    const fixes = list.filter(
        ({ version, security }) => security && parts(version)[0] === parts(used)[0] && isNewer(version, used)
    );
    if (fixes.length === 0) {
        log(`Node check passed: no newer security release than ${used}.`);
        return 0;
    }
    for (const { version, date } of fixes) log(`SECURITY  ${version} (${date})`);
    log(
        `Node check failed: the Dockerfile uses ${used}. Move NODE_IMAGE to the newest release (build.md, "Node version").`
    );
    return 1;
}

module.exports = { run };

if (require.main === module) {
    run({
        dockerfile: () => fs.readFileSync(path.join(__dirname, "../Dockerfile"), "utf8"),
        releases: async () => {
            const res = await fetch(RELEASES_URL, { signal: AbortSignal.timeout(30_000) });
            if (!res.ok) throw new Error(`${RELEASES_URL} answered ${res.status}`);
            return res.json();
        },
        log: console.log,
    }).then((code) => {
        process.exitCode = code;
    });
}
