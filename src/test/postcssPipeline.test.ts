// @vitest-environment node
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import postcss, { type AcceptedPlugin, type ChildNode, type Root } from "postcss";
import { describe, expect, it } from "vitest";

// AD-14: the CSS that reaches the browser must work in older browsers (iOS < 16.5, Chrome < 112, in-app WebViews):
// no nested rules, no media range queries, and every newer unit behind a plain fallback.

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, "../..");
const { plugins } = require(path.join(ROOT, "postcss.config.js")) as { plugins: AcceptedPlugin[] };

/** Runs CSS through the app's PostCSS pipeline, as postcss-loader does for the file at `from`. */
async function compile(css: string, from = path.join(ROOT, "src/styles/sample.css")): Promise<Root> {
    const result = await postcss(plugins).process(css, { from });
    return result.root;
}

function sourceStylesheets(dir = path.join(ROOT, "src")): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return sourceStylesheets(full);
        return entry.name.endsWith(".css") ? [full] : [];
    });
}

type Ancestor = { type: string; name?: string; parent?: unknown };

/** The rules and at-rules a node sits in, innermost first (not the root). */
function ancestors(node: ChildNode): Ancestor[] {
    const found: Ancestor[] = [];
    for (let p = node.parent as Ancestor | undefined; p && p.type !== "root"; p = p.parent as Ancestor | undefined) {
        found.push(p);
    }
    return found;
}

/** Rules inside other rules, or selectors still carrying `&`: older browsers drop them. */
function nestedRules(root: Root): string[] {
    const found: string[] = [];
    root.walkRules((rule) => {
        if (ancestors(rule).some((a) => a.type === "rule") || rule.selector.includes("&")) found.push(rule.selector);
    });
    return found;
}

/**
 * Rules on a plain element (`p`, `span`) that set how its text looks and stand outside every `@layer`. Such a rule wins
 * from each Tailwind utility on that element, whatever comes last. `html` and `body` only pass theirs on.
 */
function textRulesOverUtilities(root: Root): string[] {
    const found: string[] = [];
    root.walkRules((rule) => {
        if (ancestors(rule).some((a) => a.type === "atrule" && a.name === "layer")) return;
        const elements = rule.selectors.filter(
            (selector) => /^[a-z][a-z0-9]*$/.test(selector) && !/^(html|body)$/.test(selector)
        );
        if (elements.length === 0) return;
        rule.walkDecls(/^(color|font.*|letter-spacing|line-height|text-.*)$/, (decl) => {
            found.push(`${elements.join(", ")} { ${decl.prop} }`);
        });
    });
    return found;
}

