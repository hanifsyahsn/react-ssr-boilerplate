import { useRef, useState, type FormEvent } from "react";
import { useLoading } from "../../components/loading";
import { PasswordInput } from "../../components/password-input";
import { useRetryWait } from "../../hooks/useRetryWait";
import { changePassword } from "../../service/authApi";
import { DEFAULT_ERROR_MESSAGE, JsonApiError } from "../../service/jsonApi";
import { newPasswordProblem } from "../../service/newPassword";
import { PASSWORD_CHANGED } from "../../service/session";
import "../login/styles.css";

type Field = "current" | "new";
type FieldErrors = Partial<Record<Field, string>>;

/**
 * "Change password" (`/account/password`, protected: a guest is sent to login). The current password is required.
 * After a 204 this device stays signed in and the backend signs every other one out: the page clears the form and
 * says so. A wrong current password shows under its field; 5 wrong ones are a 429 with `Retry-After`.
 */
function ChangePasswordPage() {
    const loadingCtx = useLoading();
    const [current, setCurrent] = useState("");
    const [password, setPassword] = useState("");
    const [changed, setChanged] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    // One request at a time: a second submit while the first runs would count as a wrong current password once the
    // first has changed it.
    const busy = useRef(false);
    const [submitting, setSubmitting] = useState(false);
    const { waitSeconds, startWait } = useRetryWait();

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy.current) return;
        setError(null);
        setChanged(false);
        const problem = newPasswordProblem(password, "New password");
        setFieldErrors(problem ? { new: problem } : {});
        if (problem) return;

        busy.current = true;
        setSubmitting(true);
        loadingCtx?.setLoading(true);
        try {
            await changePassword(current, password);
            setCurrent("");
            setPassword("");
            setChanged(true);
        } catch (err) {
            if (err instanceof JsonApiError) {
                const fields = err.fieldErrors();
                // A wrong current password (`wrong_password`) carries the current_password pointer: under that field.
                const shown: FieldErrors = { current: fields.current_password, new: fields.password };
                setFieldErrors(shown);
                if (!shown.current && !shown.new) setError(err.message);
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

    return (
        <div className="login-page-container">
            <h1>Change password</h1>
            {changed && (
                <p className="login-info" role="status">
                    {PASSWORD_CHANGED}
                </p>
            )}
            <form onSubmit={handleSubmit}>
                <div className="login-field">
                    <label htmlFor="current-password">Current password</label>
                    <PasswordInput
                        id="current-password"
                        autoComplete="current-password"
                        value={current}
                        onChange={(event) => setCurrent(event.target.value)}
                        aria-invalid={fieldErrors.current ? true : undefined}
                        aria-describedby={fieldErrors.current ? "current-password-error" : undefined}
                        required
                    />
                    {fieldErrors.current && (
                        <p id="current-password-error" className="login-error">
                            {fieldErrors.current}
                        </p>
                    )}
                </div>
                <div className="login-field">
                    <label htmlFor="new-password">New password</label>
                    <PasswordInput
                        id="new-password"
                        autoComplete="new-password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        aria-invalid={fieldErrors.new ? true : undefined}
                        aria-describedby={fieldErrors.new ? "new-password-error" : "new-password-hint"}
                        required
                    />
                    {fieldErrors.new ? (
                        <p id="new-password-error" className="login-error">
                            {fieldErrors.new}
                        </p>
                    ) : (
                        <p id="new-password-hint" className="login-hint">
                            At least 8 characters. Other devices will be signed out.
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
                    Change password
                </button>
            </form>
        </div>
    );
}

export default ChangePasswordPage;
