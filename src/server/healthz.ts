import type { Express } from "express";

/** Liveness probe for monitors and deploy checks (AD-18). */
export const HEALTHZ_PATH = "/healthz";

/**
 * `GET /healthz` → 200 `ok`. Says only that this Node process answers: no
 * backend call (a backend outage must not mark the FE down), no session, no
 * redirect, never cached. The first route in createApp (only the header-only
 * AD-27 middleware runs before it), so nothing before it (static files, auth,
 * the page handler) can change the answer.
 */
export function registerHealthz(app: Express): void {
    app.get(HEALTHZ_PATH, (_req, res) => {
        res.set("Cache-Control", "no-store");
        res.type("text/plain").send("ok");
    });
}
