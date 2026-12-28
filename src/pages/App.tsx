import { Routes, Route, Link, useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { routes } from "../routes";
import PrivateRoute from "../client/PrivateRoute";
import { ErrorBoundary } from "../components/error-screen";
import { PushCard, WebPushProvider } from "../components/web-push";
import { logoutThunk } from "../store";
import { AuthEnums } from "../enums/auth";
import { APP_VERSION } from "../version";
import type { AppDispatch, RootState } from "../store";
import type { RouteContext } from "../types/routing";

interface AppProps {
    context?: RouteContext;
}

const App = ({ context }: AppProps) => {
    const auth = useSelector((state: RootState) => state.data.auth);
    const dispatch = useDispatch<AppDispatch>();
    const navigate = useNavigate();

    const handleLogout = async () => {
        await dispatch(logoutThunk());
        navigate("/auth/login");
    };

    return (
        <WebPushProvider>
            <div>
                <nav>
                    <Link to="/">Home</Link> | <Link to="/about">About</Link>
                    {" | "}
                    {auth.status === AuthEnums.AUTHENTICATED ? (
                        <>
                            Hi, {auth.user?.name} | <Link to="/account/password">Change password</Link> |{" "}
                            <Link to="/account/devices">Devices</Link>{" "}
                            <button type="button" onClick={handleLogout}>
                                Logout
                            </button>
                        </>
                    ) : (
                        <Link to="/auth/login">Login</Link>
                    )}
                </nav>
                {/* AD-28: a page that crashes shows the fixed error screen, the nav stays usable. */}
                <ErrorBoundary>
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
                </ErrorBoundary>
                {/* AD-13: outside the error boundary, so a crashed page still shows which version it is. */}
                <footer>Version {APP_VERSION}</footer>
                <PushCard />
            </div>
        </WebPushProvider>
    );
};

export default App;
