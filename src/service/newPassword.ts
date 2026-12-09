// A new password (reset now; register and change later) checked before it is sent, with the backend's own texts
// (its API.md "Validation error"): at least 8 characters, at most 72 bytes, both counted in Unicode NFC like the
// server. The server still checks everything (also characters Unicode hasn't assigned yet); this only saves a
// round trip and shows the limit as soon as it's known.

export const MIN_PASSWORD_CHARACTERS = 8;
export const MAX_PASSWORD_BYTES = 72;

/** The backend's message for a new password it would refuse on length, or null when the length is fine. */
export function newPasswordProblem(password: string, label = "Password"): string | null {
    const normalized = password.normalize("NFC");
    if ([...normalized].length < MIN_PASSWORD_CHARACTERS) {
        return `${label} must be at least ${MIN_PASSWORD_CHARACTERS} characters long.`;
    }
    if (new TextEncoder().encode(normalized).length > MAX_PASSWORD_BYTES) {
        return `${label} must be at most ${MAX_PASSWORD_BYTES} bytes (accented letters, non-Latin scripts and emoji take more than one byte each).`;
    }
    return null;
}
