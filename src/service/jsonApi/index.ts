// AD-16: the one JSON:API module. Pages and services use these, never hand-walk `included`
// or read `errors[0]` themselves.
export { deserialize, deserializeMany, deserializeOne } from "./deserialize";
export type { DeserializedDocument, Resource } from "./deserialize";
export { buildQuery, withQuery } from "./query";
export { serialize } from "./serialize";
export type { JsonApiRequestDocument } from "./serialize";
export { DEFAULT_ERROR_MESSAGE, JsonApiError, NetworkError, TimeoutError, toApiError } from "./errors";
export type { ApiFailure } from "./errors";
