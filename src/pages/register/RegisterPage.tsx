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

/**
 * "Create an account" (`/auth/register`). The backend answers the same for a new and a taken email (it never tells
 * whether an account exists), so after a send the page always shows "Check your email", never "Account created",
 * with a Sign in link that hands the email to the login form.
 */
function RegisterPage() {
    const loadingCtx = useLoading();
    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [sentTo, setSentTo] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    // One request at a time: a second submit while the first runs would find the email taken, and send its owner a
    // "You already have an account" email next to the verification link.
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
            await register({ name, email, password });
            setPassword("");
            setSentTo(email.trim());
        } catch (err) {
            if (err instanceof JsonApiError) {
                const fields = err.fieldErrors();
                const shown: FieldErrors = {
                    name: fields.name,
                    email: fields.email,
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

    if (sentTo) {
        return (
            <div className="login-page-container">
                <h1>Check your email</h1>
                <p role="status">
                    We've sent the next step to <strong>{sentTo}</strong>.
                </p>
                <p className="login-hint">After opening the link, or if you already have an account, sign in.</p>
                <Link to="/auth/login" state={{ email: sentTo }}>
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
