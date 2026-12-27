import { useEffect } from "react";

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
 * Hands every field in `root` that was changed before React listened over to React.
 * Returns how many. All typed values are read first: the first hand-over can re-render
 * the form, and that render resets every other controlled field's DOM to React's state.
 */
export function syncTypedValues(root: ParentNode): number {
    const changed = Array.from(root.querySelectorAll<Field>("input, textarea, select"))
        .filter(typedBeforeReact)
        .map((field) => [field, field instanceof HTMLSelectElement ? Array.from(field.options, (o) => o.selected) : field.value] as const);
    for (const [field, typed] of changed) handOver(field, typed);
    return changed.length;
}

/**
 * AD-11: lifts the server-rendered `#server-loader` once hydration has committed.
 * hydrateRoot returns before it hydrates (it runs in chunks afterwards), so lifting
 * right after the call (or on a timer) left a window where buttons took taps but did
 * nothing. Effects run only after the hydrated tree commits. Text typed before React
 * listened is handed over to React, then a button tapped in that time gets its tap
 * replayed, in the next task: React applies the handed-over values in a microtask, and a
 * replayed submit must see them. Rendered in both trees (server and client), renders nothing.
 */
export function LiftLoader() {
    useEffect(() => {
        document.getElementById("server-loader")?.remove();
        const root = document.getElementById("root");
        if (root) syncTypedValues(root);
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
