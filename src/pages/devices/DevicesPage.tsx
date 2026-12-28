import { useCallback, useEffect, useRef, useState } from "react";
import { useLoading } from "../../components/loading";
import { PushSetting } from "../../components/web-push";
import { listDeviceSessions, signOutDevice } from "../../service/authApi";
import { deviceName } from "../../service/deviceName";
import { DEFAULT_ERROR_MESSAGE, JsonApiError } from "../../service/jsonApi";
import type { DeviceSession } from "../../types/auth";
import "../login/styles.css";
import "./styles.css";

export const LOADING_DEVICES = "Loading your devices…";
export const NO_OTHER_DEVICES = "No other devices are signed in.";
export const signedOutMessage = (name: string) => `${name} was signed out.`;
export const alreadySignedOutMessage = (name: string) => `${name} was already signed out.`;

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : DEFAULT_ERROR_MESSAGE);

// Created on first use, which is always in the browser (the list never renders on the server), so it takes the
// visitor's language and time zone; one instance for every date on the page.
let dateFormat: Intl.DateTimeFormat | undefined;

/** The device's dates in the browser's own language and time zone (the list is only ever rendered in the browser). */
function When({ iso }: { iso: string }) {
    dateFormat ??= new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
    return <time dateTime={iso}>{dateFormat.format(new Date(iso))}</time>;
}

/** This device first, then the others in the backend's order (most recently used first). */
const currentFirst = (sessions: DeviceSession[]) => [
    ...sessions.filter((s) => s.current),
    ...sessions.filter((s) => !s.current),
];

/**
 * "Signed-in devices" (`/account/devices`, protected): one row per live login from `GET /api/me/sessions`. The list
 * is loaded in the browser after hydration, never during SSR: its dates are shown in the visitor's time zone, which
 * the server doesn't know. This device is labelled and has no Sign out (the nav's Logout does that); any other row
 * signs out at once, without a confirm (that device just signs in again).
 */
function DevicesPage() {
    const loadingCtx = useLoading();
    const [devices, setDevices] = useState<DeviceSession[] | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [status, setStatus] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    // One sign-out at a time; the row's button shows it.
    const busy = useRef(false);
    const [signingOut, setSigningOut] = useState<string | null>(null);

    const load = useCallback(async (isActive: () => boolean = () => true) => {
        setLoadError(null);
        try {
            const sessions = await listDeviceSessions();
            if (isActive()) setDevices(currentFirst(sessions));
        } catch (err) {
            if (isActive()) setLoadError(errorMessage(err));
        }
    }, []);

    useEffect(() => {
        let active = true;
        void load(() => active);
        return () => {
            active = false;
        };
    }, [load]);

    const handleSignOut = async (device: DeviceSession) => {
        if (busy.current) return;
        busy.current = true;
        setSigningOut(device.id);
        setStatus(null);
        setActionError(null);
        loadingCtx?.setLoading(true);
        const name = deviceName(device.userAgent);
        const removeRow = () => setDevices((list) => list?.filter((d) => d.id !== device.id) ?? null);
        try {
            await signOutDevice(device.id);
            removeRow();
            setStatus(signedOutMessage(name));
        } catch (err) {
            if (err instanceof JsonApiError && err.status === 404) {
                // Signed out or expired meanwhile: the list was stale, the device is gone either way.
                removeRow();
                setStatus(alreadySignedOutMessage(name));
            } else {
                setActionError(errorMessage(err));
            }
        } finally {
            busy.current = false;
            setSigningOut(null);
            loadingCtx?.setLoading(false);
        }
    };

    const others = devices?.filter((d) => !d.current) ?? [];

    return (
        <div className="devices-page">
            <h1>Signed-in devices</h1>
            <p className="login-hint">
                Every browser or app where your account is signed in. Signing a device out ends its session there.
            </p>
            {status && (
                <p className="login-info" role="status">
                    {status}
                </p>
            )}
            {actionError && (
                <p className="login-error" role="alert">
                    {actionError}
                </p>
            )}
            {loadError ? (
                <div className="login-secondary">
                    <p className="login-error" role="alert">
                        {loadError}
                    </p>
                    <button type="button" onClick={() => void load()}>
                        Try again
                    </button>
                </div>
            ) : devices === null ? (
                <p className="login-hint">{LOADING_DEVICES}</p>
            ) : (
                <>
                    <ul className="devices-list" aria-label="Signed-in devices">
                        {devices.map((device) => {
                            const name = deviceName(device.userAgent);
                            const nameId = `device-${device.id}`;
                            return (
                                <li key={device.id} className="device">
                                    <p className="device-name" id={nameId}>
                                        <span title={device.userAgent || undefined}>{name}</span>
                                        {device.current && <strong className="device-current">This device</strong>}
                                    </p>
                                    <p className="login-hint device-detail">
                                        IP {device.clientIp} · Last active <When iso={device.lastUsedAt} />
                                    </p>
                                    <p className="login-hint device-detail">
                                        Signed in <When iso={device.createdAt} /> ·{" "}
                                        {device.expiresAt === null ? (
                                            "Remembered, stays signed in"
                                        ) : (
                                            <>
                                                Signs out by itself <When iso={device.expiresAt} />
                                            </>
                                        )}
                                    </p>
                                    {!device.current && (
                                        <button
                                            type="button"
                                            aria-describedby={nameId}
                                            disabled={signingOut !== null}
                                            onClick={() => void handleSignOut(device)}
                                        >
                                            {signingOut === device.id ? "Signing out…" : "Sign out"}
                                        </button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                    {others.length === 0 && <p className="login-hint">{NO_OTHER_DEVICES}</p>}
                </>
            )}
            <PushSetting />
        </div>
    );
}

export default DevicesPage;
