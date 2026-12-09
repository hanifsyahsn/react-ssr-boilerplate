import { useCallback, useEffect, useState } from "react";

/**
 * The wait a 429 asks for (`Retry-After`, whole seconds): `waitSeconds` counts down to 0 on a 1 s clock that
 * starts when the wait starts, so the seconds shown match the backend's. `startWait(undefined)` does nothing.
 */
export function useRetryWait(): { waitSeconds: number; startWait: (seconds?: number) => void } {
    const [until, setUntil] = useState(0);
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        if (until <= Date.now()) return;
        const timer = window.setInterval(() => {
            const current = Date.now();
            setNow(current);
            if (current >= until) window.clearInterval(timer);
        }, 1000);
        return () => window.clearInterval(timer);
    }, [until]);

    const startWait = useCallback((seconds?: number) => {
        if (!seconds || seconds <= 0) return;
        const current = Date.now();
        setNow(current);
        setUntil(current + seconds * 1000);
    }, []);

    return { waitSeconds: Math.max(0, Math.ceil((until - now) / 1000)), startWait };
}
