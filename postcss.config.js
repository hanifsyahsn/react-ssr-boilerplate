module.exports = {
    plugins: [
        require("postcss-import"),
        require("@tailwindcss/postcss"),
        require("postcss-custom-media"),
        // AD-14: plain CSS for older browsers (iOS < 16.5, Chrome < 112, many in-app WebViews), which drop nested
        // rules and `(width > 768px)` media queries, often taking the declaration after them along: flatten
        // nesting, then turn ranges into min-/max-width. Newer units (cqi, svh / dvh) need a plain fallback
        // declaration before them, written by hand (src/test/postcssPipeline.test.ts checks every source file).
        require("postcss-nesting"),
        require("postcss-media-minmax"),
        require("autoprefixer"),
    ],
};
