/**
 * AD-13: the app version, `package.json` `version` at build time (the only source; see `.claude/rules/versioning.md`).
 * Shown in the footer on every page. Read it here, never `__APP_VERSION__` directly, and never import package.json
 * into client code: that would ship the whole file (dependency list included) in the bundle.
 */
export const APP_VERSION: string = __APP_VERSION__;
