module.exports = {
    presets: [
        // The oldest browsers the app's own code is written for: the same as its packages ask for (class fields and `??=` in
        // Redux Toolkit), so neither side locks out a phone the other one still serves. Raised here, never by an update.
        ["@babel/preset-env", { targets: { chrome: "85", edge: "85", firefox: "79", ios: "14.5", safari: "14.5" } }],
        // Automatic JSX runtime, the same as tsconfig's "jsx": "react-jsx": files don't import React for JSX.
        // The classic default emits React.createElement and breaks every page with "React is not defined".
        ["@babel/preset-react", { runtime: "automatic" }],
        "@babel/preset-typescript",
    ],
};
