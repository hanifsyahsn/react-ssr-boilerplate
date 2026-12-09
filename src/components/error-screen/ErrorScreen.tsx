import { ERROR_MESSAGE, ERROR_RELOAD, ERROR_TITLE } from "./errorText";

/** AD-28: what a visitor sees instead of a page that crashed. Fixed text only. */
export function ErrorScreen() {
    return (
        <div role="alert" className="mx-auto my-16 max-w-md px-4 text-center">
            <h1 className="mb-3 text-xl">{ERROR_TITLE}</h1>
            <p className="mb-6">{ERROR_MESSAGE}</p>
            <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded border border-gray-400 bg-white px-4 py-2 hover:bg-gray-50"
            >
                {ERROR_RELOAD}
            </button>
        </div>
    );
}
