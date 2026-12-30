// Stands in for webpack (buildScripts.test.ts): prints which build the config asks for, and makes none.
const path = require("node:path");
console.log(require(path.resolve(process.argv.at(-1))).mode);
