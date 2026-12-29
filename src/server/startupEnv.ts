/** Used only by a development server that runs the mock without API_BASE_URL (the value in .env.example). */
export const DEV_API_BASE_URL = "http://localhost:8080";
export const DEFAULT_PORT = 3000;

/** Where to listen; without a host on every interface (inside a container: the Docker network). */
export interface ListenAddress {
    host?: string;
    port: number;
}

export interface StartupEnv {
    apiBaseUrl: string;
    mockAuth: boolean;
    /** Where Prometheus reads the metrics; undefined = none are kept. */
    metricsAddress?: ListenAddress;
    /** Why the server must not start; empty = start. Each one names the key to fix. */
    errors: string[];
    warnings: string[];
}

/** `:9091` (like the Go backend's METRICS_ADDRESS), `127.0.0.1:9091` or `[::1]:9091`. */
function parseListenAddress(value: string): ListenAddress | undefined {
    const match = /^(?:\[([\da-f:.]+)\]|([\w.-]*)):(\d{1,5})$/i.exec(value);
    const port = Number(match?.[3]);
    if (!match || port < 1 || port > 65535) return undefined;
    return { host: match[1] || match[2] || undefined, port };
}

/**
 * AD-39: which backend the server talks to, and whether it may start at all.
 *
 * Production means the bundle was built for it **or** the process runs with
 * NODE_ENV=production. Both count because webpack writes `process.env.NODE_ENV`
 * into the bundle at build time: a plain `npm run build` followed by `npm start`
 * is a development bundle on a production process, and a production bundle can
 * be started without NODE_ENV. Neither may skip the guards.
 */
export function resolveStartupEnv(env: NodeJS.ProcessEnv, builtForProduction: boolean): StartupEnv {
    const isProduction = builtForProduction || env.NODE_ENV === "production";
    const mockAuth = env.MOCK_AUTH === "true";
    const apiBaseUrl = env.API_BASE_URL?.trim();
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!apiBaseUrl) {
        if (isProduction || !mockAuth) {
            errors.push("API_BASE_URL is not set: the backend that /api is proxied to, e.g. http://localhost:8080.");
        } else {
            warnings.push(`API_BASE_URL is not set: /api requests the mock doesn't answer go to ${DEV_API_BASE_URL}.`);
        }
    }

    if (mockAuth && isProduction && env.ALLOW_MOCK_AUTH_IN_PRODUCTION !== "true") {
        errors.push(
            "MOCK_AUTH=true in production: anyone could sign in with the demo account. Remove MOCK_AUTH, " +
                "or set ALLOW_MOCK_AUTH_IN_PRODUCTION=true as well if this server runs the mock on purpose."
        );
    } else if (mockAuth) {
        warnings.push("MOCK_AUTH=true: session endpoints are served by the in-process mock, not the backend.");
    }

    const metrics = env.METRICS_ADDRESS?.trim();
    const metricsAddress = metrics ? parseListenAddress(metrics) : undefined;
    if (metrics && !metricsAddress) {
        errors.push(`METRICS_ADDRESS=${metrics} is not an address to listen on, e.g. :9091 or 127.0.0.1:9091.`);
    } else if (metricsAddress && metricsAddress.port === Number(env.PORT || DEFAULT_PORT)) {
        errors.push(
            "METRICS_ADDRESS has the port of the app itself: the metrics have no login and need one of their own."
        );
    }

    return { apiBaseUrl: apiBaseUrl || DEV_API_BASE_URL, mockAuth, metricsAddress, errors, warnings };
}
