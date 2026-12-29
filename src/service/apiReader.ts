/**
 * Reads from the backend, in the browser (`api` of api.ts is one) as well as on the server (`request.api` in a page's
 * `fetchData`), so one service function serves both:
 *
 *     export async function getNote(id: string, { api: reader = api, signal }: ReadOptions = {}): Promise<Note> {
 *         try {
 *             const { data } = await reader.get<JsonApiDocument>(`/notes/${encodeURIComponent(id)}`, { signal });
 *             return deserializeOne<Note>(data);
 *         } catch (err) {
 *             throw toApiError(err, "Failed to load the note");
 *         }
 *     }
 */
export interface ApiReader {
    /** `path` is the one after `/api`, e.g. `/me/sessions`. */
    get<T>(path: string, options?: { signal?: AbortSignal }): Promise<{ data: T }>;
}

/** What a service function that reads takes besides its own arguments. */
export interface ReadOptions {
    api?: ApiReader;
    signal?: AbortSignal;
}