/** Rules on a bare field or button that give it a box and stand outside every `@layer`: they win from each utility too. */
function boxRulesOverUtilities(root: Root): string[] {
    const found: string[] = [];
    root.walkRules((rule) => {
        if (ancestors(rule).some((a) => a.type === "atrule" && a.name === "layer")) return;
        const controls = rule.selectors.filter((selector) => {
            // What stands in brackets only narrows it down: `input:where(:not([type="radio"], .wide))` is still a bare field.
            let bare = selector;
            while (/\([^()]*\)/.test(bare)) bare = bare.replace(/\([^()]*\)/g, "");
            return /^(input|select|textarea|button)\b[^\s.#>+~]*$/.test(bare);
        });
        if (controls.length === 0) return;
        rule.walkDecls(
            /^(background|border|box-shadow|cursor|height|min-height|opacity|outline|padding|width)/,
            (decl) => {
                found.push(`${controls.join(", ")} { ${decl.prop} }`);
            }
        );
    });
    return found;
}

/** `@media` queries in range syntax (`width > 768px`, `480px < width <= 768px`): older browsers drop the block. */
function rangeQueries(root: Root): string[] {
    const found: string[] = [];
    root.walkAtRules("media", (rule) => {
        if (/[<>]/.test(rule.params)) found.push(rule.params);
    });
    return found;
}

/**
 * Viewport units newer than vh / vw (small / large / dynamic, incl. min / max, logical) and container query units,
 * signed or not, any case (CSS units are case-insensitive). Not inside a word (`fade-10cqi`, `cqi-box`).
 */
const NEWER_UNIT = /(?<![\w.-])[+-]?\d*\.?\d+(?:[sld]v(?:[hwib]|min|max)|v[ib]|cq(?:[whib]|min|max))(?![\w-])/i;

function insideSupports(node: ChildNode): boolean {
    return ancestors(node).some((a) => a.type === "atrule" && a.name === "supports");
}

/**
 * Declarations using a newer unit without a fallback: a plain declaration of the same property earlier in the
 * same rule (browsers without the unit drop the later one and keep it), or an `@supports` around it. A custom
 * property (`--x: 7cqi`) is always accepted by the parser, so an earlier fallback never applies: it needs `@supports`.
 */
function missingFallbacks(root: Root): string[] {
    const found: string[] = [];
    root.walkDecls((decl) => {
        if (!NEWER_UNIT.test(decl.value) || insideSupports(decl)) return;
        const siblings = decl.parent?.nodes ?? [];
        const hasFallback =
            !decl.prop.startsWith("--") &&
            siblings
                .slice(0, siblings.indexOf(decl))
                .some((n) => n.type === "decl" && n.prop === decl.prop && !NEWER_UNIT.test(n.value));
        if (!hasFallback) found.push(`${decl.prop}: ${decl.value}`);
    });
    return found;
}

describe("PostCSS pipeline for older browsers (AD-14)", () => {
    it("flattens nested rules into plain selectors", async () => {
        const root = await compile(".menu { color: red; & a { color: blue; } .item:hover { color: green; } }");
        expect(nestedRules(root)).toEqual([]);
        expect(root.toString()).toContain(".menu a");
        expect(root.toString()).toContain(".menu .item:hover");
    });

    it("turns media range queries into min-width / max-width, custom media included", async () => {
        const root = await compile(
            "@custom-media --medium (width > 768px);\n@custom-media --xsmall (width <= 480px);\n" +
                "@media (--medium) { .a { display: flex } }\n@media (--xsmall) { .b { margin: 0 } }\n" +
                "@media (480px < width <= 768px) { .c { gap: 1px } }"
        );
        expect(rangeQueries(root)).toEqual([]);
        const media: string[] = [];
        root.walkAtRules("media", (rule) => {
            media.push(rule.params);
        });
        expect(media).toEqual([
            "(min-width: 769px)",
            "(max-width: 480px)",
            "(min-width: 481px) and (max-width: 768px)",
        ]);
    });

    it("lifts a media range query nested in a rule out to a plain query", async () => {
        const root = await compile(
            "@custom-media --medium (width > 768px);\n.menu { display: block; @media (--medium) { display: flex; } }"
        );
        expect(nestedRules(root)).toEqual([]);
        expect(rangeQueries(root)).toEqual([]);
        expect(root.toString()).toMatch(/@media \(min-width: 769px\) \{\s*\.menu \{ display: flex; \}/);
    });

    it.each(sourceStylesheets().map((file) => [path.relative(ROOT, file).split(path.sep).join("/"), file]))(
        "leaves no nested rule and no range query in %s after the pipeline",
        async (_name, file) => {
            const root = await compile(fs.readFileSync(file, "utf8"), file);
            expect(nestedRules(root)).toEqual([]);
            expect(rangeQueries(root)).toEqual([]);
        },
        30_000 // Tailwind over a whole stylesheet: on a busy machine more than the default 5 s
    );
});

describe("fallbacks for newer CSS units (AD-14)", () => {
    const check = (css: string) => missingFallbacks(postcss.parse(css));

    it("accepts a newer unit after a plain declaration of the same property", () => {
        expect(check(".shell { min-height: 100vh; min-height: 100dvh; }")).toEqual([]);
        expect(check(".t { font-size: clamp(44px, 11vw, 84px); font-size: clamp(44px, 15.5cqi, 146px); }")).toEqual([]);
    });

    it("flags a newer unit with no fallback before it", () => {
        expect(check(".shell { min-height: 100dvh; }")).toEqual(["min-height: 100dvh"]);
        expect(check(".t { font-size: 14cqi; color: red; }")).toEqual(["font-size: 14cqi"]);
    });

    it("flags a fallback that comes after the newer unit, or is for another property", () => {
        expect(check(".shell { min-height: 100svh; min-height: 100vh; }")).toEqual(["min-height: 100svh"]);
        expect(check(".shell { height: 100vh; min-height: 100lvh; }")).toEqual(["min-height: 100lvh"]);
    });

    it("accepts a newer unit inside @supports", () => {
        expect(check("@supports (font-size: 1cqi) { .t { font-size: min(2rem, 10cqi); } }")).toEqual([]);
    });

    it("flags a custom property with a newer unit outside @supports, even after a fallback", () => {
        expect(check(".r { --fs: 5vw; --fs: clamp(18px, 7.4cqi, 28px); }")).toEqual([
            "--fs: clamp(18px, 7.4cqi, 28px)",
        ]);
    });

    it("flags negative values, upper-case units and the min / max viewport units too (review B1)", () => {
        expect(check(".a { margin-top: -10dvh; }")).toEqual(["margin-top: -10dvh"]);
        expect(check(".a { transform: translateY(-50svh); }")).toEqual(["transform: translateY(-50svh)"]);
        expect(check(".a { height: 100DVH; }")).toEqual(["height: 100DVH"]);
        expect(check(".a { width: 50svmin; height: 2dvmax; }")).toEqual(["width: 50svmin", "height: 2dvmax"]);
        expect(check(".a { margin-top: -10vh; margin-top: -10dvh; }")).toEqual([]);
    });

    it("ignores the older units and look-alike words", () => {
        expect(
            check(".a { height: 100vh; width: 50vw; margin: 1vmin; grid-area: cqi-box; animation-name: fade-10cqi; }")
        ).toEqual([]);
    });

    it.each(sourceStylesheets().map((file) => [path.relative(ROOT, file).split(path.sep).join("/"), file]))(
        "every newer unit in %s has a fallback",
        (_name, file) => {
            expect(missingFallbacks(postcss.parse(fs.readFileSync(file, "utf8")))).toEqual([]);
        }
    );
});

describe("the look of plain text never beats a utility", () => {
    it("flags a text rule on an element outside a layer, and only that", () => {
        const check = (css: string) => textRulesOverUtilities(postcss.parse(css));
        expect(check("p, .hint { color: red; margin: 0; }")).toEqual(["p { color }"]);
        expect(check("@media print { span { font-weight: 600; } }")).toEqual(["span { font-weight }"]);
        expect(
            check("@layer base { p { color: red; } } html, body { font-weight: 400; } .hint { color: red; }")
        ).toEqual([]);
    });

    it.each(sourceStylesheets().map((file) => [path.relative(ROOT, file).split(path.sep).join("/"), file]))(
        "%s sets none outside a layer",
        async (_name, file) => {
            expect(textRulesOverUtilities(await compile(fs.readFileSync(file, "utf8"), file))).toEqual([]);
        },
        30_000 // Tailwind, on a busy machine
    );
});

describe("the look of fields and buttons never beats a page's own", () => {
    it("flags a box given to a bare field or button outside a layer, and only that", () => {
        const check = (css: string) => boxRulesOverUtilities(postcss.parse(css));
        expect(check("button { padding: 8px; color: red; }")).toEqual(["button { padding }"]);
        expect(check('input[type="text"]:focus, .field { border: 1px solid; }')).toEqual([
            'input[type="text"]:focus { border }',
        ]);
        const narrowed = 'input:where(:not([type="checkbox"], [type="radio"]))';
        expect(check(`${narrowed} { padding: 8px; }`)).toEqual([`${narrowed} { padding }`]);
        expect(
            check(
                "@layer base { button { padding: 8px; } } .menu > button { padding: 0; } button.wide { width: 100%; }"
            )
        ).toEqual([]);
    });

    it.each(sourceStylesheets().map((file) => [path.relative(ROOT, file).split(path.sep).join("/"), file]))(
        "%s gives none outside a layer",
        async (_name, file) => {
            expect(boxRulesOverUtilities(await compile(fs.readFileSync(file, "utf8"), file))).toEqual([]);
        },
        30_000 // Tailwind, on a busy machine
    );
});
