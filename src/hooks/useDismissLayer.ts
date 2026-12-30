import { type RefObject, useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { focusInReach } from "./useInertBehind";

/** How long to wait for the click of a tap before it counts as one that gets none. */
const NO_CLICK_MS = 500;

/** The open layers, the last opened on top. Only the top one reacts to Esc and to a tap outside. */
const layers: object[] = [];

interface DismissLayer {
    open: boolean;
    close: () => void;
    /** Gets the focus back after Esc: the button that opened the layer. */
    returnFocusRef?: RefObject<HTMLElement | null>;
    /**
     * For a floating menu: the element that holds its button and its panel. A tap outside it closes the menu and does
     * nothing else. Leave it out for a panel with a `LayerBackdrop` of its own (a dialog, a sidebar).
     */
    insideRef?: RefObject<HTMLElement | null>;
}

/**
 * One closing rule for every layer the app opens (AD-34): Esc closes the top one and puts the focus back on the button
 * that opened it; going to another page closes it; a tap outside only closes, never runs what is underneath.
 *
 * A floating menu has no backdrop, because that would also catch swipes: the page, or a wide table, still scrolls
 * under the finger. So its taps are stopped here, on `document` in the capture phase, before the page sees them.
 * A swipe ends without a click and leaves the menu open.
 */
export function useDismissLayer({ open, close, returnFocusRef, insideRef }: DismissLayer): void {
    const { pathname } = useLocation();
    // The listeners below live as long as the layer is open and must call the newest `close`.
    const latest = useRef({ open, close });
    useEffect(() => {
        latest.current = { open, close };
    });

    useEffect(() => {
        if (!open) return;
        const layer = {};
        layers.push(layer);
        const onTop = () => layers[layers.length - 1] === layer;

        const onKeyDown = (event: KeyboardEvent) => {
            // `defaultPrevented`: a form popup inside took this Esc. `isComposing`: Esc ends an input method's word.
            if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !onTop()) return;
            event.preventDefault(); // one Esc, one layer: the next one on top must not take it too
            latest.current.close();
            focusInReach(returnFocusRef?.current);
        };

        const isOutside = (event: Event) => event.target instanceof Node && !insideRef?.current?.contains(event.target);
        const swallow = (event: Event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
        };
        let startedInside = false;
        const onMouseDown = (event: MouseEvent) => {
            startedInside = !isOutside(event);
            // Stopped too: the focus stays, and nothing underneath that acts on mousedown runs.
            if (onTop() && !startedInside) swallow(event);
        };
        // An iPhone sends no mousedown and no click for a tap on plain text or an empty spot, only this. A swipe ends in
        // `pointercancel` instead, so it still leaves the menu open.
        let noClick: ReturnType<typeof setTimeout> | undefined;
        const onPointerUp = (event: PointerEvent) => {
            if (event.pointerType !== "touch" || !onTop() || !isOutside(event)) return;
            clearTimeout(noClick);
            noClick = setTimeout(() => latest.current.close(), NO_CLICK_MS);
        };
        const onClick = (event: MouseEvent) => {
            clearTimeout(noClick);
            // `detail` 0: a click from the keyboard or from code, not a tap.
            if (event.detail === 0 || !onTop() || !isOutside(event)) return;
            swallow(event);
            // Text selected in the menu with the button let go outside is no tap outside.
            if (!startedInside) latest.current.close();
            startedInside = false;
        };

        document.addEventListener("keydown", onKeyDown);
        if (insideRef) {
            document.addEventListener("mousedown", onMouseDown, true);
            document.addEventListener("click", onClick, true);
            document.addEventListener("pointerup", onPointerUp, true);
        }
        return () => {
            layers.splice(layers.indexOf(layer), 1);
            document.removeEventListener("keydown", onKeyDown);
            document.removeEventListener("mousedown", onMouseDown, true);
            document.removeEventListener("click", onClick, true);
            document.removeEventListener("pointerup", onPointerUp, true);
            clearTimeout(noClick);
        };
    }, [open, returnFocusRef, insideRef]);

    const shownOn = useRef(pathname);
    useEffect(() => {
        if (shownOn.current === pathname) return;
        shownOn.current = pathname;
        if (latest.current.open) latest.current.close();
    }, [pathname]);
}
