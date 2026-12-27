import { ERROR_MESSAGE, ERROR_RELOAD, ERROR_TITLE } from "../components/error-screen/errorText";

/**
 * AD-28: the page a failed SSR render answers with (status 500). Self-contained:
 * inline CSS, no bundle, no state, no script, so it shows even when the thing
 * that broke is the app itself. The same fixed text as the client ErrorScreen,
 * never the error. Reload is a plain link to this same URL (`href=""`), so it
 * needs no script. `nonce`: this response's, for the inline style (AD-40).
 */
export const errorPageHtml = (nonce: string): string => `<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${ERROR_TITLE}</title>
        <style nonce="${nonce}">
            body { margin: 0; background: #f1f3f5; color: #0a3a40; font-family: "Segoe UI", Arial, Helvetica, sans-serif; }
            main { max-width: 28rem; margin: 4rem auto; padding: 0 1rem; text-align: center; }
            h1 { font-size: 1.25rem; margin: 0 0 0.75rem; }
            p { margin: 0 0 1.5rem; }
            a { display: inline-block; padding: 0.5rem 1rem; border: 1px solid #adb5bd; border-radius: 0.25rem; background: #fff; color: inherit; text-decoration: none; }
        </style>
    </head>
    <body>
        <main role="alert">
            <h1>${ERROR_TITLE}</h1>
            <p>${ERROR_MESSAGE}</p>
            <a href="">${ERROR_RELOAD}</a>
        </main>
    </body>
</html>
`;
