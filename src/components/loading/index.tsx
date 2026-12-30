import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { focusInReach, useInertBehind } from "../../hooks/useInertBehind";

interface LoadingContextValue {
    loading: boolean;
    setLoading: (loading: boolean) => void;
}

const LoadingContext = createContext<LoadingContextValue | undefined>(undefined);

interface LoadingProps {
    children: ReactNode;
}

export function Loading({ children }: LoadingProps) {
    const [loading, setLoading] = useState(false);

    return (
        <LoadingContext.Provider value={{ loading, setLoading }}>
            {children}

            {loading && <Overlay />}
        </LoadingContext.Provider>
    );
}

/** Over the whole page while a request runs: nothing behind it can be used, by mouse, keyboard or screen reader. */
function Overlay() {
    const overlay = useRef<HTMLDivElement>(null);
    // Read while rendering: the page loses the focus as soon as it is out of reach.
    const [before] = useState(() => document.activeElement);

    useInertBehind(overlay, { aboveAll: true });
    // Back to where the visitor was, unless a dialog or a new page asks for the focus until then. A layout effect: one
    // that comes in the same render asks in a normal effect, so after this.
    useLayoutEffect(() => {
        if (before instanceof HTMLElement && before !== document.body) focusInReach(before);
    }, [before]);

    return (
        <div
            ref={overlay}
            role="status"
            aria-live="polite"
            className="fixed inset-0 z-[999999] flex items-center justify-center bg-gray-50/75 backdrop-blur-sm"
        >
            {/* From Uiverse.io by clarencedion, recolored neutral */}
            <div className="relative motion-reduce:hidden">
                <div className="relative w-32 h-32">
                    <div
                        className="absolute w-full h-full rounded-full border-[3px] border-gray-200 border-r-gray-600 border-b-gray-600 animate-spin"
                        style={{ animationDuration: "3s" }}
                    />
                    <div
                        className="absolute w-full h-full rounded-full border-[3px] border-gray-200 border-t-gray-600 animate-spin"
                        style={{ animationDuration: "2s", animationDirection: "reverse" }}
                    />
                </div>
                <div className="absolute inset-0 bg-gradient-to-tr from-gray-400/20 via-transparent to-gray-400/10 animate-pulse rounded-full blur-sm" />
            </div>
            {/* The words instead of the circles for whoever asked their device for less motion */}
            <span className="sr-only motion-reduce:not-sr-only">Loading…</span>
        </div>
    );
}

export function useLoading(): LoadingContextValue | undefined {
    return useContext(LoadingContext);
}
