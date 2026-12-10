---
name: tg-dock-ui-style
description: The TG Dock UI/UX design system, a calm, glassy desktop-app look with a blue accent, Inter + JetBrains Mono, soft status tints, pill buttons, a collapsible sidebar rail, list + detail screens, light and dark themes, and quiet 160 ms motion. Ships drop-in tokens.css + tg-dock-ui.css, a live demo page, markup recipes and UX writing rules. Use this skill whenever the user wants to apply, reuse, port or match the "TG Dock style" (or "the style of my other project / tg-dock") in another project, build a new screen, dashboard, settings page, dialog or internal tool that should look like TG Dock, set up design tokens or a theme from it, or restyle an existing UI to this look, even if they only say "use our usual UI style", "make it look like the dock app" or "same UI/UX as before".
---

# TG Dock UI style

A design system lifted from the TG Dock desktop app (Tauri + Preact). It aims for a calm, native-feeling
developer tool: frosted glass cards on a cool blue-grey gradient, one strong blue accent, colour used only
to carry status, generous radii, and motion that confirms what happened without getting in the way.

Everything is plain CSS with custom properties, so it ports to React, Vue, Svelte, Preact, plain HTML or a
Tailwind project (map the tokens into the theme) without a build step of its own.

## What's in the box

| File | Use it for |
| --- | --- |
| `assets/tokens.css` | All design tokens (colour, surface, shadow, radius, motion, type) for light and `html[data-theme="dark"]`. Copy first. |
| `assets/tg-dock-ui.css` | Portable components: shell (window/sidebar/top bar), card, page header, buttons, chips, tabs, segmented, pills, rows/items/tables, tiles/stats, forms, switch, callout, popover/menu, dialog, floating bar, toasts, skeleton/empty/error states, motion. Reads only the tokens. |
| `assets/demo.html` | A live page using every component, in both themes (toggle with the moon button; the chevron on the sidebar edge collapses it). Open it to see the target look, and copy markup from it. |
| `assets/tg-dock-mark.svg` | The TG Dock mark, only if the target project is TG Dock-branded. Otherwise use the target's own logo. |
| `references/components.md` | Markup recipes for each component, with the class names and when to use which. Read when building screens. |
| `references/ux-rules.md` | Interaction and writing rules: states, feedback, layout stability, copy voice, accessibility. Read before shipping a screen. |

## How to apply it to a project

1. **Look at the target first.** Find its framework, where global CSS loads, whether it has a theme system
   (Tailwind config, CSS-in-JS theme, SCSS variables) and existing class names that could clash
   (`.btn`, `.card`, `.tab`, `.row` are common). Decide between:
   - *Drop-in*: copy `tokens.css` + `tg-dock-ui.css` into the global styles (e.g. `src/styles/`) and import
     them once, tokens first. Best for new projects or ones without a design system.
   - *Tokens only*: copy `tokens.css` and map the variables into the existing system (Tailwind
     `theme.extend.colors.blue = 'var(--blue)'`, MUI/Chakra theme, SCSS vars), then restyle components to
     match the recipes. Best when the project already has a component library.
   - If class names clash, prefix the kit (e.g. `tg-btn`) with a find/replace over `tg-dock-ui.css` rather
     than fighting specificity.
2. **Fonts.** Bundle them so the app works offline and under a strict CSP:
   `npm i @fontsource/inter @fontsource/jetbrains-mono`, then import weights 400/500/600/700 of Inter and
   400/500 of JetBrains Mono in the entry file. Use the Google Fonts link only for throwaway pages.
3. **Theme switch.** Dark mode is `data-theme="dark"` on `<html>`. Default to the OS preference
   (`matchMedia('(prefers-color-scheme: dark)')`), let the user override it, and persist the choice. On
   Windows add `class="win"` to `<html>`; Inter renders thinner there and the tokens compensate.
4. **Build screens from the recipes**, keeping the layout grammar below. Copy markup from `demo.html` or
   `references/components.md` instead of inventing new patterns.
5. **Icons.** Inline SVG strokes on a 16 px grid, `stroke-width="1.5"`, round caps and joins,
   `stroke="currentColor"`, `fill="none"`, `aria-hidden="true"` (Lucide at stroke 1.5 is a close
   match if the project wants a library). Icons inherit text colour, so state colour comes from the parent.
6. **Check it.** Open the result in both themes and at a narrow width; compare with `demo.html`. Run through
   the checklist at the end of this file.

## Visual language at a glance

- **Canvas**: a vertical gradient `--bg-1 → --bg-2` with a soft white glow top-right. The app shell
  (`.window`) is a blurred translucent sheet: 248 px sidebar | content. The sidebar collapses to a 74 px icon rail.
