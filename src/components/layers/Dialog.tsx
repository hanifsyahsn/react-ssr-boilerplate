import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef } from "react";
import { useDismissLayer } from "../../hooks/useDismissLayer";
import { focusInReach, useInertBehind } from "../../hooks/useInertBehind";
import { useScrollLock } from "../../hooks/useScrollLock";
import "./styles.css";

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

/** What Tab reaches in the panel, in order. */
const focusableIn = (panel: HTMLElement) =>
    [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.tabIndex >= 0 && !el.matches(":disabled, [type=hidden]") && el.closest("[hidden]") === null
    );

/** Dimmed layer under a dialog or a sidebar: a tap outside lands here, so it closes the layer and nothing else. */
export function LayerBackdrop({ onClose }: { onClose: () => void }) {
    // Esc is the keyboard's way (useDismissLayer).
    // mousedown: the focus stays in the layer, or Tab would go on in the page behind when `onClose` decides not to close
    return (
        <div
            className="layer-backdrop"
            aria-hidden="true"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onClose}
        />
    );
}

export interface DialogProps {
    open: boolean;
    onClose: () => void;
    title: string;
    children: ReactNode;
    /** Buttons below the content, which stay in view while the content scrolls. */
    footer?: ReactNode;
    /**
     * Gets the focus back when the dialog closes. Default: what had the focus when it opened. Pass the button that
     * opens it: Safari doesn't focus a button on click.
     */
    returnFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * A dialog over the page (AD-34). The focus moves into it (to an `autoFocus` element, else to the dialog itself), Tab
 * stays inside, and the page behind is out of reach and doesn't scroll. Render it outside elements with `transform` or `filter`: they would
 * become its frame instead of the screen.
 */
export function Dialog({ open, ...props }: DialogProps) {
    // Closed = not there at all: what was typed in it is gone the next time, and it costs nothing.
    return open ? <OpenDialog {...props} /> : null;
}

function OpenDialog({ onClose, title, children, footer, returnFocusRef }: Omit<DialogProps, "open">) {
    const titleId = useId();
    const frame = useRef<HTMLDivElement>(null);
    const panel = useRef<HTMLDivElement>(null);

    useDismissLayer({ open: true, close: onClose });
    useScrollLock(true);
    useInertBehind(frame);

    // The opener as it was when the dialog appeared. During render, because an `autoFocus` child takes the focus before effects run.
    const opener = useRef<Element | null | undefined>(undefined);
    if (opener.current === undefined && typeof document !== "undefined") opener.current = document.activeElement;

    useEffect(() => {
        const element = panel.current;
        if (element && !element.contains(document.activeElement)) focusInReach(element);
        return () => {
            // Only when the focus went down with the dialog: a page that was opened from it keeps its own.
            if (document.activeElement !== document.body && !element?.contains(document.activeElement)) return;
            const target = returnFocusRef?.current ?? opener.current;
            if (target instanceof HTMLElement && target.isConnected) focusInReach(target);
        };
    }, [returnFocusRef]);

    const keepTabInside = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "Tab" || event.defaultPrevented) return;
        const items = focusableIn(event.currentTarget);
        const [first, last] = [items[0] ?? event.currentTarget, items[items.length - 1] ?? event.currentTarget];
        const at = document.activeElement;
        const leaving = event.shiftKey ? at === first || at === event.currentTarget : at === last || items.length === 0;
        event.stopPropagation(); // a dialog inside this one keeps its own Tab
        if (!leaving) return;
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
    };

    return (
        <div ref={frame} className="dialog-frame">
            <LayerBackdrop onClose={onClose} />
            <div
                ref={panel}
                className="dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                onKeyDown={keepTabInside}
            >
                <h2 id={titleId} className="dialog-title">
                    {title}
                </h2>
                <div className="dialog-body">{children}</div>
                {footer && <div className="dialog-footer">{footer}</div>}
            </div>
        </div>
    );
}
