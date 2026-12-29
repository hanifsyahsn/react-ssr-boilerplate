import crypto from "node:crypto";
import fs from "node:fs";
import type { Express, Request, Response } from "express";

// Live reload / new-version notice. The build id is a hash of the built
// bundles, so it changes on every rebuild or deploy but is identical across
// instances running the same build. In development the page keeps a stream open
// and hears of a new build at once; in production it asks now and then, so that
// open tabs hold no connections. LIVE_RELOAD picks what happens at a new build:
// "auto" reloads, "prompt" shows a banner, "off" disables it. Defaults to
// "auto" in development and "prompt" in production.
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

const ENDPOINT = "/__livereload";

/** Development: a stream, open as long as the page is. */
const LISTEN = `
            var es, retry;
            function connect() {
                es = new EventSource("${ENDPOINT}");
                es.onmessage = function (e) { heard(e.data); };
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
                if (document.visibilityState === "hidden") return;
                asked = Date.now();
                fetch("${ENDPOINT}", { cache: "no-store" })
                    .then(function (res) { return res.ok ? res.text() : ""; })
                    .then(function (text) {
                        var id = /^data: (\\S+)$/m.exec(text);
                        if (id) heard(id[1]);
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
 * that arrived between the page and that message.
 */
export function liveReloadClientScript(mode: LiveReloadMode, isDev: boolean, buildId: string): string {
    if (mode === "off") return "";
    return `
        (function () {
            var mode = ${JSON.stringify(mode)};
            var buildId = ${JSON.stringify(buildId)};
            var told; // the last new version the visitor was told about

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

            function heard(id) {
                // The page's own version again (a rollback, an instance not updated yet) is no news.
                if (id === buildId || id === told) return;
                told = id;
                if (mode === "auto") location.reload();
                else showPrompt();
            }
${isDev ? LISTEN : ASK}
        })();
    `;
}

export function registerLiveReloadEndpoint(app: Express, buildId: string, isDev: boolean): void {
    if (!isDev) {
        app.get(ENDPOINT, (_req: Request, res: Response) => {
            res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
            // Written like the stream: a tab opened before 1.0.51 still listens for one. It hears of the new version
            // from this, and then comes back only once an hour.
            res.send(`retry: 3600000\ndata: ${buildId}\n\n`);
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
        res.write(`retry: 500\ndata: ${buildId}\n\n`);
        const ping = setInterval(() => res.write(": ping\n\n"), 30000);
        req.on("close", () => clearInterval(ping));
    });
}
