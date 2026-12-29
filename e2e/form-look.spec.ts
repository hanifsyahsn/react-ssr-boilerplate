import type { Locator, Page } from "@playwright/test";
import { errorPageHtml } from "../src/server/errorPage";
import { liveReloadClientScript } from "../src/server/liveReload";
import { expect, open, signIn, submitPassword, test } from "./fixtures";

// Fields and buttons look like fields and buttons (form-look.md). Tailwind's reset takes the browser's own look away and
// axe doesn't notice that a box can't be seen, so this measures it: WCAG 1.4.11 asks for 3:1 against what is around it.

test.use({ viewport: { width: 360, height: 700 } });

interface Look {
    name: string;
    /** The box's edge (its border, or its own colour) against what is behind it. */
    edge: number;
    /** The text against the box. */
    text: number;
    height: number;
    fontSize: number;
}

const CONTROLS = "input, select, textarea, button";

/** What a visitor sees of every `selector` in `scope`; tick boxes, the link-like button and the eye left out. */
async function looks(scope: Locator, selector = CONTROLS): Promise<Look[]> {
    return scope.evaluate((root, wanted) => {
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        /** Any CSS colour as red, green, blue, laid over `under`. */
        const paint = (color: string, under: number[]): number[] => {
            if (!canvas) throw new Error("no canvas");
            canvas.fillStyle = `rgb(${under.join(",")})`;
            canvas.fillRect(0, 0, 1, 1);
            canvas.fillStyle = color;
            canvas.fillRect(0, 0, 1, 1);
            return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        const luminance = (rgb: number[]) => {
            const [r, g, b] = rgb.map((v) =>
                v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4
            );
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const contrast = (a: number[], b: number[]) => {
            const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
            return (high + 0.05) / (low + 0.05);
        };
        const behind = (element: Element | null): number[] =>
            element ? paint(getComputedStyle(element).backgroundColor, behind(element.parentElement)) : [255, 255, 255];

        return [...root.querySelectorAll<HTMLElement>(wanted)]
            .filter(
                (el) => !el.matches('[type="checkbox"], [type="radio"], .login-link-button, .password-input-toggle')
            )
            .map((el) => {
                const style = getComputedStyle(el);
                const around = behind(el.parentElement);
                const box = paint(style.backgroundColor, around);
                const border =
                    Number.parseFloat(style.borderTopWidth) >= 1
                        ? contrast(paint(style.borderTopColor, box), around)
                        : 1;
                return {
                    name: el.id || el.textContent?.trim() || el.tagName,
                    edge: Math.max(border, contrast(box, around)),
                    text: contrast(paint(style.color, box), box),
                    height: el.getBoundingClientRect().height,
                    fontSize: Number.parseFloat(style.fontSize),
                };
            });
    }, selector);
}

async function expectVisibleBoxes(scope: Locator, atLeast: number, selector = CONTROLS): Promise<void> {
    const found = await looks(scope, selector);
    expect(found.length).toBeGreaterThanOrEqual(atLeast);
    for (const { name, edge, text, height, fontSize } of found) {
        expect(edge, `${name}: its edge against the page`).toBeGreaterThanOrEqual(3);
        expect(text, `${name}: its text`).toBeGreaterThanOrEqual(4.5);
        expect(height, `${name}: high enough for a finger`).toBeGreaterThanOrEqual(44);
        expect(fontSize, `${name}: smaller text makes an iPhone zoom in`).toBeGreaterThanOrEqual(16);
    }
}

for (const [path, controls] of [
    ["/auth/login", 3],
    ["/auth/register", 4],
    ["/auth/forgot-password", 2],
    ["/reset-password?token=e2e", 2],
] as const) {
    test(`${path}: every field and button is a box one can see`, async ({ page }) => {
        await open(page, path);
        await expectVisibleBoxes(page.locator("main"), controls);
    });
}

test("the code step and the account pages: every field and button is a box one can see", async ({ page }) => {
    await open(page, "/auth/login");
    await submitPassword(page);
    await expect(page.getByLabel("Sign-in code")).toBeVisible();
    // "Send a new code" is off for a minute, and what is off may be pale: only the form counts here.
    await expectVisibleBoxes(page.locator("main form"), 2);
    await open(page, "/auth/login");
    await signIn(page);
    await expectVisibleBoxes(page.locator("nav"), 1);
    await open(page, "/account/password");
    await expectVisibleBoxes(page.locator("main"), 3);
    await open(page, "/account/devices");
    await expect(page.getByRole("list", { name: "Signed-in devices" })).toBeVisible();
    await expectVisibleBoxes(page.locator("main"), 1);
});

test("the parts of a form stand apart, and nothing sticks out of a small phone", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, "/auth/login");
    const box = async (target: Locator) => (await target.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    const email = await box(page.getByLabel("Email"));
    const label = await box(page.locator('label[for="password"]'));
    const hint = await box(page.locator("#trust-device-hint"));
    const send = await box(page.getByRole("button", { name: "Log in" }));
    expect(label.y - (email.y + email.height)).toBeGreaterThanOrEqual(8);
    expect(send.y - (hint.y + hint.height)).toBeGreaterThanOrEqual(8);
    expect(email.x).toBeGreaterThanOrEqual(12);
    expect(email.x + email.width).toBeLessThanOrEqual(308);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(320);
});

/** A page of its own with the app's real stylesheet: kinds of controls no page has yet. */
async function openControls(page: Page, body: string): Promise<void> {
    await open(page, "/auth/login");
    const stylesheet = await page.locator('link[rel="stylesheet"]').first().getAttribute("href");
    await page.route("**/controls", (route) =>
        route.fulfill({
            contentType: "text/html",
            body: `<!DOCTYPE html><html lang="en"><head><title>Controls</title><link rel="stylesheet" href="${stylesheet}"></head><body><main>${body}</main></body></html>`,
        })
    );
    await page.goto("/controls");
}

const css = (target: Locator, property: string) =>
    target.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);

