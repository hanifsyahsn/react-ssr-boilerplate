// AD-38: looks for known holes in everything of the Docker image that isn't an npm package: Alpine's own, and Node.
// Fails on a high or critical one that has a fix, unless audit-image-exceptions.json accepts it with a reason and a
// review-by date. Builds the image itself. Needs Docker and the network (the list of holes, about 100 MB, is kept in the
// volume image-audit-db for the next time).
// Exit codes: 0 = pass, 1 = something needs a decision, 2 = the check itself could not run.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { judge, parseExceptions } = require("./audit");

const EXCEPTIONS_FILE = "audit-image-exceptions.json";
// Grype 0.124.0, by its digest: a tag can be moved to another image. It gets the saved image to read, never Docker
// itself or this folder: a scanner that turns bad finds nothing to take or change.
const SCANNER = "ghcr.io/anchore/grype@sha256:4a04a5aa499cf7b31034a7a64adc098d642ab35b76535db878503dfacf8e9a77";
// Everything else blocks, so a severity that is added later isn't let through unseen.
const NOT_BLOCKING = ["Negligible", "Low", "Medium", "Unknown"];

/** Each hole once per package, without the npm packages: `audit:prod` looks at those. */
function parseScan(text) {
    let scan;
    try {
        scan = JSON.parse(text);
    } catch {
        throw new Error("the scanner gave no JSON");
    }
    // Without the system's name it can't know the system's packages, and finds nothing wrong with any image
    if (!Array.isArray(scan?.matches) || !scan.distro?.name) throw new Error("the scanner did not recognise the image");
    return scan.matches
        .filter(({ artifact }) => artifact.type !== "npm")
        .map(({ vulnerability: { id, severity, fix }, artifact: { name, version } }) => ({
            id,
            name: `${name} ${version}`,
            severity,
            fixedIn: fix?.state === "fixed" ? fix.versions.join(" or ") || "a newer version" : undefined,
        }));
}

/** Prints the verdict and returns the exit code. */
function run({ scan, exceptions, today, log }) {
    let found;
    let result;
    try {
        const accepted = parseExceptions(exceptions(), EXCEPTIONS_FILE, /^(CVE-\d{4}-\d{4,}|GHSA(-[a-z0-9]{4}){3})$/);
        found = parseScan(scan());
        result = judge(found, accepted, today, NOT_BLOCKING);
    } catch (error) {
        log(`Image audit could not run: ${error.message}`);
        return 2;
    }
    const blocking = result.blocking.filter(({ fixedIn }) => fixedIn);
    const waiting = new Set(result.blocking.filter(({ fixedIn }) => !fixedIn).map(({ id }) => id));
    for (const { id, reviewBy } of result.accepted) log(`accepted  ${id} (review by ${reviewBy})`);
    for (const { id } of result.unused) log(`unused    ${id}: no longer reported, remove it from ${EXCEPTIONS_FILE}`);
    for (const id of waiting) log(`no fix    ${id}: nothing to do until there is one`);
    for (const { id, reviewBy, reason } of result.overdue)
        log(`OVERDUE   ${id}: review was due ${reviewBy} (${reason})`);
    for (const { id, name, severity, fixedIn } of blocking)
        log(`BLOCKING  ${id} ${severity} in ${name}, fixed in ${fixedIn}`);
    if (blocking.length + result.overdue.length === 0) {
        log("Image audit passed: no high or critical hole that has a fix.");
        return 0;
    }
    log(`Image audit failed: move NODE_IMAGE on (AD-36), or accept it in scripts/${EXCEPTIONS_FILE} with a reason.`);
    return 1;
}

function docker(...args) {
    const { status, stdout, stderr, error } = spawnSync("docker", args, {
        cwd: path.join(__dirname, ".."),
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
    });
    if (error) throw error;
    if (status !== 0) throw new Error(`docker ${args[0]} failed: ${stderr.trim().slice(-2000)}`);
    return stdout;
}

/** The scanner's answer about the image that the Dockerfile builds now. Leaves nothing behind but its list of holes. */
function scanImage() {
    const image = `image-audit-${process.pid}`;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "image-audit-"));
    try {
        docker("build", "--quiet", "--tag", image, ".");
        docker("save", "--output", path.join(folder, "image.tar"), image);
        const mounts = ["--volume", `${folder}:/scan:ro`, "--volume", "image-audit-db:/db"];
        const settings = ["--env", "GRYPE_DB_CACHE_DIR=/db", "--env", "GRYPE_CHECK_FOR_APP_UPDATE=false"];
        const grype = [SCANNER, "docker-archive:/scan/image.tar", "--quiet", "--output", "json"];
        return docker("run", "--rm", ...mounts, ...settings, ...grype);
    } finally {
        spawnSync("docker", ["rmi", "--force", image]);
        fs.rmSync(folder, { recursive: true, force: true });
    }
}

module.exports = { run };

if (require.main === module) {
    process.exitCode = run({
        scan: scanImage,
        exceptions: () => fs.readFileSync(path.join(__dirname, EXCEPTIONS_FILE), "utf8"),
        today: new Date().toISOString().slice(0, 10),
        log: console.log,
    });
}
