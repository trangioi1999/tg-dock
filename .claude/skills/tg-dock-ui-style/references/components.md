# Component recipes

Class names come from `assets/tg-dock-ui.css`. Markup is plain HTML; in JSX use `className`, and in Preact
`class` works. `assets/demo.html` shows all of these rendered together.

## Contents
- [Shell](#shell)
- [Page header and filters](#page-header-and-filters)
- [Cards](#cards)
- [Buttons](#buttons)
- [Pills, tags, stages](#pills-tags-stages)
- [Lists: row, item, table, key-value](#lists)
- [Tiles, stats, quick actions, meter](#tiles-stats-quick-actions-meter)
- [Forms](#forms)
- [Feedback: callout, note, toast, states](#feedback)
- [Overlays: popover, menu, dialog, floating bar](#overlays)
- [Choosing between similar components](#choosing)

## Shell

```html
<div class="window" id="win">           <!-- add .side-mini to collapse the sidebar -->
  <aside class="side">
    <div class="brand"><img src="logo.svg" alt=""><div class="brand-t"><b>App</b><small>Workspace</small></div></div>
    <button class="nav on"><span class="ico">{icon}</span><span class="lb">Home</span></button>
    <button class="nav"><span class="ico">{icon}</span><span class="lb">Tasks</span><span class="n">12</span></button>
    <button class="nav"><span class="ico">{icon}</span><span class="lb">Reviews</span><span class="n hot">3</span></button>
    <div class="grow"></div>
    <button class="me"><img class="avatar" src="…" alt=""><span class="me-t"><b>Full Name</b><small>@username</small></span></button>
    <div class="conn"><span class="dot"></span><span class="conn-t">Connected</span></div>  <!-- .conn.bad when offline -->
  </aside>
  <button class="side-fold" aria-label="Collapse sidebar">{chevron}</button>  <!-- must follow .side directly -->
  <main class="main">
    <header class="top">
      <div class="top-l"><span class="dot"></span>Synced 2 min ago</div>     <!-- .dot.load while syncing, .dot.err on failure -->
      <label class="search">{search icon}<input placeholder="Search…"><kbd>⌘K</kbd></label>
      <div class="top-r"><button class="iconbtn" aria-label="Notifications">{bell}<span class="badge"></span></button></div>
    </header>
    <div class="scroll"> … page … </div>
  </main>
</div>
```

Notes:
- Wrap every text label in the sidebar in `.lb`, `.brand-t`, `.me-t` or `.conn-t`. Those are what fade out when the sidebar collapses.
- Persist the collapsed state.
- `.nav .n` is a count. `.n.hot` means the user has to act.
- The avatar falls back to initials on the blue gradient when there is no image.

## Page header and filters

```html
<div class="page-h">
  <div><h1>Merge requests</h1><p>Review, approve and merge across your repos.</p></div>
  <div class="right"><button class="btn ghost sm">Refresh</button><button class="btn sm">New MR</button></div>
</div>
<div class="tabs"><button class="tab on">To review <span class="c">3</span></button><button class="tab">Mine <span class="c">5</span></button></div>
<div class="seg"><button class="on">Open</button><button>Merged</button><button>Closed</button></div>
<button class="chip-btn on">Frontend <span class="c">8</span></button>
```

## Cards

```html
<section class="card">
  <div class="card-h"><h2>Commits</h2><span class="pill grey">5</span><button class="more">View all {arrow}</button></div>
  …
</section>
```

- Hero banner: `<section class="card hero"><div><h1>Good morning, gioitv</h1><p>…</p><button class="btn">…</button></div></section>`.
- `.enter` on cards gives the staggered entrance.

## Buttons

| Class | Use |
| --- | --- |
| `.btn` | The one primary action of a view (44 px pill, blue glow). |
| `.btn.sm` | Primary action in headers, dialogs and bars (36 px, no glow). |
| `.btn.ghost` | Secondary actions: Cancel, Refresh, Open in browser. |
| `.btn.green` | Positive, final actions: Merge, Approve, Deploy to prod. |
| `.btn.violet` | AI and automation: Ask AI, Auto-fix. |
| `.btn.danger` | Destructive but recoverable (soft red). |
| `.btn.red` | Confirming an irreversible delete inside a confirm step. |
| `.link-btn` | Tertiary text action inside a row or card. Use `.link-btn.accent` for an AI action. |
| `.iconbtn` (40px) / `.ibtn` (32px) | Icon-only buttons. They always need `aria-label`. `.ibtn.del` turns red on hover. |

- Give at most one `.btn` (non-ghost) per area.
- While an action runs, disable the button and swap its icon for a spinner (`<svg class="spin">`). Keep the label so the width does not change.

## Pills, tags, stages

```html
<span class="pill green">Approved</span>  <!-- blue · green · red · amber · violet · orange · grey -->
<span class="tagc">v1.4.2</span> <span class="tagc new">v1.4.3</span>        <!-- mono tags / versions -->
<span class="stg ok">build</span><span class="stg run">test</span><span class="stg fail">lint</span><span class="stg wait">deploy</span>
<div class="chips"><span class="chip-x">frontend<button aria-label="Remove">×</button></span><span class="chip-x bad">missing-group<button aria-label="Remove">×</button></span><input placeholder="Add…"></div>
```

`.chip-x.bad` marks a value that failed validation, such as a group that returned 404. Mark it, but keep it so the user can fix it.

## Lists

```html
<!-- compact rows inside a card -->
<button class="row"><span class="logo" style="background:var(--blue-soft);color:var(--blue-2)">{icon}</span>
  <span class="txt"><b>Title that may be long</b><small>meta · meta · 2 h ago</small></span>
  <span class="pill amber">Due today</span><span class="go">{arrow}</span></button>

<!-- selectable items in a list + detail split -->
<div class="split">
  <div class="card" style="padding:8px">
    <button class="item sel"><span class="av" style="background:#7a5af8">LN</span>
      <span class="txt"><b>Fix login redirect loop</b><small>web-app · !482 · 2 h ago</small>
      <span class="tags"><span class="pill green">Approved</span></span></span></button>
  </div>
  <div> <div class="card">detail…</div> <div class="card">…</div> </div>
</div>

<table class="t"><thead><tr><th>Component</th><th class="r">Hours</th></tr></thead>
  <tbody><tr><td>web</td><td class="r">4.5</td></tr></tbody></table>

<dl class="kv"><dt>Author</dt><dd>Linh</dd><dt>Branch</dt><dd class="mono">feature/x</dd></dl>
```

Text in rows truncates with an ellipsis on one line. Put the full value in `title` when it matters.

## Tiles, stats, quick actions, meter

```html
<div class="tiles four">
  <div class="tile"><span>Changes</span><strong>+128 −40</strong><small>9 files · 5 commits</small></div>
</div>
<div class="stats"><button class="stat"><span class="si" style="background:var(--blue-soft);color:var(--blue)">{icon}</span>
  <strong>12 <small>open</small></strong><span>Assigned to me</span></button></div>
<div class="actions"><button class="act">{icon 22px}New branch</button></div>
<div class="meter"><i style="width:69%"></i></div>
```

A tile can be a link, for example a commit count that scrolls to the commit list. Make it a `<button>` or `<a>` so it is reachable by keyboard.

## Forms

```html
<div class="two">
  <div class="field"><label for="url">GitLab URL</label><input id="url" class="input"><small>Your self-hosted instance.</small></div>
  <div class="field"><label for="tok">Token</label><input id="tok" class="input bad"><small style="color:var(--on-red-soft)">Paste a token with api scope.</small></div>
</div>
<select class="select">…</select>
<textarea class="input mono">assignee = currentUser()</textarea>
<label class="sw"><span class="t"><b>Desktop notifications</b><small>When someone asks you to review.</small></span><input type="checkbox" checked></label>
<label class="check"><input type="checkbox"> Delete source branch</label>
```

- Validate on blur or submit, not on every keystroke.
- Show the error under the field. Keep what the user typed.
- Checkboxes that mirror a remote setting start from that setting. Never hard-code them to ticked.

## Feedback

```html
<div class="callout">{icon}<span class="grow">The pipeline failed on a flaky test. You can still merge.</span><button class="link-btn accent">Re-run</button></div>
<div class="note ok">Moved to Done.</div>   <!-- .note (info) · .ok · .warn · .err -->

<div class="toasts"><div class="toast">{check}Merged <code>!482</code></div></div>   <!-- .toast.error for failures -->

<div class="skel-list"><div class="skel-row"><span class="skel" style="width:32px;height:32px;border-radius:50%"></span><span class="skel" style="flex:1;height:14px"></span></div></div>
<div class="empty-box"><b>Nothing to review</b><span>New review requests show up here.</span></div>
<div class="state-box err"><h3>Could not reach GitLab</h3><p>Check the URL and your token, then try again.</p>
  <div class="acts"><button class="btn sm">Try again</button><button class="btn ghost sm">Open settings</button></div></div>
```

## Overlays

```html
<div class="pop menu" style="top:56px;right:24px">
  <button class="um">{icon}Profile</button><div class="um-sep"></div><button class="um">{icon}Sign out</button>
</div>

<div class="dlg-bg">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-t">
    <div class="dlg-h"><h2 id="dlg-t">Log work</h2><button class="ibtn" aria-label="Close">{x}</button></div>
    <div class="dlg-b"> fields… </div>
    <div class="dlg-f"><span class="time grow">Ends at 15:00</span><button class="btn ghost sm">Cancel</button><button class="btn sm">Log 2h</button></div>
  </div>
</div>

<div class="bar-float"><b>2 selected</b><span class="muted grow">Deploy to uat</span><button class="btn ghost sm">Clear</button><button class="btn sm">Deploy</button></div>
```

Dialogs:
- Close on Esc and on a backdrop click, unless there are unsaved edits.
- Put focus on the first field when the dialog opens.
- Put the primary action last, at the right of the footer.
- Use the footer's left side for a live summary of what the action will do.

## Choosing

- **Tabs, segmented or chips.**
  - `.tabs`: different views of the same page, with counts.
  - `.seg`: one exclusive filter value, 2–4 short options.
  - `.chip-btn`: facets that can be combined or toggled, with counts.
- **Row or item.**
  - `.row`: a short list inside a card that navigates somewhere.
  - `.item`: the selectable list that drives a detail pane.
- **Callout, note, toast or state box.**
  - Callout: an explanation or tip that stays next to the content.
  - Note: inline status for one action.
  - Toast: confirmation of something that just happened, auto-dismissed after 2–6 s.
  - State box: the whole area can't show content (setup needed, error).
