import type { Server } from "node:http";

export interface ShutdownOptions {
    /**
     * How long open connections (slow requests, live reload SSE) may take before they are cut. Below the 30 s after
     * which Docker kills the app, and short: new visitors get no answer until the next container runs.
     */
    graceMs?: number;
    exit?: (code: number) => void;
    log?: (message: string) => void;
}

/**
 * Graceful stop for `deploy.sh` (AD-18), which sends SIGTERM and waits up to
 * 30 s. Node as PID 1 in a container ignores SIGTERM unless it is handled, so
 * without this every deploy waits the full 30 s and is then killed.
 *
 * On the first signal: stop accepting connections, close idle keep-alive ones,
 * let requests in flight finish, exit 0. Connections still open after
 * `graceMs` (live reload's SSE never ends on its own) are cut, then exit 0.
 * A second signal is ignored: the first one is already stopping the server.
 *
 * `server.close()` closes only the connections idle at that moment: one whose
 * request finishes later stays open as keep-alive and would hold the exit until
 * the grace period. So idle connections are swept again every 100 ms.
 */
export function createShutdown(server: Server, options: ShutdownOptions = {}): (signal: string) => void {
    const { graceMs = 15_000, exit = (code: number) => process.exit(code), log = console.log } = options;
    let stopping = false;

    return (signal: string) => {
        if (stopping) return;
        stopping = true;
        log(`[server] ${signal} received, shutting down...`);

        let exited = false;
        const finish = () => {
            if (exited) return; // closeAllConnections() also completes server.close()
            exited = true;
            clearTimeout(forceTimer);
            clearInterval(idleSweep);
            exit(0);
        };

        const forceTimer = setTimeout(() => {
            log(`[server] connections still open after ${graceMs} ms, closing them`);
            server.closeAllConnections();
            finish();
        }, graceMs);
        const idleSweep = setInterval(() => server.closeIdleConnections(), 100);
        forceTimer.unref();
        idleSweep.unref();

        server.close(finish);
        server.closeIdleConnections();
    };
}
