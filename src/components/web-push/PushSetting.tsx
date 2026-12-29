import { useWebPush } from "./WebPushProvider";
import "./styles.css";

export const PUSH_BLOCKED =
    "Notifications are blocked for this site. Allow them in your browser's site settings, then reload this page.";

/** The switch for this device, on the devices page. Shows nothing where push can't be offered. */
export function PushSetting() {
    const { status, busy, error, enable, disable } = useWebPush();
    if (status === "unavailable") return null;

    return (
        <section className="push-setting" aria-labelledby="push-setting-title">
            <h2 id="push-setting-title">Push notifications on this device</h2>
            <p className="push-text" aria-live="polite">
                {status === "blocked"
                    ? PUSH_BLOCKED
                    : status === "on"
                      ? "On. Signing out turns them off here."
                      : "Off."}
            </p>
            {error && (
                <p className="push-error" role="alert">
                    {error}
                </p>
            )}
            {status !== "blocked" && (
                <button type="button" disabled={busy} onClick={() => void (status === "on" ? disable() : enable())}>
                    {status === "on" ? (busy ? "Turning off…" : "Turn off") : busy ? "Turning on…" : "Turn on"}
                </button>
            )}
        </section>
    );
}
