import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useLoading } from "../../components/loading";
import { PasswordInput } from "../../components/password-input";
import { useRetryWait } from "../../hooks/useRetryWait";
import { register } from "../../service/authApi";
import { DEFAULT_ERROR_MESSAGE, JsonApiError } from "../../service/jsonApi";
import { newPasswordProblem } from "../../service/newPassword";
import "../login/styles.css";

type Field = "name" | "email" | "password";
type FieldErrors = Partial<Record<Field, string>>;

/** The backend's 409 when the email (any case) already has an account. */
const CONFLICT = "conflict";

/**
 * "Create an account" (`/auth/register`). A 201 does not sign in: the page shows "Account created" (a verification
 * link is on its way; signing in now works too, since the emailed sign-in code verifies the address) with a Sign in
 * link that hands the email to the login form.
 */
function RegisterPage() {
    const loadingCtx = useLoading();
    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [createdEmail, setCreatedEmail] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    // One request at a time: a second submit while the first runs would answer 409 for the account just made.
    const busy = useRef(false);
    const [submitting, setSubmitting] = useState(false);
    const { waitSeconds, startWait } = useRetryWait();

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy.current) return;
        setError(null);
        const passwordProblem = newPasswordProblem(password);
        setFieldErrors(passwordProblem ? { password: passwordProblem } : {});
        if (passwordProblem) return;

        busy.current = true;
        setSubmitting(true);
        loadingCtx?.setLoading(true);
        try {
            const account = await register({ name, email, password });
            setPassword("");
            setCreatedEmail(account.email);
        } catch (err) {
            if (err instanceof JsonApiError) {
                const fields = err.fieldErrors();
                const shown: FieldErrors = {
                    name: fields.name,
                    email: err.code === CONFLICT ? err.message : fields.email,
                    password: fields.password,
                };
                setFieldErrors(shown);
                if (!shown.name && !shown.email && !shown.password) setError(err.message);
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

    if (createdEmail) {
        return (
            <div className="login-page-container">
                <h1>Account created</h1>
                <p role="status">
                    We sent a verification link to <strong>{createdEmail}</strong>.
                </p>
                <p className="login-hint">You can also sign in now: the sign-in code we email verifies your address too.</p>
                <Link to="/auth/login" state={{ email: createdEmail }}>
                    Sign in
                </Link>
            </div>
        );
    }

    const describedBy = (field: Field, hint?: string) => (fieldErrors[field] ? `register-${field}-error` : hint);
    const fieldError = (field: Field) =>
        fieldErrors[field] && (
            <p id={`register-${field}-error`} className="login-error">
                {fieldErrors[field]}
            </p>
        );

    return (
        <div className="login-page-container">
            <h1>Create an account</h1>
            <form onSubmit={handleSubmit}>
                <div className="login-field">
                    <label htmlFor="register-name">Name</label>
                    <input
                        id="register-name"
                        autoComplete="name"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        aria-invalid={fieldErrors.name ? true : undefined}
                        aria-describedby={describedBy("name")}
                        required
                    />
                    {fieldError("name")}
                </div>
                <div className="login-field">
                    <label htmlFor="register-email">Email</label>
                    <input
                        id="register-email"
                        type="email"
                        autoComplete="username"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        aria-invalid={fieldErrors.email ? true : undefined}
                        aria-describedby={describedBy("email")}
                        required
                    />
                    {fieldError("email")}
                </div>
                <div className="login-field">
                    <label htmlFor="register-password">Password</label>
                    <PasswordInput
                        id="register-password"
                        autoComplete="new-password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        aria-invalid={fieldErrors.password ? true : undefined}
                        aria-describedby={describedBy("password", "register-password-hint")}
                        required
                    />
                    {fieldError("password") || (
                        <p id="register-password-hint" className="login-hint">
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
                    Create account
                </button>
            </form>
            <p>
                Already have an account? <Link to="/auth/login">Sign in</Link>
            </p>
        </div>
    );
}

export default RegisterPage;
