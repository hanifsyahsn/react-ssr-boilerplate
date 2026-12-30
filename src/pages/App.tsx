import { NavLink, Route, Routes, useLocation, useNavigate } from "react-router";
import { useSelector } from "react-redux";
import { pageAddress } from "../matchRoute";
import { routes } from "../routes";
import PrivateRoute from "../client/PrivateRoute";
import { ErrorBoundary } from "../components/error-screen";
import { NotFoundScreen } from "../components/not-found-screen";
import { LogoutButton } from "../components/logout-button";
import { MAIN_ID, PageChange, SkipLink } from "../components/page-change";
import { PushCard, WebPushProvider } from "../components/web-push";
import { AuthEnums } from "../enums/auth";
import { APP_VERSION } from "../version";
import type { RootState } from "../store";
import type { RouteContext } from "../types/routing";

interface AppProps {
    context?: RouteContext;
}

const App = ({ context }: AppProps) => {
    const auth = useSelector((state: RootState) => state.data.auth);
    const address = pageAddress(useLocation());
    // The route exists, the record it is about doesn't (`fetchData`, `usePageData`).
    const isMissing = useSelector((state: RootState) => state.data.missingPage === address);
    const navigate = useNavigate();

    return (
        <WebPushProvider>
            <div>
                <SkipLink />
                <nav>
                    <NavLink to="/">Home</NavLink> | <NavLink to="/about">About</NavLink>
                    {" | "}
                    {auth.status === AuthEnums.AUTHENTICATED ? (
                        <>
                            Hi, {auth.user?.name} | <NavLink to="/account/password">Change password</NavLink> |{" "}
                            <NavLink to="/account/devices">Devices</NavLink>{" "}
                            <LogoutButton onLoggedOut={() => navigate("/auth/login")} />
                        </>
                    ) : (
                        <NavLink to="/auth/login">Login</NavLink>
                    )}
                </nav>
                <main id={MAIN_ID} tabIndex={-1}>
                    {/* AD-28: a page that crashes shows the fixed error screen, the nav stays usable. */}
                    <ErrorBoundary>
                        {isMissing ? (
                            <NotFoundScreen context={context} />
                        ) : (
                            <Routes>
                                {routes.map(({ path, component: Component, protected: isProtected }) => (
                                    <Route
                                        key={path}
                                        path={path}
                                        element={
                                            isProtected ? (
                                                <PrivateRoute>
                                                    <Component context={context} />
                                                </PrivateRoute>
                                            ) : (
                                                <Component context={context} />
                                            )
                                        }
                                    />
                                ))}
                            </Routes>
                        )}
                    </ErrorBoundary>
                </main>
                <PageChange />
                {/* AD-13: outside the error boundary, so a crashed page still shows which version it is. */}
                <footer>Version {APP_VERSION}</footer>
                <PushCard />
            </div>
        </WebPushProvider>
    );
};

export default App;
