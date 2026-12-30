import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSelector } from "react-redux";
import { AuthEnums } from "../../enums/auth";
import { DEFAULT_ERROR_MESSAGE } from "../../service/jsonApi";
import {
    choiceKey,
    disablePush,
    dropPush,
    enablePush,
    localDay,
    readChoice,
    startPush,
    writeChoice,
    type PushChoice,
    type PushStatus,
} from "../../service/webPush";
import type { RootState } from "../../store";

export interface WebPush {
    status: PushStatus;
    /** Whether to ask the user (the card): push is off here and they haven't said no. */
    offer: boolean;
    busy: boolean;
    error: string | null;
    /** From a click only. True when push is on afterwards. */
    enable: () => Promise<boolean>;
    disable: () => Promise<void>;
    notNow: () => void;
    dontAskAgain: () => void;
}

const nothing = () => undefined;
const WebPushContext = createContext<WebPush>({
    status: "unavailable",
    offer: false,
    busy: false,
    error: null,
    enable: async () => false,
    disable: async () => undefined,
    notNow: nothing,
    dontAskAgain: nothing,
});

export const useWebPush = () => useContext(WebPushContext);

/**
 * Keeps this browser's push subscription in step with who is signed in (AD-41), whichever way that changes: a page
 * load, a login, a logout, a session the backend ended. The server render and hydration know nothing about the
 * browser, so everything starts as `unavailable` and is found out in an effect.
 */
export function WebPushProvider({ children }: { children: ReactNode }) {
    const auth = useSelector((state: RootState) => state.data.auth);
    const userId = auth.status === AuthEnums.AUTHENTICATED ? (auth.user?.id ?? null) : null;
    const [status, setStatus] = useState<PushStatus>("unavailable");
    const [publicKey, setPublicKey] = useState<string | null>(null);
    const [choice, setChoice] = useState<PushChoice>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const running = useRef(false);
    const lastUser = useRef<string | null>(null);
    /** Counts sign-ins and sign-outs: work started before the latest one no longer counts. */
    const signIn = useRef(0);

    useEffect(() => {
        const previousUser = lastUser.current;
        lastUser.current = userId;
        signIn.current += 1;
        // The last user's change may still wait for an answer; it must not lock the next user's buttons.
        running.current = false;
        setBusy(false);
        setStatus("unavailable");
        setError(null);
        if (auth.status === AuthEnums.CHECKING || auth.status === AuthEnums.CHECK_FAILED) return;
        if (userId === null) {
            void dropPush().catch(nothing);
            return;
        }
        // Someone else signed in without a sign-out in between (the login page is open to signed-in users too).
        if (previousUser !== null && previousUser !== userId) void dropPush().catch(nothing);
        let active = true;
        startPush(userId, () => active)
            .then((started) => {
                if (!active) return;
                setChoice(readChoice(userId));
                setPublicKey(started.publicKey);
                setStatus(started.status);
            })
            // Backend or push service unreachable: nothing to offer now, the next page load tries again.
            .catch(nothing);
        return () => {
            active = false;
        };
    }, [auth.status, userId]);

    // An answer given in another tab counts here too.
    useEffect(() => {
        if (userId === null) return;
        const onStorage = (event: StorageEvent) => {
            if (event.key !== choiceKey(userId)) return;
            const next = readChoice(userId);
            setChoice(next);
            setError(null);
            setStatus((now) => {
                if (now === "unavailable") return now;
                if (Notification.permission === "denied") return "blocked";
                return next.optedIn ? "on" : "off";
            });
        };
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
    }, [userId]);

    /** One change at a time; its result is dropped when the user signed out meanwhile. */
    type Job = (isCurrent: () => boolean) => Promise<PushStatus>;
    const change = useCallback(async (user: string, job: Job): Promise<PushStatus | null> => {
        if (running.current) return null;
        running.current = true;
        setBusy(true);
        setError(null);
        const startedIn = signIn.current;
        const isCurrent = () => signIn.current === startedIn;
        try {
            const next = await job(isCurrent);
            if (!isCurrent()) return null;
            setChoice(readChoice(user));
            setStatus(next);
            return next;
        } catch (err) {
            if (isCurrent()) setError(err instanceof Error ? err.message : DEFAULT_ERROR_MESSAGE);
            return null;
        } finally {
            if (isCurrent()) {
                running.current = false;
                setBusy(false);
            }
        }
    }, []);

    const value = useMemo<WebPush>(() => {
        const answer = (next: PushChoice) => {
            if (userId === null) return;
            writeChoice(userId, next);
            setChoice(next);
        };
        return {
            status,
            offer: status === "off" && !choice.optedIn && !choice.never && choice.notNowOn !== localDay(),
            busy,
            error,
            enable: async () => {
                if (userId === null || publicKey === null) return false;
                return (await change(userId, (isCurrent) => enablePush(userId, publicKey, isCurrent))) === "on";
            },
            disable: async () => {
                if (userId !== null) await change(userId, () => disablePush(userId));
            },
            notNow: () => answer({ notNowOn: localDay() }),
            dontAskAgain: () => answer({ never: true }),
        };
    }, [status, choice, busy, error, userId, publicKey, change]);

    return <WebPushContext.Provider value={value}>{children}</WebPushContext.Provider>;
}