test("a list, a long text, a date and a button nobody styled get the same look", async ({ page }) => {
    await openControls(
        page,
        `<select id="s"><option>One</option></select><textarea id="t"></textarea><input id="d" type="date">
         <input id="n"><button type="button">Plain</button><button type="submit">Send</button>`
    );
    await expectVisibleBoxes(page.locator("main"), 6);
});

test("text inside the main button can be read, in a span too", async ({ page }) => {
    await openControls(page, `<button type="submit">Send <span>now</span></button>`);
    const button = page.getByRole("button");
    expect(await css(button.locator("span"), "color")).toBe(await css(button, "color"));
});

test("a tick box stays a tick box, not a wide field", async ({ page }) => {
    await openControls(page, `<input type="checkbox"><input type="radio">`);
    for (const role of ["checkbox", "radio"] as const) {
        const { width, height } = (await page.getByRole(role).boundingBox()) ?? { width: 0, height: 0 };
        expect(width, role).toBeGreaterThan(0);
        expect(width, role).toBeLessThanOrEqual(24);
        expect(height, role).toBeLessThanOrEqual(24);
    }
});

test("a field with an error, and a control that is off, look different", async ({ page }) => {
    await openControls(
        page,
        `<input id="ok"><input id="wrong" aria-invalid="true"><input id="off" disabled>
         <button type="submit">On</button><button type="submit" disabled>Off</button><button type="button" aria-disabled="true">Busy</button>`
    );
    expect(await css(page.locator("#wrong"), "border-top-color")).toBe("rgb(201, 42, 58)");
    expect(await css(page.locator("#off"), "background-color")).not.toBe(
        await css(page.locator("#ok"), "background-color")
    );
    for (const name of ["Off", "Busy"]) {
        expect(Number(await css(page.getByRole("button", { name }), "opacity")), name).toBeLessThan(1);
    }
    expect(await css(page.getByRole("button", { name: "On" }), "opacity")).toBe("1");
});

test("whoever uses the keyboard sees where they are, on a light and on a dark background", async ({ page }) => {
    await openControls(
        page,
        `<input id="field"><button id="plain" type="button">Plain</button><button id="main" type="submit">Send</button><input id="tick" type="checkbox">
         <div class="password-input"><input><button id="eye" type="button" class="password-input-toggle">Eye</button></div>`
    );
    for (const id of ["field", "plain", "main", "tick", "eye"]) {
        const control = page.locator(`#${id}`);
        expect(await css(control, "outline-style"), `${id} without the focus`).toBe("none");
        await page.keyboard.press("Shift"); // from now on the browser takes the visitor for a keyboard user
        await control.focus();
        expect(await css(control, "outline-style"), id).toBe("solid");
        expect(await css(control, "outline-width"), id).toBe("2px");
        expect(await css(control, "outline-color"), id).toBe("rgb(10, 58, 64)");
        // The dark ring can't be seen on a dark page, the white one next to it can. The eye is always on a white field,
        // and Safari draws no shadow around its own tick box.
        if (id !== "eye" && id !== "tick") expect(await css(control, "box-shadow"), id).toContain("rgb(255, 255, 255)");
    }
});

