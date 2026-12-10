import { createContext, useContext, type ReactNode } from "react";

// AD-29: values that differ per environment and are needed in the browser. They come from the server's environment
// at runtime, never from the build, so one Docker image runs in dev and prod. The server maps an explicit list of
// keys (`runtimeConfigFrom`) from its config (`src/server/server.tsx` reads `process.env`), renders with them and
// inlines them as `window.__APP_CONFIG__` (serialize-javascript); the browser hydrates with the same object, so SSR
// and hydration always agree. **Never put a secret here: everything in it is public.** Build-time `DefinePlugin`
// stays only for what the bundle itself needs (AD-19 `BASE_PATH`, AD-13 version).

export interface RuntimeConfig {
    /** `MOCK_AUTH=true`: the session endpoints are the in-process mock (the login page shows its demo credentials). */
    mockAuth: boolean;
}

/** What a page sees without a server value (a test without the provider, a page missing the inline script). */
export const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = { mockAuth: false };

declare global {
    interface Window {
        __APP_CONFIG__?: RuntimeConfig;
    }
}

/** Server: the browser-visible values, key by key from the server's own config. Add a key here explicitly. */
export function runtimeConfigFrom(source: { mockAuth?: boolean }): RuntimeConfig {
    return { mockAuth: source.mockAuth === true };
}

/** Browser: the values the server inlined for this page. */
export function browserRuntimeConfig(): RuntimeConfig {
    return { ...DEFAULT_RUNTIME_CONFIG, ...(typeof window === "undefined" ? {} : window.__APP_CONFIG__) };
}

const RuntimeConfigContext = createContext<RuntimeConfig>(DEFAULT_RUNTIME_CONFIG);

/** Provided in both render trees (`src/server/render.tsx`, `src/client/index.tsx`) with the same object. */
export function RuntimeConfigProvider({ value, children }: { value: RuntimeConfig; children: ReactNode }) {
    return <RuntimeConfigContext.Provider value={value}>{children}</RuntimeConfigContext.Provider>;
}

/** The runtime config in a component: the same on the server and in the browser. */
export function useRuntimeConfig(): RuntimeConfig {
    return useContext(RuntimeConfigContext);
}
