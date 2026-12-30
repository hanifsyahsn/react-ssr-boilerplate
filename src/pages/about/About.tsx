import { DEFAULT_ERROR_MESSAGE } from "../../service/jsonApi";
import { usePageData } from "../../hooks/usePageData";
import { usePageHead } from "../../hooks/usePageHead";
import type { PageComponent } from "../../types/routing";

/** Public demo data for the About page (no backend needed). Not through /api: that path belongs to the backend. */
export const ABOUT_URL = "https://jsonplaceholder.typicode.com/todos/1";

const KEY = "about";

async function loadAbout(signal: AbortSignal): Promise<{ title: string }> {
    const res = await fetch(ABOUT_URL, { signal });
    if (!res.ok) throw new Error(`The demo data answered ${res.status}`);
    return res.json();
}

const About: PageComponent = () => {
    const { data, error } = usePageData(KEY, loadAbout);
    usePageHead({ description: data?.title });
    return (
        <div>
            <h1>About Page</h1>
            <p>{data?.title}</p>
            {error && <p role="alert">{DEFAULT_ERROR_MESSAGE}</p>}
        </div>
    );
};

About.fetchData = async ({ keep, signal }) => keep(KEY, await loadAbout(signal));

export default About;
