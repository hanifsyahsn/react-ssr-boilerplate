---
paths:
  - "src/components/layers/**"
  - "src/components/loading/**"
  - "src/hooks/**"
  - "src/pages/App.tsx"
  - "e2e/layers*"
  - "e2e/layers/**"
---
# Dialogs and menus (AD-34)

Shared pieces in `src/components/layers/`, plain style; an app restyles `styles.css`. Nothing in the boilerplate uses them yet, so they are not in its bundle.

- `<Dialog open onClose title footer returnFocusRef>`: over the page with a backdrop.
- `<ConfirmDialog confirmLabel onConfirm onCancel busy error>`: before something that can't be undone. The focus starts on Cancel. `busy` keeps it open and both buttons idle (`aria-disabled`, since `disabled` would drop the focus out of the dialog); a failure goes into `error`. The button names the action ("Delete memo"), never "OK".
- `<Menu label align>`: a button with a floating list of `<Link>`s and `<button>`s. Not `role="menu"`, which promises arrow keys.
- `LayerBackdrop`, `useDismissLayer`, `useScrollLock`, `useInertBehind` (`src/hooks/`): for another layer, such as a mobile sidebar. **Never write a second Esc, outside-tap or scroll-lock handler.**

**The rule:** Esc closes only the top layer and gives the focus back to what opened it. Going to another page closes every layer. A tap outside only closes, it never runs what is underneath. Dialogs and sidebars catch it with a backdrop and lock the page's scrolling (shared count: the last one closed unlocks). A floating menu has **no** backdrop and no lock, so a swipe still scrolls; its taps are stopped on `document` in the capture phase. An iPhone sends no click for a tap on plain text or an empty spot, so a touch that ends outside without one closes the menu too (after 0.5 s).

**Out of reach** (since 1.0.58): everything behind a dialog and behind the loading overlay (`src/components/loading/`) is `inert`: no focus, no click, not read by a screen reader. A floating menu doesn't do this. A sidebar or another layer calls `useInertBehind(ref)` with its outermost element, backdrop included.
- Only the top layer can be used: the last one opened, or the loading overlay whenever it is there. What the page adds behind it later is out of reach too. What a field of the layer adds straight to `<body>` (a list, a calendar) is not.
- **Code that moves the focus by itself calls `focusInReach(element)`, never `element.focus()`** (same file): behind a layer `focus()` does nothing, without an error. `focusInReach` keeps the wish until the layer is gone. jsdom doesn't know `inert`, so only a browser test sees the difference (`e2e/loading.spec.ts`).
- After the overlay the focus is back where it was, unless something asked for it meanwhile (a new page, a dialog, the code field of the login).
- With "reduce motion" on, the overlay shows the word "Loading…" instead of the turning circles.

**Good to know:**
- Pass `returnFocusRef` (the opening button) to a dialog: Safari doesn't focus a button on click, so what had the focus is unknown there. A dialog opened from a menu item needs none: the menu gives the focus to its own button first.
- A form popup in a dialog that closes on Esc itself calls `preventDefault()`, so the dialog stays.
- A dialog that can open over another one comes after it in the JSX, or it is drawn under it.
- Render a dialog outside elements with `transform` / `filter`; they would become its frame.
- Any other z-index stays below 40 (menu) and 50 (dialog); the push card has 30.

**Tests:** `src/components/layers/layers.test.tsx` (every rule), `src/components/loading/Loading.test.tsx`, `e2e/loading.spec.ts`, `e2e/layers.spec.ts` in Chromium and WebKit at phone width, on a page of its own (`e2e/layers/page.tsx`) that the test builds, since the app has no dialog yet. An app that uses them tests its own dialog in its own flow.
