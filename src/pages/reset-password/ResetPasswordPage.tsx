import { useRef, useState, type FormEvent } from "react";
import { useDispatch } from "react-redux";
import { Link, useNavigate } from "react-router-dom";
import { useLoading } from "../../components/loading";
import { PasswordInput } from "../../components/password-input";
import { useOneTimeToken } from "../../hooks/useOneTimeToken";
import { useRetryWait } from "../../hooks/useRetryWait";
import { resetPassword } from "../../service/authApi";
import { DEFAULT_ERROR_MESSAGE, JsonApiError } from "../../service/jsonApi";
import { newPasswordProblem } from "../../service/newPassword";
import { INVALID_LINK, INVALID_TOKEN, PASSWORD_RESET, PASSWORD_RESET_NOTICE } from "../../service/session";
import { loginChallengeCleared, sessionEnded, type AppDispatch } from "../../store";
import "../login/styles.css";

/**
 * "Set a new password" (`/reset-password?token=…`, the path the backend's email links to). The token comes from
 * `useOneTimeToken` (read once, kept in memory, out of the address bar right after the page loads); the page is
 * `no-store` (`routes.ts`). After a reset the backend has ended every session of the account, this
 * browser's too, so the app signs out here and goes to the login page with a fixed notice.
 */
function ResetPasswordPage() {
    const dispatch = useDispatch<AppDispatch>();
    const navigate = useNavigate();
    const loadingCtx = useLoading();
    const token = useOneTimeToken();
    const [deadLinkMessage, setDeadLinkMessage] = useState<string | null>(token ? null : INVALID_LINK);
    const [password, setPassword] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [passwordError, setPasswordError] = useState<string | null>(null);
    const busy = useRef(false);
    const [submitting, setSubmitting] = useState(false);
    const { waitSeconds, startWait } = useRetryWait();

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy.current) return;
        setError(null);
        const problem = newPasswordProblem(password);
        setPasswordError(problem);
        if (problem) return;

        busy.current = true;
        setSubmitting(true);
        loadingCtx?.setLoading(true);
        try {
            await resetPassword(token, password);
            // Every session and pending login of the account has ended: sign out here too, then log in again.
            dispatch(loginChallengeCleared());
            dispatch(sessionEnded({ notice: PASSWORD_RESET_NOTICE }));
            navigate(`/auth/login?reason=${PASSWORD_RESET}`, { replace: true });
        } catch (err) {
            if (err instanceof JsonApiError && err.code === INVALID_TOKEN) {
                setPassword("");
                setDeadLinkMessage(err.message);
            } else if (err instanceof JsonApiError) {
                const fieldMessage = err.fieldErrors().password;
                if (fieldMessage) setPasswordError(fieldMessage);
                else setError(err.message);
                startWait(err.retryAfterSeconds);
            } else {
                setError(err instanceof Error ? err.message : DEFAULT_ERROR_MESSAGE);
            }
        } finally {
            busy.current = false;
            setSubmitting(false);
            loadingCtx?.setLoading(false);
        }
    };

    if (deadLinkMessage) {
        return (
            <div className="login-page-container">
                <h1>Set a new password</h1>
                <p className="login-error" role="alert">
                    {deadLinkMessage}
                </p>
                <Link to="/auth/forgot-password">Ask for a new link</Link>
            </div>
        );
    }

    return (
        <div className="login-page-container">
            <h1>Set a new password</h1>
            <p>Choose a new password for your account. You'll be signed out everywhere and sign in again with it.</p>
            <form onSubmit={handleSubmit}>
                <div className="login-field">
                    <label htmlFor="new-password">New password</label>
                    <PasswordInput
                        id="new-password"
                        autoComplete="new-password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        aria-invalid={passwordError ? true : undefined}
                        aria-describedby={passwordError ? "new-password-error" : "new-password-hint"}
                        required
                    />
                    {passwordError ? (
                        <p id="new-password-error" className="login-error">
                            {passwordError}
                        </p>
                    ) : (
                        <p id="new-password-hint" className="login-hint">
                            At least 8 characters.
                        </p>
                    )}
                </div>
                {error && (
                    <p className="login-error" role="alert">
                        {error}
                    </p>
                )}
                {waitSeconds > 0 && <p className="login-hint">You can try again in {waitSeconds} s.</p>}
                <button type="submit" disabled={submitting || waitSeconds > 0}>
                    Set new password
                </button>
            </form>
        </div>
    );
}

export default ResetPasswordPage;
