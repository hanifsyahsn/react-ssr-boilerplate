import { useState } from "react";
import { useDispatch } from "react-redux";
import { logoutThunk, type AppDispatch } from "../../store";
import { useLoading } from "../loading";

interface LogoutButtonProps {
    onLoggedOut: () => void;
}

/**
 * Only the server can end a session: the browser can't delete the cookies itself. When it can't be reached the user is
 * still signed in, and must hear that before leaving a shared computer.
 */
export function LogoutButton({ onLoggedOut }: LogoutButtonProps) {
    const dispatch = useDispatch<AppDispatch>();
    const loadingCtx = useLoading();
    const [failed, setFailed] = useState(false);

    const handleLogout = async () => {
        setFailed(false);
        loadingCtx?.setLoading(true);
        const result = await dispatch(logoutThunk());
        loadingCtx?.setLoading(false);
        if (logoutThunk.fulfilled.match(result)) onLoggedOut();
        else setFailed(true);
    };

    return (
        <>
            <button type="button" onClick={handleLogout}>
                Logout
            </button>
            {failed && (
                <p role="alert" className="text-(--danger)">
                    We couldn't log you out: you are still signed in. Please try again.
                </p>
            )}
        </>
    );
}
