import { useEffect } from "react";

// Shared by all open layers: with a confirm over a dialog, the page scrolls again only when the last one closes.
let holders = 0;
let before = { overflow: "", paddingRight: "" };

function lock(): void {
    holders += 1;
    if (holders > 1) return;
    const { documentElement: html, body } = document;
    // The scrollbar that is about to go (0 on phones). Its space is kept, or the page would jump sideways.
    const scrollbar = window.innerWidth - html.clientWidth;
    before = { overflow: html.style.overflow, paddingRight: body.style.paddingRight };
    html.style.overflow = "hidden";
    const own = Number.parseFloat(getComputedStyle(body).paddingRight) || 0;
    if (scrollbar > 0) body.style.paddingRight = `${own + scrollbar}px`;
}

function unlock(): void {
    holders -= 1;
    if (holders > 0) return;
    document.documentElement.style.overflow = before.overflow;
    document.body.style.paddingRight = before.paddingRight;
}

/** Keeps the page behind an open dialog or sidebar from scrolling (AD-34). Not for floating menus. */
export function useScrollLock(active: boolean): void {
    useEffect(() => {
        if (!active) return;
        lock();
        return unlock;
    }, [active]);
}
