export const AuthEnums = {
    AUTHENTICATED: "AUTHENTICATED",
    UNAUTHENTICATED: "UNAUTHENTICATED",
    CHECKING: "CHECKING",
    /** The check got no answer that says yes or no (the backend is down): neither signed in nor signed out. */
    CHECK_FAILED: "CHECK_FAILED",
} as const;

export type AuthStatus = (typeof AuthEnums)[keyof typeof AuthEnums];