test("a button with a look of its own keeps it: the link-like one and the password's eye", async ({ page }) => {
    await openControls(
        page,
        `<button type="button" class="login-link-button">Back</button>
         <div class="password-input"><input><button type="button" class="password-input-toggle">Eye</button></div>`
    );
    for (const name of ["Back", "Eye"]) {
        const button = page.getByRole("button", { name });
        expect(await css(button, "border-top-width"), name).toBe("0px");
        expect(await css(button, "background-color"), name).toBe("rgba(0, 0, 0, 0)");
    }
    expect(await css(page.getByRole("button", { name: "Back" }), "text-decoration-line")).toBe("underline");
});

test("the banner about a new version can be read, and its buttons can be seen", async ({ page }) => {
    await page.route("**/__livereload", (route) =>
        route.fulfill({ contentType: "text/event-stream", body: "retry: 1\ndata: the-new-build\n\n" })
    );
    await page.clock.install();
    await openControls(page, `<script>${liveReloadClientScript("prompt", false, "the-old-build")}</script>`);
    await page.clock.fastForward("05:00"); // when it asks
    const banner = page.getByRole("alert");
    await expect(banner).toContainText("A new version is available.");
    await expectVisibleBoxes(banner, 2);
    const [message] = await looks(banner, "#__livereload-prompt > :first-child");
    expect(message.name).toBe("A new version is available.");
    expect(message.text).toBeGreaterThanOrEqual(4.5);
});

test("the page for a server error, which has a style of its own, has a button one can see", async ({
    page,
    problems,
}) => {
    await page.route("**/broken", (route) =>
        route.fulfill({ status: 500, contentType: "text/html", body: errorPageHtml("e2e") })
    );
    await page.goto("/broken");
    await expectVisibleBoxes(page.locator("main"), 1, "a");
    // The browser's own line about the status 500, and nothing else.
    await expect.poll(() => problems.length).toBe(1);
    expect(problems.splice(0)[0]).toContain("status of 500");
});

test("a heading looks like one, and a smaller one is smaller", async ({ page }) => {
    await openControls(page, `<h1>One</h1><h2>Two</h2><h3>Three</h3><p>Text</p>`);
    const size = async (name: string) =>
        Number.parseFloat(await css(page.getByText(name, { exact: true }), "font-size"));
    const [one, two, three, text] = [await size("One"), await size("Two"), await size("Three"), await size("Text")];
    expect(one).toBeGreaterThan(two);
    expect(two).toBeGreaterThan(three);
    expect(three).toBeGreaterThan(text);
    for (const level of [1, 2, 3]) {
        expect(
            Number(await css(page.getByRole("heading", { level }), "font-weight")),
            `h${level}`
        ).toBeGreaterThanOrEqual(600);
    }
});

test("a very long word in a heading wraps instead of widening the page", async ({ page }) => {
    await openControls(
        page,
        `<div style="display:flex"><h1>${"Donaudampfschifffahrt".repeat(4)}</h1></div><h4>A <span>part</span></h4>`
    );
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360);
    expect(await css(page.getByText("part"), "color")).toBe(
        await css(page.getByRole("heading", { level: 4 }), "color")
    );
});

test("a short heading next to a long text is never cut inside a word", async ({ page }) => {
    await openControls(
        page,
        `<div style="display:flex"><h2>Settings</h2><p>${"Your account, devices and more. ".repeat(6)}</p></div>`
    );
    const { height } = await page.getByRole("heading", { level: 2 }).evaluate((h) => {
        const range = document.createRange();
        range.selectNodeContents(h);
        return { height: range.getBoundingClientRect().height };
    });
    expect(height).toBeLessThan(40); // one line of 25 px, not two
});

test("a link in a page is underlined, not only another colour, and shows the keyboard's place", async ({ page }) => {
    await open(page, "/auth/login");
    for (const name of ["Forgot password?", "Create an account"]) {
        const link = page.getByRole("link", { name });
        expect(await css(link, "text-decoration-line"), name).toBe("underline");
        await page.keyboard.press("Shift");
        await link.focus();
        expect(await css(link, "outline-color"), name).toBe("rgb(10, 58, 64)");
        expect(await css(link, "box-shadow"), name).toContain("rgb(255, 255, 255)");
    }
});

test("in the navigation only the page one is on is underlined", async ({ page }) => {
    await open(page, "/auth/login");
    const line = (name: string) =>
        css(page.locator("nav").getByRole("link", { name, exact: true }), "text-decoration-line");
    expect(await line("Home")).toBe("none");
    expect(await line("Login")).toBe("underline");
});

test("a link keeps the colour of the text around it, so it can be read on a dark page too", async ({ page }) => {
    await openControls(
        page,
        `<div style="background:#343a40;color:#fff">See <a href="/">the <span>list</span></a></div>`
    );
    expect(await css(page.getByRole("link"), "color")).toBe("rgb(255, 255, 255)");
    expect(await css(page.getByRole("link").locator("span"), "color")).toBe("rgb(255, 255, 255)");
});
