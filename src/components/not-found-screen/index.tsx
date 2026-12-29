import type { RouteContext } from "../../types/routing";

interface NotFoundScreenProps {
    context?: RouteContext;
}

/** "Page not found", for an address no route has and for a page whose record doesn't exist. On the server also the 404. */
export function NotFoundScreen({ context }: NotFoundScreenProps) {
    if (context) context.status = 404;
    return <h1>404 - Page Not Found</h1>;
}
