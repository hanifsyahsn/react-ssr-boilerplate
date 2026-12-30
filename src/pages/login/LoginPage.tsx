import { useEffect, useRef, useState, type FormEvent } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import {
    EXPIRED_SIGN_IN,
    loginChallengeCleared,
    loginThunk,
    resendLoginCodeThunk,
    verifyLoginCodeThunk,
} from "../../store";
import type { AppDispatch, AuthFailure, RootState } from "../../store";
import { useLoading } from "../../components/loading";
import { PasswordInput } from "../../components/password-input";
import { focusInReach } from "../../hooks/useInertBehind";
import { useRuntimeConfig } from "../../config/runtimeConfig";
import { afterLoginPath } from "../../service/loginNext";
import { INFO_NOTICES, WRONG_CODE } from "../../service/session";
import "./styles.css";

/** Whole seconds until `until` (epoch ms), never negative. */
function secondsUntil(until: number, now: number): number {
    return Math.max(0, Math.ceil((until - now) / 1000));
}

/** Epoch ms until which a 429 asks us to wait (`Retry-After`), or 0 when it doesn't say. */
function blockedUntil(failure: AuthFailure | undefined): number {
    return failure?.retryAfterSeconds ? Date.now() + failure.retryAfterSeconds * 1000 : 0;
}

/** The email handed over in the history state (the sign-up page's "Check your email" screen), if any. */
function handedOverEmail(state: unknown): string {
    const email = (state as { email?: unknown } | null)?.email;
    return typeof email === "string" ? email : "";
}

