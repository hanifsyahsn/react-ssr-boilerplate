import { useEffect, useState } from "react";
import { useMatch } from "react-router-dom";
import { useWebPush } from "./WebPushProvider";
import "./styles.css";

/** The page with the switch itself (PushSetting): the card would only repeat it. */
export const PUSH_SETTING_PATH = "/account/devices";

/** Bottom right: asks a signed-in user once whether they want push on this device (AD-41). */
export function PushCard() {
    const { offer, status, busy, error, enable, notNow, dontAskAgain } = useWebPush();
    const onSettingPage = useMatch(PUSH_SETTING_PATH) !== null;
    const [enabledHere, setEnabledHere] = useState(false);

    // The confirmation belongs to that one click, not to a later sign-in or a switch turned on elsewhere.
    useEffect(() => {
        if (status !== "on") setEnabledHere(false);
    }, [status]);

    const justEnabled = enabledHere && status === "on";
    if (onSettingPage || !(offer || justEnabled)) return null;

    return (
        <aside className="push-card" aria-label="Push notifications">
            {justEnabled ? (
                <>
                    <p role="status">Push notifications are on for this device. You can turn them off under Devices.</p>
                    <div className="push-actions">
                        <button type="button" onClick={() => setEnabledHere(false)}>
                            Close
                        </button>
                    </div>
                </>
            ) : (
                <>
                    <p className="push-title">Stay updated with push notifications</p>
                    <p className="push-text">Get notified on this device, even when the app isn't open.</p>
                    {error && (
                        <p className="push-error" role="alert">
                            {error}
                        </p>
                    )}
                    <div className="push-actions">
                        <button type="button" disabled={busy} onClick={async () => setEnabledHere(await enable())}>
                            {busy ? "Enabling…" : "Enable"}
                        </button>
                        <button type="button" disabled={busy} onClick={notNow}>
                            Not now
                        </button>
                        <button type="button" disabled={busy} onClick={dontAskAgain}>
                            Don't ask again
                        </button>
                    </div>
                </>
            )}
        </aside>
    );
}
