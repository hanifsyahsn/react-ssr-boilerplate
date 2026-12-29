import { useEffect, useLayoutEffect } from "react";

declare global {
    interface Window {
        /** Set by the client entry right before hydrateRoot: React handles taps from here on. */
        __reactListening?: boolean;
        /** The last button tapped before React listened (inline script in the HTML shell). */
        __earlyTap?: HTMLButtonElement;
    }
}

/** Input types whose value the user types; others (checkbox, radio, file, hidden, buttons) are left alone. */
const TYPED_INPUT = /^(text|password|email|search|tel|url|number|date|datetime-local|month|week|time|color|range)$/;

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * The options the server HTML selects, as the browser reads it: the `selected` ones; with none
 * (an uncontrolled select, or a state value no option matches) a single select shows its first
 * usable option, a multiple or list select shows nothing.
 */
function serverSelected(select: HTMLSelectElement): HTMLOptionElement[] {
    const options = Array.from(select.options);
    const marked = options.filter((option) => option.defaultSelected);
    if (select.multiple) return marked;
    const last = marked[marked.length - 1];
    if (last) return [last];
    const first = select.size > 1 ? undefined : options.find((option) => !option.matches(":disabled")); // also in a disabled optgroup
    return first ? [first] : [];
}

function typedBeforeReact(field: Field): boolean {
    if (field instanceof HTMLSelectElement) {
        const server = serverSelected(field);
        return Array.from(field.options).some((option) => option.selected !== server.includes(option));
    }
    if (field instanceof HTMLInputElement && !TYPED_INPUT.test(field.type)) return false;
    return field.value !== field.defaultValue;
}

/**
 * Hands a value typed before React listened over to React (its onChange runs), the way a
 * keystroke would. Without it the field shows the text while React's state keeps the server
 * value, so a submit sends the old (empty) values.
 *
 * A select's onChange runs on any `change` event (its value is set again first: an earlier
 * hand-over's render may have reset it to React's state). For inputs and textareas React only calls
 * onChange when the DOM value differs from the value its tracker recorded, and hydration
 * recorded the typed text. So: set the server value through the element's own `value`
 * property (React's tracker sees it), put the typed text back through the built-in setter
 * (the tracker doesn't), then fire `input`.
 */
function handOver(field: Field, typed: string | boolean[]): void {
    if (field instanceof HTMLSelectElement) {
        // An earlier hand-over's render may have reset it to React's state
        Array.from(field.options).forEach((option, i) => {
            option.selected = (typed as boolean[])[i] === true;
        });
        field.dispatchEvent(new Event("change", { bubbles: true }));
        return;
    }
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    field.value = field.defaultValue;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, typed as string);
    field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Remembers the caret of the field the visitor is typing in. Writing a value moves it to the end, and React writes it
 * once more when it renders the handed-over values, in a microtask. So call the result in a microtask after that: still
 * before the next keystroke. A browser gives no caret for an email field, so there it stays at the end.
 */
function rememberCaret(): () => void {
    const field = document.activeElement;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return () => {};
    const { selectionStart, selectionEnd, selectionDirection } = field;
    return () => {
        if (selectionStart === null || document.activeElement !== field) return;
        field.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
    };
}

/**
 * Hands every field in `root` that was changed before React listened over to React.
 * Returns how many. All typed values are read first: the first hand-over can re-render
 * the form, and that render resets every other controlled field's DOM to React's state.
 */
export function syncTypedValues(root: ParentNode): number {
    const changed = Array.from(root.querySelectorAll<Field>("input, textarea, select"))
        .filter(typedBeforeReact)
        .map(
            (field) =>
                [
                    field,
                    field instanceof HTMLSelectElement ? Array.from(field.options, (o) => o.selected) : field.value,
                ] as const
        );
    if (changed.length === 0) return 0;
    const putCaretBack = rememberCaret();
    for (const [field, typed] of changed) handOver(field, typed);
    queueMicrotask(putCaretBack);
    return changed.length;
}

/**
 * AD-11: removes the server-rendered `#server-loader` (the line at the top) once hydration has
 * committed, and finishes what the visitor did before that. hydrateRoot returns before it
 * hydrates (it runs in chunks afterwards), so doing it right after the call (or on a timer)
 * would be too early. Text typed before React listened is handed over in the
 * layout effect, part of the commit itself: a tap that lands right after the commit, before
 * the other effects have run, would else send empty fields. Then a button tapped before React
 * gets its tap replayed, in the next task, when React has applied the handed-over values. Rendered in both trees (server and client), renders nothing.
 */
export function LiftLoader() {
    useLayoutEffect(() => {
        const root = document.getElementById("root");
        if (root) syncTypedValues(root);
    }, []);
    useEffect(() => {
        document.getElementById("server-loader")?.remove();
        const tap = window.__earlyTap;
        window.__earlyTap = undefined;
        if (tap) {
            setTimeout(() => {
                if (tap.isConnected) tap.click();
            }, 0);
        }
    }, []);
    return null;
}
