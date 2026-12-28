import { Component, type ErrorInfo, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ErrorScreen } from "./ErrorScreen";

declare global {
    interface Window {
        /** AD-43: set by the page's inline script (src/server/clientErrors.ts), missing where it did not run (tests). */
        __reportError?: (error: unknown) => void;
    }
}

interface BoundaryProps {
    children: ReactNode;
    /** Changes on every navigation; a crashed screen is dropped when it does. */
    resetKey: string;
}

interface BoundaryState {
    crashed: boolean;
}

/**
 * AD-28: catches a render error anywhere below it (client only: on the server,
 * renderToString throws and app.tsx answers with the 500 page). Shows the fixed
 * ErrorScreen instead of a blank page with dead buttons, logs the error, and
 * tries the routes again after the next navigation.
 */
class Boundary extends Component<BoundaryProps, BoundaryState> {
    state: BoundaryState = { crashed: false };

    static getDerivedStateFromError(): BoundaryState {
        return { crashed: true };
    }

    componentDidCatch(error: unknown, info: ErrorInfo) {
        // React keeps an error it catches here to itself, so the page's own `error` listener never hears it.
        window.__reportError?.(error);
        console.error("[ui] render error", error, info.componentStack);
    }

    componentDidUpdate(prevProps: BoundaryProps, prevState: BoundaryState) {
        // Only a navigation away from a screen that was already showing. A page that crashes
        // on arrival commits with a new key and crashed together: resetting then would render
        // it (and log it) a second time.
        if (prevState.crashed && this.state.crashed && prevProps.resetKey !== this.props.resetKey) {
            this.setState({ crashed: false });
        }
    }

    render() {
        return this.state.crashed ? <ErrorScreen /> : this.props.children;
    }
}

interface ErrorBoundaryProps {
    children: ReactNode;
}

/** The top-level boundary around the routes; resets when the location changes. */
export function ErrorBoundary({ children }: ErrorBoundaryProps) {
    const location = useLocation();
    return (
        <Boundary resetKey={location.key}>
            {children}
        </Boundary>
    );
}