- **Surfaces**: `.card` is glass (`--glass`, 1 px white border, radius 20, `--shadow-card`, padding 20).
  Inside a card, nested surfaces (`.tile`, `.stat`, `.act`) use `--surface-sub` with a hairline `--line`
  border and radius 16. Popovers and dialogs are solid `--surface`.
- **Colour has a job.** Blue = primary action, selection, links. Green = success, connected, merged.
  Red = failure, destructive. Amber = pending, due soon. Violet = AI and automation. Orange = repos and
  non-error warnings. Grey = neutral counts. Each status uses its `-soft` tint as the background and the
  matching `--on-*-soft` colour as text: never put saturated colour behind body text.
- **Type**: Inter 14px/1.45 body. Page title 26/700 at -0.4 px tracking. Detail title 24/700.
  Card title 16/600. Labels 13/500 `--ink-2`. Captions 12 `--muted`. Numbers in tiles 22–24/700 with
  `font-variant-numeric: tabular-nums`. Code, ids, branches, SHAs, tags and paths use JetBrains Mono 12px.
- **Shape**: everything clickable is rounded. Buttons, chips and pills are full pills. Inputs, nav rows,
  list rows and toasts use 12. Tiles use 16. Cards and dialogs use 20.
- **Depth**: two shadows only. `--shadow-card` is at rest. `--shadow-lift` is used on hover for things
  that move. Primary buttons carry a blue glow `0 6px 16px rgba(31,107,255,.28)`.

## Layout grammar

- **Shell**: `.window` > `aside.side` + `button.side-fold` + `main.main` > `header.top` + `.scroll`.
  - `.top` is a 3-column grid: status on the left, search centred (420 px, with a `⌘K` kbd hint), icon buttons on the right.
  - `.scroll` holds the page, capped at 1560 px.
- **Page**: `.page-h` (h1, one-line description, primary actions on the right). Below it sits a filter row
  (`.tabs` for views, `.seg` for state, `.chip-btn` for facets with counts), then the content.
- **List + detail** (the workhorse): `.split` = 400 px list card of `.item`s | detail column of stacked
  `.card`s.
  - The selected item gets `.sel`.
  - The detail starts with a mono breadcrumb (`.code`), a `.detail-title`, status pills, then `.tiles` for the key numbers, then sections as cards with `.card-h`.
- **Dashboards**: cards in CSS grids with 20 px gaps; stats in 2-column `.stats`; quick actions in a 3-column `.actions` grid.
- **Forms**: `.field` (label, control, helper `small`) in `.two` columns; toggles as `.sw` rows; actions
  at the bottom left, primary first.
- **Bulk actions**: when rows are selected, a sticky `.bar-float` appears at the bottom with the count and actions.
- **Spacing rhythm**: 4 / 8 / 12 / 16 / 20 / 24. Gaps are 20 between cards, 12 inside, 8 between inline controls.

## Motion

- Hover, press and colour changes take `.16s var(--ease)`, where `--ease` is `cubic-bezier(.2,.8,.2,1)`.
  Things that lift take `.18s`, and layout and width changes take `.28s`.
- Hover feedback:
  - buttons rise 1 px;
  - tiles, stats and quick actions rise 2–3 px and gain `--shadow-lift`;
  - icon arrows nudge 2–3 px toward where they lead.
- Press feedback is `scale(.96–.99)`.
- Content enters with `rise`: 8 px up and fade over .5 s, staggered .04–.06 s per sibling (`.enter`).
  Popovers and dialogs use the same keyframe in .2 s.
- Hidden affordances (row "go" arrow, sidebar fold handle) fade in on hover of their parent, so the
  resting UI stays quiet.
- Collapse by animating width only: labels fade and clip while icons keep their centre line, so nothing jumps.
- Respect `prefers-reduced-motion`. The kit already turns animations off there; keep that rule if you rewrite it.

## Ship checklist

- [ ] Tokens only: no raw hex in components except where the kit already has them (button hovers, dark tints).
- [ ] Both themes are readable. Soft-tint text uses `--on-*-soft`, and no white-on-white surfaces appear in dark mode.
- [ ] Every async view has loading (skeleton), empty and error states (see `references/ux-rules.md`).
- [ ] Every action gives feedback: a toast, an inline status or a state change. Nothing fails silently.
- [ ] Focus is visible (2 px blue outline). Icon-only buttons have `aria-label`. Rows are `<button>`s or links.
- [ ] Nothing shifts on hover or load: reserve space, use fixed heights for controls, and keep tabular numbers.
- [ ] Copy follows the voice rules: short, sentence case, says what happened and what to do next.
