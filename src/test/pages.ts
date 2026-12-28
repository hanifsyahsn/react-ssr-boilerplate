import { loadPage } from "../pages/lazyPage";
import { routes } from "../routes";

/** Loads every page's code, so a test that renders `App` sees its page at once, like the browser after hydration. */
export async function loadAllPages(): Promise<void> {
    await Promise.all(routes.map(loadPage));
}
