import crypto from "node:crypto";
import fs from "node:fs";
import type { Express, Request, Response } from "express";

// Live reload / new-version notice. The build id is a hash of the built
// bundles, so it changes on every rebuild or deploy but is identical across
// instances running the same build. In development the page keeps a stream open
// and hears of a new build at once; in production it asks now and then, so that
// open tabs hold no connections. LIVE_RELOAD picks what happens at a new build:
// "auto" reloads, "prompt" shows a banner, "off" disables it. Defaults to
// "auto" in development and "prompt" in production. A release can make "prompt" a must for older tabs: see
// src/minimumVersion.ts.
export const LIVE_RELOAD_MODES = ["auto", "prompt", "off"] as const;
export type LiveReloadMode = (typeof LIVE_RELOAD_MODES)[number];

export interface LiveReloadModeResult {
    mode: LiveReloadMode;
    /** Set when the raw value was not a known mode and the default was used. */
    warning?: string;
}

export function resolveLiveReloadMode(raw: string | undefined, isDev: boolean): LiveReloadModeResult {
    const fallback: LiveReloadMode = isDev ? "auto" : "prompt";
    const normalized = (raw || fallback).toLowerCase();
    if ((LIVE_RELOAD_MODES as readonly string[]).includes(normalized)) {
        return { mode: normalized as LiveReloadMode };
    }
    return {
        mode: fallback,
        warning: `Unknown LIVE_RELOAD="${raw}", falling back to "${fallback}" (use auto | prompt | off)`,
    };
}

/** Short content hash of the given files; a missing file hashes its path instead. */
export function computeBuildId(files: string[]): string {
    const hash = crypto.createHash("sha1");
    for (const file of files) {
        try {
            hash.update(fs.readFileSync(file));
        } catch {
            hash.update(file);
        }
    }
    return hash.digest("hex").slice(0, 12);
}

/** Whether `version` is older than `minimum`. False for anything that isn't x.y.z: nobody is stopped by mistake. */
export function isOlder(version: unknown, minimum: string): boolean {
    const parts = (value: unknown) =>
        /^(\d+)\.(\d+)\.(\d+)$/
            .exec(typeof value === "string" ? value : "")
            ?.slice(1)
            .map(Number);
    const [mine, least] = [parts(version), parts(minimum)];
    if (!mine || !least) return false;
    const at = mine.findIndex((part, i) => part !== least[i]);
    return at !== -1 && mine[at] < least[at];
}

const ENDPOINT = "/__livereload";
/** A line of the answer that a stream takes for a comment, so a tab from an older version just skips it. */
const REQUIRED = ": refresh required";

/** Development: a stream, open as long as the page is. */
const LISTEN = `
            var es, retry;
            function connect() {
                es = new EventSource("${ENDPOINT}");
                es.onmessage = function (e) {
                    var parts = e.data.split(" "); // the build, and for a hot replacement: webpack's name for it, the stylesheet
                    if (mode !== "auto" || !parts[1] || !window.__hotUpdate) return heard(parts[0]);
                    if (parts[0] === (told || buildId)) return; // the last one heard of, also while it is being taken over
                    told = parts[0];
                    window.__hotUpdate(parts[1], parts[2]).then(function (done) {
                        if (done) buildId = parts[0];
                        else location.reload();
                    });
                };
                es.onerror = function () {
                    if (es.readyState === EventSource.CLOSED) retry = setTimeout(connect, 1000);
                };
            }
            connect();

            // A page kept for the back button would hold its connection open. Over HTTP/1.1 the browser allows
            // 6 per host, so a few such pages stall the next page load. Coming back connects again.
            window.addEventListener("pagehide", function () {
                clearTimeout(retry);
                es.close();
            });
            window.addEventListener("pageshow", function (e) {
                if (e.persisted) connect();
            });`;

/** Production: one short question every 5 minutes and when the visitor comes back to the tab, never from a hidden one. */
const ASK = `
            var asked = Date.now();
            function ask() {
                if (stopped || document.visibilityState === "hidden") return;
                asked = Date.now();
                fetch("${ENDPOINT}?v=" + encodeURIComponent(version), { cache: "no-store" })
                    .then(function (res) { return res.ok ? res.text() : ""; })
                    .then(function (text) {
                        var id = /^data: (\\S+)$/m.exec(text);
                        if (id) heard(id[1], text.indexOf("${REQUIRED}") !== -1);
                    })
                    .catch(function () {}); // offline, or the server is just starting again: the next answer tells
            }
            function back() {
                if (Date.now() - asked >= 60000) ask();
            }
            setInterval(ask, 300000);
            document.addEventListener("visibilitychange", back);
            window.addEventListener("pageshow", function (e) {
                if (e.persisted) back();
            });`;

/**
 * Code of the inline script in the HTML shell; empty when live reload is off. It styles the banner through
 * `element.style`: a `style="…"` attribute in `innerHTML` violates the page's CSP (AD-40).
 * `buildId` is the build this page comes from. Taking the server's first message for it instead would miss a new version
 * that arrived between the page and that message. `version` is the app's version in this page, for the server to say
 * whether it may go on.
 */
