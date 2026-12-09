import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useLoading } from "../../components/loading";
import { useRetryWait } from "../../hooks/useRetryWait";
import { requestPasswordReset } from "../../service/authApi";
import { DEFAULT_ERROR_MESSAGE, JsonApiError } from "../../service/jsonApi";
import "../login/styles.css";

/**
 * "Forgot password" (`/auth/forgot-password`): asks the backend to email a reset link. The backend answers the same
 * for every email (it never tells whether an account exists), so the page always shows its message after a send.
 */
function ForgotPasswordPage() {
    const loadingCtx = useLoading();
    const [email, setEmail] = useState("");
    const [sentMessage, setSentMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [emailError, setEmailError] = useState<string | null>(null);
    // One request at a time: a second Enter while the first runs would ask for a second link, and only the newest
    // link works (the backend ends the earlier ones).
    const busy = useRef(false);
    const [submitting, setSubmitting] = useState(false);
    const { waitSeconds, startWait } = useRetryWait();

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy.current) return;
        busy.current = true;
        setSubmitting(true);
        setError(null);
        setEmailError(null);
        loadingCtx?.setLoading(true);
        try {
            setSentMessage(await requestPasswordReset(email));
        } catch (err) {
            if (err instanceof JsonApiError) {
                const fieldMessage = err.fieldErrors().email;
                if (fieldMessage) setEmailError(fieldMessage);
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

    if (sentMessage) {
        return (
            <div className="login-page-container">
                <h1>Check your email</h1>
                <p role="status">{sentMessage}</p>
                <p className="login-hint">
                    The link works for 1 hour. Asking for another one makes the earlier links stop working.
                </p>
                <Link to="/auth/login">Back to sign in</Link>
            </div>
        );
    }

    return (
        <div className="login-page-container">
            <h1>Forgot password</h1>
            <p>Enter your account's email and we'll send you a link to set a new password.</p>
            <form onSubmit={handleSubmit}>
                <div className="login-field">
                    <label htmlFor="forgot-email">Email</label>
                    <input
                        id="forgot-email"
                        type="email"
                        autoComplete="username"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        aria-invalid={emailError ? true : undefined}
                        aria-describedby={emailError ? "forgot-email-error" : undefined}
                        required
                    />
                    {emailError && (
                        <p id="forgot-email-error" className="login-error">
                            {emailError}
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
                    Send reset link
                </button>
            </form>
            <Link to="/auth/login">Back to sign in</Link>
        </div>
    );
}

export default ForgotPasswordPage;
