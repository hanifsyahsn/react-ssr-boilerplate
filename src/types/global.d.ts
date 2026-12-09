declare module "*.css";
declare module "serialize-javascript";

/** AD-13: `package.json` `version`, put in by webpack's DefinePlugin (both bundles) and Vitest's `define`. Read it through `src/version.ts`. */
declare const __APP_VERSION__: string;