export function liveReloadClientScript(mode: LiveReloadMode, isDev: boolean, buildId: string, version: string): string {
    if (mode === "off") return "";
    return `
        (function () {
            var mode = ${JSON.stringify(mode)};
            var buildId = ${JSON.stringify(buildId)};
            var version = ${JSON.stringify(version)};
            var told; // the last new version the visitor was told about
            var stopped; // this version may not go on

            function showPrompt() {
                if (document.getElementById("__livereload-prompt")) return;
                var bar = document.createElement("div");
                bar.id = "__livereload-prompt";
                bar.setAttribute("role", "alert");
                bar.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;display:flex;gap:12px;align-items:center;padding:10px 14px;border-radius:8px;background:#111827;color:#f9fafb;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25)";
                // Not a span: the app's stylesheet gives those a dark colour, on this dark bar.
                bar.innerHTML = '<div>A new version is available.</div>'
                    + '<button data-act="reload">Refresh</button>'
                    + '<button data-act="dismiss">Later</button>';
                bar.querySelector("[data-act=reload]").style.cssText = "padding:4px 10px;border:0;border-radius:6px;background:#f9fafb;color:#111827;cursor:pointer";
                bar.querySelector("[data-act=dismiss]").style.cssText = "padding:4px 10px;border:1px solid #6b7280;border-radius:6px;background:transparent;color:#f9fafb;cursor:pointer";
                bar.onclick = function (e) {
                    var act = e.target && e.target.getAttribute("data-act");
                    if (act === "reload") location.reload();
                    if (act === "dismiss") bar.remove();
                };
                document.body.appendChild(bar);
            }

            // Next to <body>, not in it: all of the page is out of reach then, and a dialog of the page, which puts
            // what it finds in <body> out of reach, can't do that to this one.
            function stop() {
                stopped = true;
                var bar = document.getElementById("__livereload-prompt");
                if (bar) bar.remove();
                var cover = document.createElement("div");
                cover.id = "__livereload-required";
                cover.setAttribute("role", "alertdialog");
                cover.setAttribute("aria-modal", "true");
                cover.setAttribute("aria-labelledby", "__livereload-title");
                cover.setAttribute("aria-describedby", "__livereload-text");
                cover.style.cssText = "position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto;background:rgba(17,24,39,.75);font:16px/1.5 system-ui,sans-serif";
                cover.innerHTML = '<div><div id="__livereload-title">Please refresh to continue</div>'
                    + "<div id='__livereload-text'>A new version is out and this page can't go on with the old one. Anything you haven't saved here will be lost.</div>"
                    + '<button type="button">Refresh</button></div>';
                cover.firstChild.style.cssText = "max-width:400px;margin:auto;padding:24px;border-radius:12px;background:#fff;color:#111827";
                cover.querySelector("#__livereload-title").style.cssText = "font-size:20px;font-weight:600";
                cover.querySelector("#__livereload-text").style.cssText = "margin:8px 0 20px";
                var button = cover.querySelector("button");
                button.style.cssText = "min-height:44px;padding:8px 20px;border:0;border-radius:8px;background:#111827;color:#fff;font:inherit;cursor:pointer";
                document.documentElement.appendChild(cover);
                document.body.setAttribute("inert", "");
                button.focus();
                // Heard before the page hears them: a menu left open takes the first click outside it for itself, and Esc
                // would close a dialog behind this one.
                self.addEventListener("click", function (e) {
                    if (e.target === button) location.reload();
                }, true);
                self.addEventListener("keydown", function (e) {
                    e.stopPropagation();
                    if (e.key !== "Tab") return;
                    e.preventDefault(); // without inert (Safari before 15.5) it would go on into the page
                    button.focus();
                }, true);
            }

            function heard(id, required) {
                // The page's own version again (a rollback, an instance not updated yet) is no news.
                if (stopped || id === buildId) return;
                if (required && mode === "prompt") return stop();
                if (id === told) return;
                told = id;
                if (mode === "auto") location.reload();
                else showPrompt();
            }
${isDev ? LISTEN : ASK}
        })();
    `;
}

export interface LiveReloadEndpoint {
    buildId: string;
    isDev: boolean;
    /** The oldest version an open tab may go on with. */
    minimum: string;
    /** `npm run dev`: webpack's name for the browser build and its stylesheet, for a tab that can take over just the change. */
    hot?: { build: string; css: string };
}

export function registerLiveReloadEndpoint(app: Express, { buildId, isDev, minimum, hot }: LiveReloadEndpoint): void {
    if (!isDev) {
        app.get(ENDPOINT, (req: Request, res: Response) => {
            res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
            // Written like the stream: a tab opened before 1.0.51 still listens for one. It hears of the new version
            // from this, and then comes back only once an hour.
            const required = isOlder(req.query.v, minimum) ? `${REQUIRED}\n` : "";
            res.send(`${required}retry: 3600000\ndata: ${buildId}\n\n`);
        });
        return;
    }
    app.get(ENDPOINT, (req: Request, res: Response) => {
        res.set({
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no", // keep nginx from buffering the stream
        });
        res.flushHeaders();
        res.write(`retry: 500\ndata: ${buildId}${hot ? ` ${hot.build} ${hot.css}` : ""}\n\n`);
        const ping = setInterval(() => res.write(": ping\n\n"), 30000);
        req.on("close", () => clearInterval(ping));
    });
}
