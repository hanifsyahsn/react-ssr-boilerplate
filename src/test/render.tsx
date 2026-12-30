import type { ReactElement } from "react";
import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { Provider } from "react-redux";
import { createStore, type AppStore, type DataState } from "../store";
import { AuthEnums } from "../enums/auth";
import { Loading } from "../components/loading";
import type { User } from "../types/auth";
import { DEFAULT_RUNTIME_CONFIG, RuntimeConfigProvider, type RuntimeConfig } from "../config/runtimeConfig";

export const TEST_USER: User = { id: "1", email: "demo@example.com", name: "Demo User", role: "user" };

/** Store seeded like the server would seed it, with optional overrides. */
export function makeStore(data: Partial<DataState> = {}): AppStore {
    return createStore({
        data: {
            pageData: {},
            pageDataOf: null,
            missingPage: null,
            auth: { user: null, status: AuthEnums.UNAUTHENTICATED },
            authNotice: null,
            loginChallenge: null,
            ...data,
        },
    });
}

export const authenticated = { auth: { user: TEST_USER, status: AuthEnums.AUTHENTICATED } };
export const checking = { auth: { user: null, status: AuthEnums.CHECKING } };
export const checkFailed = { auth: { user: null, status: AuthEnums.CHECK_FAILED } };

/** Prints the current path (and query) so tests can assert where navigation ended up. */
function LocationProbe() {
    const location = useLocation();
    return (
        <>
            <div data-testid="location">{location.pathname}</div>
            <div data-testid="location-search">{location.search}</div>
        </>
    );
}

interface RenderOptions {
    store?: AppStore;
    route?: string;
    /** Wrap `ui` in a route at this path (needed for components using useParams etc.). */
    path?: string;
    /** AD-29 runtime config the page sees (default: a real backend, `mockAuth: false`). */
    runtimeConfig?: RuntimeConfig;
}

/** Renders `ui` inside the same providers as the real app (Router, Redux, Loading). */
export function renderWithProviders(
    ui: ReactElement,
    { store = makeStore(), route = "/", path, runtimeConfig = DEFAULT_RUNTIME_CONFIG }: RenderOptions = {}
) {
    const result = render(
        <RuntimeConfigProvider value={runtimeConfig}>
            <MemoryRouter initialEntries={[route]}>
                <Provider store={store}>
                    <Loading>
                        {path ? (
                            <Routes>
                                <Route path={path} element={ui} />
                                <Route path="*" element={null} />
                            </Routes>
                        ) : (
                            ui
                        )}
                        <LocationProbe />
                    </Loading>
                </Provider>
            </MemoryRouter>
        </RuntimeConfigProvider>
    );
    return {
        ...result,
        store,
        location: () => result.getByTestId("location").textContent,
        /** The query string after the last navigation, `?` included ("" when none). */
        search: () => result.getByTestId("location-search").textContent,
    };
}
