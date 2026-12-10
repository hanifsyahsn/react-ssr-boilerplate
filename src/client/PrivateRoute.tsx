import type { ReactNode } from "react";
import { useSelector } from "react-redux";
import { Navigate, useLocation } from "react-router-dom";
import { AuthEnums } from "../enums/auth";
import { loginUrl } from "../service/loginNext";
import type { RootState } from "../store";

interface PrivateRouteProps {
    children: ReactNode;
}

function PrivateRoute({ children }: PrivateRouteProps) {
    const auth = useSelector((state: RootState) => state.data.auth);
    const location = useLocation();

    if (auth.status === AuthEnums.CHECKING) {
        return null;
    }

    if (auth.status === AuthEnums.UNAUTHENTICATED) {
        // `next`: signing in comes back to this page (and its query / hash).
        return <Navigate to={loginUrl(`${location.pathname}${location.search}${location.hash}`)} replace />;
    }

    return <>{children}</>;
}

export default PrivateRoute;
