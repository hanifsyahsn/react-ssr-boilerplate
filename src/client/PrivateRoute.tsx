import { type ReactNode, useEffect, useRef } from "react";
import { useSelector } from "react-redux";
import { Navigate, useLocation } from "react-router";
import { focusPage } from "../components/page-change";
import { SessionCheckFailed } from "../components/session-check-failed";
import { AuthEnums } from "../enums/auth";
import { loginUrl } from "../service/loginNext";
import type { RootState } from "../store";

interface PrivateRouteProps {
    children: ReactNode;
}

function PrivateRoute({ children }: PrivateRouteProps) {
    const auth = useSelector((state: RootState) => state.data.auth);
    const location = useLocation();
    const before = useRef(auth.status);

    // The page takes the place of "Try again", which had the focus: the same address, so no page change does this.
    useEffect(() => {
        const wasFailed = before.current === AuthEnums.CHECK_FAILED;
        before.current = auth.status;
        if (wasFailed && auth.status === AuthEnums.AUTHENTICATED) focusPage();
    }, [auth.status]);

    if (auth.status === AuthEnums.CHECKING) {
        return null;
    }

    if (auth.status === AuthEnums.CHECK_FAILED) {
        return <SessionCheckFailed />;
    }

    if (auth.status === AuthEnums.UNAUTHENTICATED) {
        // `next`: signing in comes back to this page (and its query / hash).
        return <Navigate to={loginUrl(`${location.pathname}${location.search}${location.hash}`)} replace />;
    }

    return <>{children}</>;
}

export default PrivateRoute;
