import { useCallback, useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { Link } from "react-router-dom";
import { AuthEnums } from "../../enums/auth";
import { useOneTimeToken } from "../../hooks/useOneTimeToken";
import { useRetryWait } from "../../hooks/useRetryWait";
import { verifyEmail } from "../../service/authApi";
import { DEFAULT_ERROR_MESSAGE, JsonApiError } from "../../service/jsonApi";
import { INVALID_LINK, INVALID_TOKEN } from "../../service/session";
import type { RootState } from "../../store";
import "../login/styles.css";

/** Shown with a dead link: there is no "send a new link" here, signing in verifies the email anyway. */
export const SIGN_IN_INSTEAD = "Sign in instead: the sign-in code we email verifies your address too.";
/** A dead link opened while signed in: signing in already verified the address (the login code proves the inbox). */
export const ALREADY_VERIFIED = "You're signed in, so your email is already verified.";

type Step =
    | { kind: "verifying" }
    | { kind: "verified" }
    | { kind: "deadLink"; message: string }
    | { kind: "failed"; message: string };

/**
 * "Verify your email" (`/verify-email?token=…`, the path the backend's verification email links to). The token
 * comes from `useOneTimeToken` (out of the address bar right after the page loads; the page is `no-store`). The
 * verification is sent once, automatically, after the page runs in the browser, never while the server renders.
 */
function VerifyEmailPage() {
    const token = useOneTimeToken();
    const signedIn = useSelector((state: RootState) => state.data.auth.status === AuthEnums.AUTHENTICATED);
    const [step, setStep] = useState<Step>(() =>
        token ? { kind: "verifying" } : { kind: "deadLink", message: INVALID_LINK }
    );
    // One request at a time (Try again while one runs). The automatic one is sent once: the effect's dependencies
    // are stable (the token never changes, `verify` is memoised), so re-renders don't send it again (test).
    const busy = useRef(false);
    const { waitSeconds, startWait } = useRetryWait();

    const verify = useCallback(async () => {
        if (busy.current) return;
        busy.current = true;
        setStep({ kind: "verifying" });
        try {
            await verifyEmail(token);
            setStep({ kind: "verified" });
        } catch (err) {
            if (err instanceof JsonApiError && err.code === INVALID_TOKEN) {
                setStep({ kind: "deadLink", message: err.message });
            } else {
                if (err instanceof JsonApiError) startWait(err.retryAfterSeconds);
                setStep({ kind: "failed", message: err instanceof Error ? err.message : DEFAULT_ERROR_MESSAGE });
            }
        } finally {
            busy.current = false;
        }
    }, [token, startWait]);

    useEffect(() => {
        if (token) void verify();
    }, [token, verify]);

    if (step.kind === "verified") {
        return (
            <div className="login-page-container">
                <h1>Verify your email</h1>
                <p className="login-info" role="status">
                    Your email is verified.
                </p>
                {signedIn ? <Link to="/">Continue</Link> : <Link to="/auth/login">Sign in</Link>}
            </div>
        );
    }

    if (step.kind === "deadLink") {
        return (
            <div className="login-page-container">
                <h1>Verify your email</h1>
                <p className="login-error" role="alert">
                    {step.message}
                </p>
                {signedIn ? (
                    <>
                        <p>{ALREADY_VERIFIED}</p>
                        <Link to="/">Continue</Link>
                    </>
                ) : (
                    <>
                        <p>{SIGN_IN_INSTEAD}</p>
                        <Link to="/auth/login">Sign in</Link>
                    </>
                )}
            </div>
        );
    }

    if (step.kind === "failed") {
        return (
            <div className="login-page-container">
                <h1>Verify your email</h1>
                <p className="login-error" role="alert">
                    {step.message}
                </p>
                {waitSeconds > 0 && <p className="login-hint">You can try again in {waitSeconds} s.</p>}
                <button type="button" onClick={() => void verify()} disabled={waitSeconds > 0}>
                    Try again
                </button>
            </div>
        );
    }

    return (
        <div className="login-page-container">
            <h1>Verify your email</h1>
            <p role="status">Verifying your email…</p>
        </div>
    );
}

export default VerifyEmailPage;
