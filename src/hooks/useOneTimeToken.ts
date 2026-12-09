import { useEffect, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

/**
 * The one-time token of an emailed link (`?token=…`: reset password, verify email). Read once on the first render,
 * on the server and in the browser alike (so SSR and hydration agree), kept in memory, and taken out of the address
 * bar and this history entry as soon as the page runs in the browser (other query params stay). Pages using it are
 * `noStore` in `routes.ts`.
 */
export function useOneTimeToken(name = "token"): string {
    const navigate = useNavigate();
    const location = useLocation();
    const [searchParams] = useSearchParams();
    const [token] = useState(() => searchParams.get(name) ?? "");

    useEffect(() => {
        if (!searchParams.has(name)) return;
        const rest = new URLSearchParams(searchParams);
        rest.delete(name);
        const search = rest.toString();
        navigate(
            { pathname: location.pathname, search: search ? `?${search}` : "", hash: location.hash },
            { replace: true, state: location.state }
        );
    }, [name, searchParams, navigate, location.pathname, location.hash, location.state]);

    return token;
}
