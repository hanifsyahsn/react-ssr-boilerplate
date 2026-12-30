// Creates a new repo from this one: a copy with the app's own name, a fresh history and without what only the
// boilerplate needs (the About demo page, this script).
//
//   npm run new-repo -- ../my-app --title "My App" [--short-name "My App"] [--description "What it is for"]
//
// The folder's name becomes the package's name. Everything is staged in the new repo, nothing is committed.
// Exit codes: 0 = done, 1 = the call is not right, nothing written, 2 = it stopped halfway.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");

const USAGE =
    'Usage: npm run new-repo -- <folder> --title "My App" [--short-name "My App"] [--description "What it is for"]';
const FIRST_VERSION = "0.0.1";
/** A home screen cuts longer names. */
const SHORT_NAME_LENGTH = 12;
/** So its line in `src/pageTitle.ts` stays the way the formatter writes it. */
const DESCRIPTION_LENGTH = 80;

const git = (folder, ...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" });

/** What is wrong with the call, in words, or nothing. */
function problemWith({ source, target, title, shortName, description }) {
    const name = path.basename(target);
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(name))
        return `"${name}" can't be a package name: small letters, digits, "-", "_" and "." only`;
    if (!title.trim() || !shortName.trim()) return "the title or the short name is empty";
    // These need escaping in one of the places the name goes to; one rule for all is easier to remember.
    for (const text of [title, shortName])
        if (/[<>&"'`\\$]|\p{Cc}/u.test(text)) return `leave < > & " ' \` \\ $ out of the name "${text}"`;
    if (!description.trim()) return "the description is empty";
    if (/["\\]|\p{Cc}/u.test(description)) return 'leave " and \\ out of the description';
    if (description.length > DESCRIPTION_LENGTH)
        return `the description is too long: one sentence, ${DESCRIPTION_LENGTH} characters at most`;
    if (shortName.length > SHORT_NAME_LENGTH)
        return `"${shortName}" is too long for a home screen: give --short-name, ${SHORT_NAME_LENGTH} characters at most`;
    const fromSource = path.relative(source, target);
    if (fromSource.split(path.sep)[0] !== ".." && !path.isAbsolute(fromSource))
        return "the new repo can't be inside this one";
    if (fs.existsSync(target) && (!fs.statSync(target).isDirectory() || fs.readdirSync(target).length > 0))
        return `${target} exists and is not an empty folder`;
    return undefined;
}

/** Changes files of the new repo. A text that isn't there exactly once stops everything: then this script is outdated. */
function editor(target) {
    const at = (file) => path.join(target, file);
    const read = (file) => fs.readFileSync(at(file), "utf8").replace(/\r\n/g, "\n");
    const write = (file, text) => {
        fs.mkdirSync(path.dirname(at(file)), { recursive: true });
        fs.writeFileSync(at(file), text);
    };
    return {
        read,
        write,
        remove: (file) => fs.rmSync(at(file), { recursive: true }),
        edit(file, ...changes) {
            let text = read(file);
            for (const [from, to] of changes) {
                const parts = text.split(from);
                if (parts.length !== 2)
                    throw new Error(`${file}: expected once, found ${parts.length - 1} times: ${from}`);
                text = parts.join(to);
            }
            write(file, text);
        },
        json(file, change) {
            const value = JSON.parse(read(file));
            change(value);
            write(file, `${JSON.stringify(value, null, 2)}\n`);
        },
    };
}

function copyTrackedFiles(source, target) {
    // Tracked files only: no .env, no node_modules, no local notes. A deleted file is still listed until it is staged.
    const files = git(source, "ls-files", "-z").split("\0").filter(Boolean);
    for (const file of files) {
        const from = path.join(source, file);
        if (!fs.existsSync(from)) continue;
        fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
        fs.copyFileSync(from, path.join(target, file));
    }
}

function rename({ edit, json }, { name, title, shortName, description }) {
    const own = (pkg) => Object.assign(pkg, { name, version: FIRST_VERSION });
    json("package.json", (pkg) => {
        own(pkg).description = description;
        delete pkg.scripts["new-repo"];
        delete pkg.scripts["check:new-repo"];
    });
    json("package-lock.json", (lock) => {
        own(lock);
        own(lock.packages[""]);
    });
    const siteDescription = '"A React app rendered on the server."';
    edit(
        "src/pageTitle.ts",
        ['SITE_NAME = "SSR Boilerplate"', `SITE_NAME = "${title}"`],
        [siteDescription, `"${description}"`]
    );
    edit(
        "public/manifest.webmanifest",
        ['"name": "SSR Boilerplate"', `"name": "${title}"`],
        ['"short_name": "Boilerplate"', `"short_name": "${shortName}"`],
        [siteDescription, `"${description}"`]
    );
}

/** The demo page asks another site for its data, from the server: not something for a real app. */
function dropAboutPage({ edit, remove }) {
    remove("src/pages/about");
    edit(
        "src/routes.ts",
        [
            'const About = lazyPage("about", () => import(/* webpackChunkName: "page-about" */ "./pages/about/About"));\n',
            "",
        ],
        ['    { path: "/about", title: "About", component: About },\n', ""]
    );
    edit("src/pages/App.tsx", [' | <NavLink to="/about">About</NavLink>', ""]);
    edit(
        "src/server/csp.ts",
        ['import { ABOUT_URL } from "../pages/about/About";\n', ""],
        ["Only the\n * About demo page's today; the", "None\n * today: the"],
        ["const CONNECT_ORIGINS = [new URL(ABOUT_URL).origin];", "const CONNECT_ORIGINS: string[] = [];"]
    );
    edit("src/server/csp.test.ts", [
        "\"connect-src 'self' https://jsonplaceholder.typicode.com\", // the About demo page's data",
        "\"connect-src 'self'\",",
    ]);
}

function dropThisScript({ read, write, edit, remove }) {
    for (const file of ["scripts/new-repo.js", "scripts/check-new-repo.sh", "src/test/newRepo.test.ts"]) remove(file);
    edit(
        "src/test/ci.test.ts",
        ['        ["new-repo", ["check:new-repo"]],\n', ""],
        ['"check:secrets", "check:new-repo"]', '"check:secrets"]']
    );
    // These two name commits of the old history.
    remove(".git-blame-ignore-revs");
    write(".gitleaksignore", `${read(".gitleaksignore").split("\n").slice(0, 2).join("\n")}\n`);
    const ci = read(".github/workflows/ci.yml");
    const job = ci.indexOf("\n  # A new repo made from this one");
    if (job === -1) throw new Error(".github/workflows/ci.yml: the job new-repo is not where it was");
    write(".github/workflows/ci.yml", ci.slice(0, job));
}

const logbook = ({ title, from }) => `# Log book

What each version of ${title} changed, newest first. One entry per version in \`package.json\`, added in the same commit as the version bump.

Types: **feature** = something new for users, **enhance** = an improvement to something that exists (or work users don't see), **fix** = a bug fix, **development** = repository housekeeping, **release** = a version that goes to production.

Versions: every change bumps the patch on \`development\`. A release to production bumps the minor in a commit of its own and gets a tag (\`v0.1.0\`).

---

## ${FIRST_VERSION} · ${new Date().toISOString().slice(0, 10)} · development

**Created from ${from}**

- The app's name, a fresh history, without the About demo page. Everything else is as it was there.
`;

/** The parts of the README that are true for every app, under a new beginning. */
function readmeOf(old, { name, title, description }) {
    const part = (heading) => {
        const start = old.indexOf(`\n## ${heading}\n`);
        if (start === -1) throw new Error(`README.md: no part "${heading}"`);
        const end = old.indexOf("\n## ", start + 1);
        return old.slice(start, end === -1 ? undefined : end).trimEnd();
    };
    return `# ${title}

${description}

## Run it

You need [Node.js](https://nodejs.org) 24. In this folder (\`${name}\`):

\`\`\`bash
npm ci
cp .env.example .env     # set API_BASE_URL, or remove the "# " in front of MOCK_AUTH=true to run without a backend
npm run dev
\`\`\`

Open http://localhost:3000.
${part("Commands")}
${part("Where things are")}

**Deploy:** \`./build.sh && ./deploy.sh\` on a server with Docker, behind nginx. Settings per server are in \`.env\`; the files stay the same everywhere.
`;
}

const ARCHITECTURE = ({ title, source, from }) => `# Decisions of the boilerplate are binding here

${title} was created from **${from}** (local copy: \`${source}\`). Its register of decisions (AD-xx), \`.claude/rules/architecture-decisions.md\` there, is the source of truth: read the row there, a copy here would go stale.

- **Global** decisions bind this repo. **Conditional** ones do as soon as the condition is met. **Optional** ones are offers.
- New code follows them now. Taking over a later change of the boilerplate happens only when the owner asks, one item at a time: read the row, the code and the LOGBOOK there since the version above, take it over with its tests, and name \`boilerplate x.y.z\` in the LOGBOOK entry here.
- A reason to do it differently: ask the owner. Either the register changes for every repo, or the exception is written down here with its reason.

**Exceptions of this repo:** none yet.
`;

const ALIGNMENT = `# Still to do since this repo was created (delete a line when it is done, the file when it is empty)

- [ ] Icons in \`public/\` are placeholders (\`icons.md\`); the colours in \`public/manifest.webmanifest\`.
- [ ] Which backend: its contract, the calls in \`src/server/apiAllowlist.ts\`, one or two login steps (AD-26), is sign-up open to everyone?
- [ ] Another language than English: \`<html lang>\` in \`src/server/render.tsx\`, the titles in \`src/routes.ts\`.
- [ ] Web push (AD-41): if the backend doesn't offer it, remove \`WebPushProvider\` / \`PushCard\` from \`App.tsx\` and \`PushSetting\` from the devices page. If it does: try a real notification on Android and on an iPhone before users get it.
- [ ] CI on this repo's own Git server, and a red job blocks the merge into \`development\` and \`production\` (AD-04). Until then run \`npm run check\`, \`npm run build\`, \`check:size\`, \`test:e2e\`, \`check:image\`, \`check:secrets\`, \`audit:prod\`, \`audit:all\` and \`audit:image\` before each push.
- [ ] Rules that still speak as the boilerplate: \`versioning.md\` (this repo deploys: patch per change, minor and tag per release), \`code-review.md\`, \`ci.md\`, \`images.md\`, \`fonts.md\`, and the lines about the About page.
- [ ] Reviewer rules in \`.agent/rules/code-review.md\` (template in \`code-review.md\`).
`;

/** The notes for AI tools stay in the folder but out of git: they speak about how the owner works, not about the app. */
function localNotes({ edit, remove, write }, app) {
    edit(".gitignore", [
        "# Local-only Claude rule: names internal derived repos (this repo is public)\n.claude/rules/derived-repos.md\n",
        "# Notes for tools stay on the computer they are for\nCLAUDE.md\nAGENTS.md\nGEMINI.md\n.claude/\ndocs/agents/\n",
    ]);
    remove(".claude/rules/new-repo.md");
    remove(".claude/rules/architecture-decisions.md");
    write(".claude/rules/boilerplate-architecture.md", ARCHITECTURE(app));
    write(".claude/rules/boilerplate-alignment.md", ALIGNMENT);
    const { read } = editor(app.target);
    const lines = read("CLAUDE.md")
        .replace("Hand-rolled React SSR boilerplate (no Next.js):", `${app.title}, a React SSR app without Next.js:`)
        .replace("No releases or tags here (AD-13,", "A release bumps the minor and gets a tag (AD-13,")
        .split("\n")
        .filter((line) => !/^\| `(new-repo|derived-repos)\.md`/.test(line) && !line.startsWith("npm run new-repo"))
        .map((line) =>
            line.startsWith("| `architecture-decisions.md`")
                ? "| `boilerplate-architecture.md` | always | the decisions this repo follows (AD-xx) and where they are |\n" +
                  "| `boilerplate-alignment.md` | always | what is still to do since the repo was created |"
                : line
        );
    write("CLAUDE.md", lines.join("\n"));
}

function firstStage(source, target) {
    // Windows has no "may be run" on a file, so git there would forget it and ./build.sh would not start on a server.
    const scripts = git(source, "ls-files", "-s")
        .split("\n")
        .filter((line) => line.startsWith("100755"))
        .map((line) => line.split("\t")[1])
        .filter((file) => fs.existsSync(path.join(target, file)));
    git(target, "init", "--quiet", "--initial-branch=development");
    git(target, "add", "--all");
    git(target, "update-index", "--chmod=+x", ...scripts);
}

/** Creates the repo in `target` from the tracked files of `source`, as they are on disk now. */
function createRepo({ source, target, title, shortName, description }) {
    const { version } = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8"));
    const from = `boilerplate ${version} (${git(source, "rev-parse", "--short", "HEAD").trim()})`;
    const app = { source, target, name: path.basename(target), title, shortName, description, from };
    const files = editor(target);
    copyTrackedFiles(source, target);
    rename(files, app);
    dropAboutPage(files);
    dropThisScript(files);
    files.write("LOGBOOK.md", logbook(app));
    files.write("README.md", readmeOf(files.read("README.md"), app));
    localNotes(files, app);
    firstStage(source, target);
    return app;
}

/** Runs the command and returns its exit code. */
function run({ args, source, cwd, log }) {
    let options;
    try {
        const { values, positionals } = parseArgs({
            args,
            allowPositionals: true,
            options: {
                title: { type: "string" },
                "short-name": { type: "string" },
                description: { type: "string" },
                // For check-new-repo.sh: also with changes that are not committed yet.
                "as-is": { type: "boolean", default: false },
            },
        });
        if (positionals.length !== 1 || values.title === undefined)
            throw new Error("the folder or the title is missing");
        const { title, "short-name": shortName = title, "as-is": asIs } = values;
        const { description = `${title}, a web app` } = values;
        options = { source, target: path.resolve(cwd, positionals[0]), title, shortName, description };
        const problem = problemWith(options);
        if (problem) throw new Error(problem);
        // The log book names the commit it was made from, so the copy must be that commit.
        if (!asIs && git(source, "status", "--porcelain", "--untracked-files=no").trim())
            throw new Error("this repo has changes that are not committed");
    } catch (error) {
        log(`No new repo: ${error.message}\n${USAGE}`);
        return 1;
    }
    try {
        const { target, name, from } = createRepo(options);
        log(`Created ${name} in ${target} from ${from}. Everything is staged, nothing is committed. Next, in that folder:
  1. npm ci && npm run check && npm run build
  2. git commit -m "[development][${FIRST_VERSION}] Create from ${from.replace(/ \(.*/, "")}"
  3. .claude/rules/boilerplate-alignment.md lists what is left: icons, backend, CI ...`);
        return 0;
    } catch (error) {
        log(`Stopped halfway: ${error.message}\nDelete ${options.target} before the next try.`);
        return 2;
    }
}

module.exports = { run };

if (require.main === module) {
    process.exitCode = run({
        args: process.argv.slice(2),
        source: path.join(__dirname, ".."),
        // npm runs a script in the repo's own folder; what was typed was meant from where it was typed.
        cwd: process.env.INIT_CWD ?? process.cwd(),
        log: console.log,
    });
}
