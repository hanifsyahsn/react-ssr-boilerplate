/**
 * AD-37: values that look like a path but can take the browser to another site. `safeNext` has to turn
 * every one into "/" before it reaches a navigation or redirect: the server's own redirects never pass the router, and
 * React Router v6 let them through.
 */
export const OFF_SITE_PATHS: [what: string, value: string][] = [
    ["a backslash host", "/\\evil.example"],
    ["a tab hiding a second slash", "/\t/evil.example"],
    ["a tab before a protocol-relative host", "\t//evil.example"],
    ["an encoded tab hiding a second slash", "/%09/evil.example"],
    ["an encoded newline hiding a second slash", "/%0A/evil.example"],
    ["an encoded backslash host", "/%5Cevil.example"],
    ["an encoded second slash", "/%2Fevil.example"],
    ["an encoded dot segment before a second slash", "/%2E%2E%2F/evil.example"],
    ["an encoded tab in a path that can't be decoded", "/%09/evil.example/%E0"],
];
