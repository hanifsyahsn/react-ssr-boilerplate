import { type FocusEvent, type MouseEvent, type ReactNode, useCallback, useId, useRef, useState } from "react";
import { useDismissLayer } from "../../hooks/useDismissLayer";
import "./styles.css";

export interface MenuProps {
    /** Text (and icon) of the button that opens it. */
    label: ReactNode;
    /** Name of the button for a screen reader, when `label` is only an icon. */
    ariaLabel?: string;
    /** `<Link>`s and `<button>`s. Choosing one closes the menu. */
    children: ReactNode;
    /** Which side of the button the panel lines up with. */
    align?: "left" | "right";
}

/**
 * A button with a floating panel of links and actions (AD-34). A plain list, not `role="menu"`: that role promises
 * arrow keys and takes Tab away, which people don't expect from a list of links.
 */
export function Menu({ label, ariaLabel, children, align = "left" }: MenuProps) {
    const [open, setOpen] = useState(false);
    const panelId = useId();
    const root = useRef<HTMLDivElement>(null);
    const button = useRef<HTMLButtonElement>(null);
    const close = useCallback(() => setOpen(false), []);

    useDismissLayer({ open, close, returnFocusRef: button, insideRef: root });

    const onPanelClick = (event: MouseEvent) => {
        if (!(event.target instanceof Element) || !event.target.closest("a[href], button")) return;
        // Back to the button before the item goes: a dialog the item opens returns the focus there later.
        button.current?.focus({ preventScroll: true });
        close();
    };

    // Tab went past the last item. No target: a click (Safari doesn't focus what is clicked) or another window.
    const onBlur = (event: FocusEvent) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close();
    };

    return (
        // biome-ignore lint/a11y/noStaticElementInteractions: only hears the focus leave the button and the panel in it
        <div className="menu" ref={root} onBlur={onBlur}>
            <button
                ref={button}
                type="button"
                aria-label={ariaLabel}
                aria-expanded={open}
                aria-controls={open ? panelId : undefined}
                onClick={() => setOpen(!open)}
            >
                {label}
            </button>
            {open && (
                // biome-ignore lint/a11y/useKeyWithClickEvents: only hears the clicks of the items in it, Enter included
                // biome-ignore lint/a11y/noStaticElementInteractions: as above, nothing to press in the panel itself
                <div id={panelId} className={`menu-panel menu-panel-${align}`} onClick={onPanelClick}>
                    {children}
                </div>
            )}
        </div>
    );
}
