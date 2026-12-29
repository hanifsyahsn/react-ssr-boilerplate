---
paths:
  - "src/**/*.css"
  - "src/pages/**"
  - "src/components/**"
  - "e2e/form-look.spec.ts"
---
# How fields and buttons look

Tailwind's reset takes away the look a browser gives a field or a button. Until 1.0.49 nothing gave it back: a field was an invisible box, "Log in" looked like a line of text, and axe reports neither. Now `src/styles/global.css` gives **every bare `<input>`, `<select>`, `<textarea>` and `<button>`** a plain look, so a new page is usable without a line of CSS. An app replaces the look there, in one place.

- **`type="submit"` is the main button** (filled), every other button has only an edge. One main button per form.
- **It stands in `@layer base`**, so a page's own CSS and any Tailwind utility win. Never move it out: it would beat `p-2` on every button. A button that isn't a box (a link-like one, an icon, a row in a menu) takes the look off in its own class: `border: 0; background: transparent; padding: 0`.
- **The first `input` rule uses `:where(:not(...))`.** Without `:where` it is stronger than the rules for an error, for "off" and for the submit input, and those silently stop working.
- **Limits, kept by the tests:** the edge has at least 3:1 against what is around it (WCAG 1.4.11; `--control-border`, not `--gray-300`), text 4.5:1, 44 px high for a finger, 16 px text (an iPhone zooms in on a field with smaller text).
- **Focus:** a dark ring with a white one next to it, so it shows on a light and on a dark page. Not the green: 2.4:1 on white. Safari draws only the dark ring around a tick box: on a dark page give it a light `outline-color`.
- **On a dark page the filled button's box hardly shows** (its text does): no page has one there yet; an app that does gives it a lighter fill on that page.
- **State:** `aria-invalid="true"` gives a red edge, and the message under the field says what is wrong (never colour alone). `disabled` and `aria-disabled="true"` look off.
- A `<span>` in a button takes the button's colour; elsewhere `global.css` gives a `<span>` its own dark one, so on a dark background use another element or set the colour.
- The page for a server error (`src/server/errorPage.ts`) has its own inline style with the same limits.
- Tick boxes and radio buttons stay the browser's own, a little larger.

**Porting to an app that already styles its buttons:** a button with only some of these properties set (a padding, no border) gets the rest from here. Look at every page once, icon buttons first.

**Tests:** `e2e/form-look.spec.ts` measures all of this on every form page and on kinds of controls no page has yet; `e2e/layers.spec.ts` the menu and the dialog; `postcssPipeline.test.ts` that no stylesheet gives a bare field or button a box outside a layer.