function LoginPage() {
    const dispatch = useDispatch<AppDispatch>();
    const navigate = useNavigate();
    const location = useLocation();
    // Sent here from a page that needs a sign-in: go back there afterwards (same site only, never an /auth page).
    const [searchParams] = useSearchParams();
    const afterLogin = afterLoginPath(searchParams.get("next"));
    // The demo credentials only exist in the mock (AD-29: known on the server and in the browser alike).
    const { mockAuth } = useRuntimeConfig();
    const loadingCtx = useLoading();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [code, setCode] = useState("");
    // "Remember this device" as last submitted: the box starts from it when the password step comes back.
    const [rememberDevice, setRememberDevice] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [info, setInfo] = useState<string | null>(null);
    const [now, setNow] = useState(() => Date.now());
    const [verifyBlockedUntil, setVerifyBlockedUntil] = useState(0);
    const [resendBlockedUntil, setResendBlockedUntil] = useState(0);
    const codeRef = useRef<HTMLInputElement>(null);
    // One auth request at a time: the loading overlay comes only with the next render, and a
    // second request would burn a code try, hit the resend wait, or start a newer login (AD-26 review R1).
    // The ref catches a repeat before React re-renders; `submitting` turns the buttons off.
    const busy = useRef(false);
    const [submitting, setSubmitting] = useState(false);
    const notice = useSelector((state: RootState) => state.data.authNotice);
    // Only ever set in the browser (the server has no pending login), so SSR and hydration render the password step.
    const challenge = useSelector((state: RootState) => state.data.loginChallenge);

    // Fill in the email handed over by the sign-up page. In an effect, not the first render: the server never sees
    // the history state, so a reload would render a different value than the browser and hydration would disagree.
    useEffect(() => {
        const handedOver = handedOverEmail(location.state);
        if (handedOver) setEmail((typed) => typed || handedOver);
    }, [location.state]);

    // While a code is pending: a 1 s clock for the waits, and focus on the code field when a code arrives.
    useEffect(() => {
        if (!challenge) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [challenge]);

    useEffect(() => {
        if (challenge?.token) focusInReach(codeRef.current);
    }, [challenge?.token]);

    // The code stops working at `expires_at`: back to the password step, saying why.
    useEffect(() => {
        if (challenge && now >= challenge.expiresAt) {
            dispatch(loginChallengeCleared());
            setInfo(null);
            setError(EXPIRED_SIGN_IN);
        }
    }, [challenge, now, dispatch]);

    /** Runs one auth request with the overlay on; returns undefined when one is already in flight. */
    const runOnce = async <T,>(request: () => Promise<T>): Promise<T | undefined> => {
        if (busy.current) return undefined;
        busy.current = true;
        setSubmitting(true);
        setError(null);
        setInfo(null);
        loadingCtx?.setLoading(true);
        try {
            return await request();
        } finally {
            busy.current = false;
            setSubmitting(false);
            loadingCtx?.setLoading(false);
        }
    };

    const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        // Read from the form, not from React state: a box ticked before React listened (AD-11) is only in the DOM,
        // and the hand-over of typed values leaves checkboxes alone.
        const trustDevice =
            (event.currentTarget.elements.namedItem("trust-device") as HTMLInputElement | null)?.checked === true;
        setRememberDevice(trustDevice);
        const result = await runOnce(() => dispatch(loginThunk({ email, password, trustDevice })));
        if (!result) return;

        if (!loginThunk.fulfilled.match(result)) {
            setError(result.payload ?? "Failed to log in");
        } else if (result.payload.kind === "signedIn") {
            navigate(afterLogin);
        } else {
            // The password did its job: don't keep it around while the code step runs.
            setPassword("");
            setCode("");
            setVerifyBlockedUntil(0);
            setResendBlockedUntil(0);
        }
    };

    const handleCodeSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const result = await runOnce(() => dispatch(verifyLoginCodeThunk({ code })));
        if (!result) return;

        if (verifyLoginCodeThunk.fulfilled.match(result)) {
            navigate(afterLogin);
            return;
        }
        setError(result.payload?.message ?? "Failed to verify the code");
        setVerifyBlockedUntil(blockedUntil(result.payload));
        setNow(Date.now()); // count the wait from now, not from the last 1 s tick
        if (result.payload?.code === WRONG_CODE) {
            setCode("");
            focusInReach(codeRef.current);
        }
    };

    const handleResend = async () => {
        const result = await runOnce(() => dispatch(resendLoginCodeThunk()));
        if (!result) return;

        if (resendLoginCodeThunk.fulfilled.match(result)) {
            setCode("");
            setError(null); // the expiry check may have fired while the resend was on its way
            setInfo(`We sent a new code to ${result.payload.emailMasked}.`);
            return;
        }
        setError(result.payload?.message ?? "Failed to send a new code");
        setResendBlockedUntil(blockedUntil(result.payload));
        setNow(Date.now()); // count the wait from now, not from the last 1 s tick
    };

    const handleBack = () => {
        dispatch(loginChallengeCleared());
        setError(null);
        setInfo(null);
    };

    if (challenge) {
        const verifyWait = secondsUntil(verifyBlockedUntil, now);
        const resendWait = secondsUntil(Math.max(challenge.resendAvailableAt, resendBlockedUntil), now);

        return (
            <div className="login-page-container">
                <h1>Login</h1>
                <h2 className="login-step-title">Enter your sign-in code</h2>
                <p>
                    We sent a 6-digit code to <strong>{challenge.emailMasked}</strong>. It works for 5 minutes.
                </p>
                <form onSubmit={handleCodeSubmit}>
                    <div className="login-field">
                        <label htmlFor="login-code">Sign-in code</label>
                        <input
                            id="login-code"
                            className="font-mono"
                            ref={codeRef}
                            name="code"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            pattern="[0-9]{6}"
                            // No maxLength: the browser would cut a pasted " 123456" or "123 456" to 6
                            // characters before onChange keeps the digits (review R3).
                            value={code}
                            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                            required
                        />
                    </div>
                    {error && (
                        <p className="login-error" role="alert">
                            {error}
                        </p>
                    )}
                    {info && (
                        <p className="login-info" aria-live="polite">
                            {info}
                        </p>
                    )}
                    {verifyWait > 0 && <p className="login-hint">You can try again in {verifyWait} s.</p>}
                    <button type="submit" disabled={submitting || verifyWait > 0}>
                        Verify
                    </button>
                </form>
                {challenge.resendsLeft > 0 && (
                    <div className="login-secondary">
                        <button type="button" onClick={handleResend} disabled={submitting || resendWait > 0}>
                            Send a new code
                        </button>
                        {resendWait > 0 && <span className="login-hint">Available in {resendWait} s</span>}
                    </div>
                )}
                <button type="button" className="login-link-button" onClick={handleBack} disabled={submitting}>
                    Use a different account
                </button>
            </div>
        );
    }

    return (
        <div className="login-page-container">
            <h1>Login</h1>
            {mockAuth && (
                <p className="login-hint">Demo credentials: demo@example.com / password123, sign-in code 123456</p>
            )}
            {notice && !error && INFO_NOTICES.has(notice) && (
                <p className="login-info" role="status">
                    {notice}
                </p>
            )}
            {notice && !error && !INFO_NOTICES.has(notice) && (
                <p className="login-error" role="alert">
                    {notice}
                </p>
            )}
            <form onSubmit={handlePasswordSubmit}>
                <div className="login-field">
                    <label htmlFor="email">Email</label>
                    <input
                        id="email"
                        type="email"
                        autoComplete="username"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        required
                    />
                </div>
                <div className="login-field">
                    <label htmlFor="password">Password</label>
                    <PasswordInput
                        id="password"
                        autoComplete="current-password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        required
                    />
                </div>
                <div className="login-field">
                    <div className="login-remember">
                        {/* Unticked by default; sent with the password only (`trust_device`), the code step has no say. */}
                        <input
                            id="trust-device"
                            type="checkbox"
                            defaultChecked={rememberDevice}
                            aria-describedby="trust-device-hint"
                        />
                        <label htmlFor="trust-device">Remember this device</label>
                    </div>
                    <p id="trust-device-hint" className="login-hint">
                        Stay signed in here until you log out. Don't use on a shared computer.
                    </p>
                </div>
                {error && (
                    <p className="login-error" role="alert">
                        {error}
                    </p>
                )}
                <button type="submit" disabled={submitting}>
                    Log in
                </button>
            </form>
            <Link to="/auth/forgot-password">Forgot password?</Link>
            <p>
                No account yet? <Link to="/auth/register">Create an account</Link>
            </p>
        </div>
    );
}

export default LoginPage;
