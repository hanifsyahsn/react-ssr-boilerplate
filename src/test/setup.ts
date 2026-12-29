import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";

// jsdom has no layout: its own scrollTo only prints "not implemented" (PageChange calls it on every page change).
if (typeof window !== "undefined") window.scrollTo = vi.fn();

// RTL only auto-cleans when test globals are enabled; we import explicitly.
afterEach(async () => {
    if (typeof document !== "undefined") {
        const { cleanup } = await import("@testing-library/react");
        cleanup();
    }
});
