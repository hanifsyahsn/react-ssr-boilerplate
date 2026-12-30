import { type RefObject, useLayoutEffect } from "react";

interface Layer {
    element: HTMLElement;
    aboveAll: boolean;
    /** What was in <body> when it opened. A list or calendar that one of its fields adds there later belongs to it. */
    page: Set<Element>;
}

/** The layers on screen, in the order they opened. */
const layers: Layer[] = [];
/** What we put out of reach: never something the page itself keeps `inert`. */
const held = new Set<Element>();
/** What asked for the focus while it was out of reach. */
let waiting: HTMLElement | null = null;
/** Sees what the page adds while a layer is open. */
let observer: MutationObserver | undefined;

const outOfReach = (element: Element) => element.closest("[inert]") !== null;

/** Only the top layer can be used: everything outside it is out of reach, the layers below it included. */
function update(): void {
    observer?.disconnect();
    const top = layers.filter((layer) => layer.aboveAll).pop() ?? layers[layers.length - 1];
    const behind = new Set<Element>();
    if (top) {
        observer ??= new MutationObserver(update);
        for (let el: Element = top.element; el !== document.body && el.parentElement; el = el.parentElement) {
            const inBody = el.parentElement === document.body;
            for (const sibling of el.parentElement.children) {
                if (sibling === el || sibling.matches("script, style, link")) continue;
                if (!inBody || top.page.has(sibling)) behind.add(sibling);
            }
            if (!inBody) observer.observe(el.parentElement, { childList: true });
        }
    }
    for (const element of held) {
        if (behind.has(element)) continue;
        element.removeAttribute("inert");
        held.delete(element);
    }
    for (const element of behind) {
        if (element.hasAttribute("inert")) continue;
        element.setAttribute("inert", "");
        held.add(element);
    }
}

/**
 * Moves the focus to an element, or keeps the wish until the layer over it is gone: `element.focus()` does nothing
 * there, without a word. For whatever moves the focus by itself, after a request or a page change (AD-34).
 */
export function focusInReach(element: HTMLElement | null | undefined): void {
    if (!element || element === document.body) return; // the body can't have it, so that is no wish
    if (layers.length > 0 && outOfReach(element)) {
        waiting = element;
        return;
    }
    waiting = null;
    element.focus({ preventScroll: true });
}

function open(layer: Layer): () => void {
    layers.push(layer);
    update();
    // Browsers do this too, but each at a moment of its own.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && outOfReach(focused)) focused.blur();
    return () => {
        layers.splice(layers.indexOf(layer), 1);
        update();
        if (!waiting || outOfReach(waiting)) return;
        const wish = waiting;
        waiting = null;
        // Not when something else has the focus by now
        const now = document.activeElement;
        if (!now || now === document.body || layer.element.contains(now)) focusInReach(wish);
    };
}

/**
 * While the component is on screen, everything outside `layer` is out of reach (AD-34): no focus, no click, and a screen
 * reader doesn't read it. `aboveAll`: for the loading overlay, which covers dialogs whenever they open.
 */
export function useInertBehind(layer: RefObject<HTMLElement | null>, { aboveAll = false } = {}): void {
    // Layout effect: undone before any other effect of the same change moves the focus into the page again.
    useLayoutEffect(() => {
        const element = layer.current;
        if (element) return open({ element, aboveAll, page: new Set(document.body.children) });
    }, [layer, aboveAll]);
}
