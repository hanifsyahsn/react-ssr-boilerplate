import crypto from "node:crypto";
import type { Express, Request } from "express";

const HEADER = "x-request-id";

/** What the backend keeps as it is (its docs/API.md, "Request ids"); anything else would get a new id there. */
const WELL_FORMED = /^[\w.:-]{1,128}$/;

/**
 * One id per request, on every answer as `X-Request-ID` and on every log line. An id that nginx or the caller sent is
 * kept when it is well-formed. It is written back on the request, so the `/api` proxy and the server's own calls
 * (`requestIdOf`) hand the backend the same one: a single search finds the request in both logs.
 */
export function registerRequestId(app: Express): void {
    app.use((req, res, next) => {
        const sent = req.get(HEADER);
        const id = sent && WELL_FORMED.test(sent) ? sent : crypto.randomUUID();
        req.headers[HEADER] = id;
        res.setHeader("X-Request-ID", id);
        next();
    });
}

export const requestIdOf = (req: Pick<Request, "get">): string | undefined => req.get(HEADER);
