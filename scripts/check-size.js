// AD-10: what a visitor has to download for a page, against the budget in size-budget.json (kB, as sent: Brotli).
// A page gets slow one harmless package at a time; this names the change that did it. `npm run check:size` builds first.
const fs = require("node:fs");
const path = require("node:path");

const kB = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;

/** Bytes as sent of what every page loads (packages, app, styles) and of each page's own code. */
function measure(client, assets) {
    const total = (files) =>
        files.reduce((sum, file) => {
            const built = path.join(client, file);
            // Copies made by webpack.precompress.js, of all but the smallest files
            return sum + fs.statSync(fs.existsSync(`${built}.br`) ? `${built}.br` : built).size;
        }, 0);
    return {
        everyPage: total([...assets.js, assets.css]),
        pages: Object.fromEntries(Object.entries(assets.pages).map(([name, files]) => [name, total(files)])),
    };
}

/** What is over the budget, in words. */
function overBudget({ everyPage, pages }, budget) {
    for (const key of ["everyPage", "onePage"]) {
        if (!(Number.isFinite(budget[key]) && budget[key] > 0))
            throw new Error(`size-budget.json needs "${key}" in kB`);
    }
    const over = [];
    if (everyPage > budget.everyPage * 1000)
        over.push(`what every page loads: ${kB(everyPage)}, the budget is ${budget.everyPage} kB`);
    for (const [name, size] of Object.entries(pages)) {
        if (size > budget.onePage * 1000)
            over.push(`the page "${name}": ${kB(size)}, the budget is ${budget.onePage} kB`);
    }
    return over;
}

function main(dist, budgetFile, log) {
    const measured = measure(
        path.join(dist, "client"),
        JSON.parse(fs.readFileSync(path.join(dist, "client-assets.json"), "utf8"))
    );
    const over = overBudget(measured, JSON.parse(fs.readFileSync(budgetFile, "utf8")));
    const [name, size] = Object.entries(measured.pages).sort(([, a], [, b]) => b - a)[0];
    log(`Every page loads ${kB(measured.everyPage)}; the largest page's own code is ${kB(size)} ("${name}").`);
    for (const line of over) log(`Over the budget: ${line}`);
    if (over.length > 0)
        log("Load it later or drop it. If it is worth it, raise scripts/size-budget.json and say why.");
    return over.length > 0 ? 1 : 0;
}

module.exports = { main };

if (require.main === module) {
    process.exitCode = main(path.join(__dirname, "../dist"), path.join(__dirname, "size-budget.json"), console.log);
}
