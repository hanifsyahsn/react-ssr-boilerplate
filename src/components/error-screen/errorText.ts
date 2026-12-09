/**
 * AD-28: the one fixed text of the error screen, shared by the client boundary
 * (ErrorScreen) and the SSR 500 page (src/server/errorPage.ts). Never the error
 * itself: its message or stack must not reach the visitor.
 */
export const ERROR_TITLE = "Something went wrong";
export const ERROR_MESSAGE = "Please reload the page. If it keeps happening, try again later.";
export const ERROR_RELOAD = "Reload";
