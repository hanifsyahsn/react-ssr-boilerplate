import { APP_VERSION } from "../version";

// AD-11: what the HTML shell does before the client bundle runs. Inline, plain CSS
// and ES5 on purpose: it must work before (and without) the bundle and stylesheet.

/** How long the loader may cover the page when the bundle never lifts it. */
export const LOADER_FADE_AFTER_S = 10;

/**
 * The loader covering the page until React has hydrated it (`LiftLoader` removes it).
 * Plain CSS, not Tailwind: Tailwind's `@layer` and `oklab()` are dropped by older Safari,
 * which showed the page before it could react to taps. If the bundle never runs, the
 * loader fades out by itself after 10 s instead of locking the page.
 */
export const LOADER_CSS = `#server-loader {
                position: fixed;
                top: 0;
                right: 0;
                bottom: 0;
                left: 0;
                z-index: 999999;
                display: flex;
                align-items: center;
                justify-content: center;
                background: rgba(249, 250, 251, 0.75);
                -webkit-backdrop-filter: blur(4px);
                backdrop-filter: blur(4px);
                animation: boot-loader-out 0.3s ${LOADER_FADE_AFTER_S}s forwards;
            }
            .boot-loader__rings { position: relative; width: 128px; height: 128px; }
            .boot-loader__ring,
            .boot-loader__glow {
                position: absolute;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                box-sizing: border-box;
                border-radius: 50%;
            }
            .boot-loader__ring { border: 3px solid #e5e7eb; animation: boot-loader-spin 3s linear infinite; }
            .boot-loader__ring--a { border-right-color: #4b5563; border-bottom-color: #4b5563; }
            .boot-loader__ring--b { border-top-color: #4b5563; animation-duration: 2s; animation-direction: reverse; }
            .boot-loader__glow {
                background: linear-gradient(to top right, rgba(156, 163, 175, 0.2), transparent, rgba(156, 163, 175, 0.1));
                filter: blur(4px);
                animation: boot-loader-pulse 2s ease-in-out infinite;
            }
            .boot-loader__label {
                position: absolute;
                width: 1px;
                height: 1px;
                margin: -1px;
                overflow: hidden;
                clip: rect(0 0 0 0);
                white-space: nowrap;
                border: 0;
            }
            @keyframes boot-loader-spin { to { transform: rotate(360deg); } }
            @keyframes boot-loader-pulse { 50% { opacity: 0.5; } }
            @keyframes boot-loader-out { to { opacity: 0; visibility: hidden; } }
            @media (prefers-reduced-motion: reduce) {
                .boot-loader__ring,
                .boot-loader__glow { animation: none; }
            }`;

export const LOADER_HTML = `<div id="server-loader" role="status" aria-live="polite">
            <div class="boot-loader__rings">
                <div class="boot-loader__ring boot-loader__ring--a"></div>
                <div class="boot-loader__ring boot-loader__ring--b"></div>
                <div class="boot-loader__glow"></div>
            </div>
            <span class="boot-loader__label">Loading…</span>
        </div>`;

/**
 * Until React listens (`window.__reactListening`, set by the client entry right before
 * hydrateRoot): remember the last button tapped inside #root, for `LiftLoader` to replay,
 * and block native form submission: it would reload the page and lose what was typed, and
 * since the forms have no `method` it is a GET, so in a form whose fields have a `name`
 * every field (the password too) would land in the URL. Implicit submission (Enter in a
 * field) is blocked too: it submits the form the same way.
 * A tap after React listens (React handles taps made while it hydrates) drops the remembered
 * one: replaying the older tap on top of it could run an action twice.
 */
export const EARLY_INPUT_SCRIPT =
    'document.addEventListener("click",function(e){if(window.__reactListening){window.__earlyTap=undefined;return}var b=e.target&&e.target.closest&&e.target.closest("#root button");if(b)window.__earlyTap=b},true);' +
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
