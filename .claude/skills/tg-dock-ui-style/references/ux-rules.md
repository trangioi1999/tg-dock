# UX rules

The behaviour that makes the TG Dock style feel like TG Dock. Visual polish alone does not get you there.
Each rule has a reason, so you can judge the edge cases.

## 1. Every view has four states

Every view that loads data has four states: **loading, empty, error and content**.
- **Loading**: skeleton rows (`.skel`) shaped like the real content, so the layout doesn't jump when data
  arrives. Keep showing stale data while a refresh runs, with a small `.dot.load` or spinner. Don't blank the screen.
- **Empty**: `.empty-box` with a bold one-line reason and a hint about what will appear or how to make it
  appear. "Nothing to review" with "New review requests show up here." is better than "No data".
- **Error**: `.state-box.err` that says what failed and in whose terms ("Could not reach GitLab"), why if
  known, and one or two ways out ("Try again", "Open settings").
  - Degrade per source: if one of five groups fails, show the other four and mark the bad one (a red chip, or a note saying "Skipped: …"). Don't fail the whole page.
  - Treat expected not-found answers (404 for an optional resource) as empty, not as an error.

## 2. Every action answers

- Show a toast for things that finished ("Merged !482", "Copied"), `.toast.error` for failures, and an
  inline `.note` when the result belongs to one item.
- Long actions disable their button, show a spinner in it and keep its width. If the action is cancelable,
  say so.
- Confirm only what is irreversible or reaches other people (delete, deploy to production, force push).
  Make routine actions instant, with undo where possible. Confirmations name the target: "Delete
  component web-admin?", not "Are you sure?".
- When a remote system rejects an action and asks for more input (for example, a required field), open
  the dialog for that input, prefilled. Don't just show the error.

## 3. Respect the source of truth

- Controls that mirror a remote setting (squash on merge, delete source branch, assignee) start from that
  remote value. The user may change it for this action, but never pre-tick on their behalf.
- Defaults should be useful on day one: the "mine" tab first, sensible filters, today's date and the next
  free time slot.
- Import and export must never carry secrets. Leave tokens empty and ask for them after import.

## 4. Nothing jumps

- Reserve space for things that appear later: counts, badges, spinners and error lines.
- Use fixed control heights: 32 for chips, 34 for tabs, 36 for small buttons, 40 for inputs, nav rows and icon buttons, 44 for primary buttons.
- Use `font-variant-numeric: tabular-nums` for counts, times and money.
- Reveal hover affordances with opacity and transform, never with display or width.
- Collapse by animating one dimension, with labels fading in place.
- Keep scroll position and selection when data refreshes.

## 5. Quiet by default, clear on intent

- The resting screen shows content. Secondary controls (row arrows, fold handle, copy buttons) appear on
  hover or focus, and must stay reachable by keyboard and when focused.
- Use colour only for status, plus the single blue accent for "act here". If everything is coloured, nothing is.
- Show at most one primary button per area. Make everything else ghost, link or icon buttons.

## 6. Writing voice

- **Short, plain English, sentence case.** "Log work", "Move to Done", "Export for teammates". Not "LOG
  WORK" or "Log Work".
- **Name things the way the user does**: MR, branch, sprint, the repo name, the person's display name.
  Greet with the account name the user is known by.
- **Say what happened, then what to do.** "The pipeline failed on a flaky test. You can still merge."
- **Buttons are verbs with an object** where it helps: "Log 2h", "Deploy to uat", "Try again". Avoid
  "OK", "Submit" and "Yes".
- **Errors**:
  - Lead with the subject ("Could not reach GitLab").
  - Don't blame the user, show stack traces or leak raw API text in the headline; put details behind a "Details" toggle.
  - When the server gives a useful message ("Time Spent is required"), turn it into a next step.
- **Times** are relative while recent ("2 h ago", "yesterday") and absolute after that. Put the exact
  time in a tooltip.
- **Numbers**: "5 commits", "1 commit". Pluralise properly and never show "-0h".

## 7. Accessibility baseline

- Use real `<button>` and `<a>` elements for anything clickable (rows included). The kit removes the UA
  button look for you.
- Keep the visible focus ring: 2 px `--blue` outline, offset 2.
- Icon-only buttons have `aria-label`. Decorative icons have `aria-hidden="true"`.
- Dialogs use `role="dialog"`, `aria-modal`, a labelled title, a focus trap, Esc to close, and return focus on close.
- Contrast: body text uses `--ink` or `--ink-2`, and captions `--muted`, only at 12 px or larger. On tints use
  `--on-*-soft`.
- Keyboard: `⌘K`/`Ctrl+K` opens search or the command palette, Esc closes overlays, arrow keys move in lists
  where it makes sense.
- Honour `prefers-reduced-motion` and `prefers-color-scheme`.

## 8. Desktop-app manners

These apply when the target is an Electron, Tauri or other desktop app.
- The window content scales as a whole (a UI-scale setting) instead of reflowing into a phone layout.
- The page header sticks while long lists scroll. In list + detail, the list keeps its own scroll.
- Background sync shows only a tiny status in the top bar ("Synced 2 min ago"). Notifications are for
  things that need the user: assigned, review requested, approved, commented, pipeline failed on my MR.
