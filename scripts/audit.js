// AD-38: fails on a high or critical advisory in a production dependency, unless audit-exceptions.json accepts it
// with a reason and a review-by date. With --all: on a critical one in any package, the build and test tools included.
// Needs only Node, npm and package-lock.json (no install).
// Exit codes: 0 = pass, 1 = an advisory or an exception needs a decision, 2 = the audit itself could not run.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const EXCEPTIONS_FILE = path.join(__dirname, "audit-exceptions.json");
const GHSA_ID = /^GHSA(-[a-z0-9]{4}){3}$/;
// Everything else blocks, so a severity npm adds later isn't let through unseen.
const NOT_BLOCKING = ["info", "low", "moderate"];

const PRODUCTION = {
    command: "npm audit --omit=dev --json",
    notBlocking: NOT_BLOCKING,
    what: "high or critical advisory in production dependencies",
};
// The tools never run on a server, and a "high" there is mostly a slow pattern fed by our own files. A package that was
// taken over is reported as critical: that one runs on our computers and in the CI.
const ALL = {
    command: "npm audit --json",
    notBlocking: [...NOT_BLOCKING, "high"],
    what: "critical advisory in any package, the build and test tools included",
};

function isRealDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** The accepted advisories. Throws on an entry without an id of the right form, a reason or a real review-by date. */
function parseExceptions(text, file = "audit-exceptions.json", idForm = GHSA_ID) {
    const entries = JSON.parse(text);
    if (!Array.isArray(entries)) throw new Error(`${file}: expected a list`);
    const seen = new Set();
    for (const entry of entries) {
        const { id, reason, reviewBy } = entry ?? {};
        if (typeof id !== "string" || !idForm.test(id)) throw new Error(`${file}: not a valid id: ${id}`);
        if (seen.has(id)) throw new Error(`${file}: ${id} is listed twice`);
        if (typeof reason !== "string" || !reason.trim()) throw new Error(`${file}: ${id} has no reason`);
        if (!isRealDate(reviewBy)) throw new Error(`${file}: ${id} needs a reviewBy date (YYYY-MM-DD)`);
        seen.add(id);
    }
    return entries;
}

/** Each advisory once, with its own severity. Throws when the output isn't an audit report (npm's error JSON). */
function parseReport(text) {
    let report;
    try {
        report = JSON.parse(text);
    } catch {
        throw new Error("npm audit gave no JSON");
    }
    const list = report?.vulnerabilities;
    if (report?.auditReportVersion !== 2 || typeof list !== "object" || !list || Array.isArray(list)) {
        throw new Error(`npm audit gave no report: ${report?.message ?? report?.error?.summary ?? "unknown format"}`);
    }
    const advisories = new Map();
    for (const { via } of Object.values(list)) {
        for (const advisory of via) {
            // A plain name only points to the package that has the advisory, which has its own entry.
            if (typeof advisory === "string") continue;
            const { source, name, severity, title, url } = advisory;
            const id = /GHSA(-[a-z0-9]{4}){3}/.exec(url ?? "")?.[0] ?? `npm:${source}`;
            advisories.set(id, { id, name, severity, title, url });
        }
    }
    return [...advisories.values()];
}

/** `today` is YYYY-MM-DD; an exception still counts on its review-by day. */
function judge(advisories, exceptions, today, notBlocking = NOT_BLOCKING) {
    const reported = new Set(advisories.map(({ id }) => id));
    const accepted = new Set(exceptions.map(({ id }) => id));
    return {
        blocking: advisories.filter(({ id, severity }) => !notBlocking.includes(severity) && !accepted.has(id)),
        overdue: exceptions.filter(({ id, reviewBy }) => reported.has(id) && reviewBy < today),
        unused: exceptions.filter(({ id }) => !reported.has(id)),
        accepted: exceptions.filter(({ id, reviewBy }) => reported.has(id) && reviewBy >= today),
    };
}

function npmAudit(command) {
    // One fixed command through the shell: on Windows npm is a .cmd file, which can't be started without one.
    // npm exits 1 both for findings and for its own failure, so only the output tells them apart.
    const { stdout, stderr, error } = spawnSync(command, {
        cwd: path.join(__dirname, ".."),
        shell: true,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
    });
    if (error) throw error;
    if (!stdout.trim()) throw new Error(`npm audit gave no output: ${stderr.trim()}`);
    return stdout;
}

/** Prints the verdict and returns the exit code. */
function run({ audit, exceptions, today, log, scope = PRODUCTION }) {
    let result;
    try {
        result = judge(parseReport(audit(scope.command)), parseExceptions(exceptions()), today, scope.notBlocking);
    } catch (error) {
        log(`Dependency audit could not run: ${error.message}`);
        return 2;
    }
    for (const { id, reviewBy } of result.accepted) log(`accepted  ${id} (review by ${reviewBy})`);
    for (const { id } of result.unused)
        log(`unused    ${id}: not reported here; remove it from audit-exceptions.json unless the other audit names it`);
    for (const { id, reviewBy, reason } of result.overdue)
        log(`OVERDUE   ${id}: review was due ${reviewBy} (${reason})`);
    for (const { id, name, severity, title, url } of result.blocking) {
        log(`BLOCKING  ${id} ${severity} in ${name}: ${title}${url ? ` ${url}` : ""}`);
    }
    if (result.blocking.length + result.overdue.length === 0) {
        log(`Dependency audit passed: no open ${scope.what}.`);
        return 0;
    }
    log(
        "Dependency audit failed: update the package, or accept the advisory in scripts/audit-exceptions.json with a reason."
    );
    return 1;
}

module.exports = { ALL, judge, parseExceptions, run };

if (require.main === module) {
    process.exitCode = run({
        audit: npmAudit,
        exceptions: () => fs.readFileSync(EXCEPTIONS_FILE, "utf8"),
        today: new Date().toISOString().slice(0, 10),
        log: console.log,
        scope: process.argv.includes("--all") ? ALL : PRODUCTION,
    });
}
