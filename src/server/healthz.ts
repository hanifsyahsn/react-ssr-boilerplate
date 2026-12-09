import type { Express } from "express";
import { JSON_API } from "../service/session";
import { APP_VERSION } from "../version";

/** Liveness probe for monitors and deploy checks (AD-18). */
export const HEALTHZ_PATH = "/healthz";

/**
 * `GET /healthz` → 200, the same document shape as the Go backend's `/healthz`:
 * `{ jsonapi, meta: { status: "up", version }, links: { self } }`, `version` = package.json (AD-13).
 * Says only that this Node process answers and which build it is: no backend call (a backend outage must
 * not mark the FE down), no session, no redirect, never cached. The first route in createApp (only the
 * header-only AD-27 middleware runs before it), so nothing before it (static files, auth, the page handler)
 * can change the answer. `deploy.sh` looks for the exact `"meta":{"status":"up","version":"<version>"}`
 * text, so keep this compact (`JSON.stringify` with no spacing) and keep the key order.
 */
export function registerHealthz(app: Express): void {
    const body = JSON.stringify({
        jsonapi: { version: "1.1" },
        meta: { status: "up", version: APP_VERSION },
        links: { self: HEALTHZ_PATH },
    });
    app.get(HEALTHZ_PATH, (_req, res) => {
        res.set("Cache-Control", "no-store");
        res.type(JSON_API).send(body);
    });
}
