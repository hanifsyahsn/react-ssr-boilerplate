import { APP_VERSION } from "../version";

// AD-11: what the HTML shell does before the client bundle runs. Inline, plain CSS
// and ES5 on purpose: it must work before (and without) the bundle and stylesheet.

/** How long the line stays when the bundle never removes it. */
export const LOADER_FADE_AFTER_S = 10;

/**
 * A thin moving line at the top until React has hydrated the page (`LiftLoader` removes it). It covers nothing:
 * the server's HTML is there to read at once, and what the visitor types or taps meanwhile is kept
 * (`EARLY_INPUT_SCRIPT`, `LiftLoader`). It shows after 0.15 s, so a fast load has no flash of it, and goes away
 * by itself after 10 s if the bundle never runs.
 * Plain CSS, not Tailwind: older Safari drops Tailwind's `@layer` and `oklab()`.
 */
export const LOADER_CSS = `#server-loader {
                position: fixed;
                top: 0;
                right: 0;
                left: 0;
                z-index: 999999;
                height: 3px;
                overflow: hidden;
                pointer-events: none;
                background: #e5e7eb;
                opacity: 0;
                animation: boot-loader-in 0.2s 0.15s forwards, boot-loader-out 0.3s ${LOADER_FADE_AFTER_S}s forwards;
            }
            .boot-loader__bar { width: 40%; height: 100%; background: #4b5563; animation: boot-loader-move 1.2s ease-in-out infinite; }
            @keyframes boot-loader-move { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
            @keyframes boot-loader-in { to { opacity: 1; } }
            @keyframes boot-loader-out { from { opacity: 1; } to { opacity: 0; visibility: hidden; } }
            @media (prefers-reduced-motion: reduce) {
                .boot-loader__bar { width: 100%; animation: none; }
            }`;

export const LOADER_HTML = `<div id="server-loader" role="progressbar" aria-label="Loading">
            <div class="boot-loader__bar"></div>
        </div>`;

/**
 * Until React listens (`window.__reactListening`, set by the client entry right before
 * hydrateRoot): remember the last button tapped inside #root, for `LiftLoader` to replay,
 * and block native form submission: it would reload the page and lose what was typed, and
 * since the forms have no `method` it is a GET, so in a form whose fields have a `name`
 * every field (the password too) would land in the URL. Implicit submission (Enter in a
 * field) is blocked too: it submits the form the same way.
 * A tap after React listens (React handles taps made while it hydrates) drops the remembered
 * one: replaying the older tap on top of it could run an action twice. So does typing after the tap:
 * whoever taps "Log in" and then goes back to correct the password doesn't want half of it sent.
 */
export const EARLY_INPUT_SCRIPT =
    'document.addEventListener("click",function(e){if(window.__reactListening){window.__earlyTap=undefined;return}var b=e.target&&e.target.closest&&e.target.closest("#root button");if(b)window.__earlyTap=b},true);' +
    'document.addEventListener("input",function(){if(!window.__reactListening)window.__earlyTap=undefined},true);' +
    'document.addEventListener("submit",function(e){if(!window.__reactListening)e.preventDefault()},true);';

/** Class of every bundle <script> in the HTML, by which BUNDLE_RETRY_SCRIPT knows them. */
export const BUNDLE_SCRIPT_CLASS = "client-bundle";

/**
 * Runs before the first bundle <script> is parsed and hears one fail to load. A listener, not an
 * `onerror=` attribute: a CSP nonce never covers an event-handler attribute (AD-40). Load errors
 * don't bubble, so it listens in the capture phase. A page restored from an old copy (a tab the browser
 * reopened, a back/forward visit) can name a bundle an earlier deploy had and the current
 * one no longer serves: nothing would run and every button stays dead. Reload once to get
 * the current HTML.
 *
 * `__reloadOnce` is the only place that reloads for a missing file, also for a page's own file later on
 * (`src/pages/lazyPage.tsx`): once per address and version however many files fail, so nothing loops. False = this
 * address had its reload already, or the browser blocks storage and a loop couldn't be ruled out.
 * A script the browser itself drops because the visitor is leaving also counts as failed: a reload then would
 * cancel where they are going.
 */
export const BUNDLE_RETRY_SCRIPT =
    "(function(){var left=false,leave=function(){left=true};" +
    'addEventListener("beforeunload",leave);addEventListener("load",function(){removeEventListener("beforeunload",leave)});' +
    `window.__reloadOnce=function(){try{var k="reload-once:${APP_VERSION}:"+location.pathname;` +
    'if(sessionStorage.getItem(k))return false;sessionStorage.setItem(k,"1");location.reload();return true}catch(_){return false}};' +
    `document.addEventListener("error",function(e){var s=e.target;if(s&&s.className==="${BUNDLE_SCRIPT_CLASS}"&&!left)window.__reloadOnce()},true)})();`;
