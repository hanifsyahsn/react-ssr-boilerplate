import { Link, useParams, useSearchParams } from "react-router";
import { usePageData } from "../hooks/usePageData";
import { usePageHead } from "../hooks/usePageHead";
import api from "../service/api";
import type { ReadOptions } from "../service/apiReader";
import { deserializeOne, toApiError } from "../service/jsonApi";
import type { JsonApiDocument } from "../types/jsonApi";
import type { AppRoute, PageComponent, RouteContext } from "../types/routing";

// Purpose-built route table for testing the server's page contract
// (src/server/app.routes.test.ts swaps it in for src/routes.ts).

const Moved: PageComponent = ({ context }: { context?: RouteContext }) => {
    if (context) context.url = "/new-home";
    return null;
};

const Crash: PageComponent = () => {
    throw new Error("render exploded");
};

const BrokenData: PageComponent = () => <p>page without its data</p>;
BrokenData.fetchData = async () => {
    throw new Error("fetchData exploded");
};

/** Waits for something that isn't a call through `api`, and ignores that its time is up. */
const EndlessData: PageComponent = () => <p>page without its data</p>;
EndlessData.fetchData = () => new Promise(() => {});

const Secret: PageComponent = () => <p>secret page</p>;

// A protected page that loads data on the server: must only run for a confirmed user.
const SecretData: PageComponent = () => <p>secret data page</p>;
SecretData.fetchData = async ({ keep }) => keep("salary", "confidential");
const OneTime: PageComponent = () => <p>one-time page</p>;
const Fallback: PageComponent = () => <p>fallback</p>;

// Records that the server ran fetchData, so tests can tell which route matched.
const Cafe: PageComponent = () => <p>cafe page</p>;
Cafe.fetchData = async ({ keep }) => keep("matched", "café");

/** A service function as an app writes it: the browser and the server both load the note with it. */
async function getNote(id: string, { api: reader = api, signal }: ReadOptions = {}): Promise<{ title: string }> {
    try {
        const { data } = await reader.get<JsonApiDocument>(`/notes/${encodeURIComponent(id)}`, { signal });
        const { title } = deserializeOne<{ type: string; id: string; title: string }>(data);
        return { title };
    } catch (err) {
        throw toApiError(err, "Failed to load the note");
    }
}

/** A page about one record, named in the path (`/notes/7`) or in the query (`/notes?id=7`). */
const Note: PageComponent = () => {
    const [query] = useSearchParams();
    const id = useParams().id ?? query.get("id") ?? "";
    const { data, error, reload } = usePageData(`note:${id}`, (signal) => getNote(id, { signal }));
    return (
        <>
            <h1>{data?.title ?? "Note"}</h1>
            {error && <p role="alert">{error.message}</p>}
            <button type="button" onClick={() => void reload()}>
                Load again
            </button>
            <Link to="/notes/8">Note 8</Link> <Link to="/notes?id=8">Query 8</Link>{" "}
            <Link to="/one-time">Elsewhere</Link>
        </>
    );
};
Note.fetchData = async ({ params, query, api, keep }) => {
    const id = params.id ?? query.get("id") ?? "";
    keep(`note:${id}`, await getNote(id, { api }));
};

/** Named after the note it shows. */
const NamedNote: PageComponent = () => {
    const { id = "" } = useParams();
    const { data } = usePageData(`note:${id}`, (signal) => getNote(id, { signal }));
    usePageHead({ title: data?.title, description: data && `All about ${data.title}` });
    return (
        <>
            <h1>{data?.title ?? "Named note"}</h1>
            <Link to="/named/8">Named 8</Link> <Link to="/named/404">Named 404</Link>
        </>
    );
};
NamedNote.fetchData = Note.fetchData;

/** Knows its name at once, without any data. */
const FixedName: PageComponent = () => {
    usePageHead({ title: "Always the same" });
    return <p>fixed name page</p>;
};

/** Answers with a status of its own. */
const Gone: PageComponent = ({ context }: { context?: RouteContext }) => {
    if (context) context.status = 410;
    return <p>gone page</p>;
};

/** Keeps what its fetchData was told about the request. */
const Asked: PageComponent = () => <p>asked page</p>;
Asked.fetchData = async ({ params, query, user, keep }) => keep("asked", { params, tab: query.get("tab"), user });

/** Two answers, one after the other, and a bad habit: the id goes into the path as it is. */
const TwoAnswers: PageComponent = () => <p>two answers page</p>;
TwoAnswers.fetchData = async ({ api, keep, params }) => {
    keep("first", (await api.get("/notes/first")).data);
    keep("second", (await api.get(`/notes/${params.id}`)).data);
};

/** Two answers asked for at once; the first one decides how long the page waits when it fails. */
const AtOnce: PageComponent = () => <p>at once page</p>;
AtOnce.fetchData = async ({ api, keep }) => {
    const [note, comments] = await Promise.all([api.get("/notes/fails"), api.get("/notes/silent")]);
    keep("at-once", [note.data, comments.data]);
};

/** The home page of these routes, with data. */
const Start: PageComponent = () => (
    <>
        <p>start page</p>
        <Link to="/fixed-name">Fixed name</Link>
    </>
);
Start.fetchData = async ({ query, keep }) => keep("tab", query.get("tab"));

const Sessions: PageComponent = () => <p>sessions page</p>;
Sessions.fetchData = async ({ api, keep }) => keep("sessions", (await api.get("/me/sessions")).data);

export const routes: AppRoute[] = [
    { path: "/moved", component: Moved },
    { path: "/crash", component: Crash },
    { path: "/broken-data", component: BrokenData },
    { path: "/endless-data", component: EndlessData },
    { path: "/secret", component: Secret, protected: true },
    { path: "/secret-data", component: SecretData, protected: true },
    { path: "/one-time", component: OneTime, noStore: true },
    { path: "/café", component: Cafe },
    { path: "/", component: Start },
    { path: "/at-once", component: AtOnce },
    { path: "/notes", title: "Notes", component: Note },
    { path: "/notes/:id", title: "Note", component: Note },
    { path: "/named/:id", title: "Named note", description: "A note with a name of its own.", component: NamedNote },
    { path: "/fixed-name", component: FixedName },
    { path: "/gone", component: Gone },
    { path: "/asked/:name", component: Asked },
    { path: "/two-answers/:id", component: TwoAnswers },
    { path: "/sessions", component: Sessions, protected: true },
    { path: "*", component: Fallback },
];
