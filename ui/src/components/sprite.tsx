// The colour icon set (gradient app glyphs), from the design prototype. Rendered once by the app.
// Use with <Glyph name="jira" />.

const DEFS = `<defs>
    <linearGradient id="gJira" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6cb6ff"/><stop offset="1" stop-color="#1f6bff"/></linearGradient>
    <linearGradient id="gLab" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffa24c"/><stop offset="1" stop-color="#e2431b"/></linearGradient>
    <linearGradient id="gRocket" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5fe3a1"/><stop offset="1" stop-color="#0e9f6e"/></linearGradient>
    <linearGradient id="gBot" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a48cff"/><stop offset="1" stop-color="#6941f5"/></linearGradient>
    <symbol id="i-jira" viewBox="0 0 24 24"><path d="M12 2.5l9.5 9.5-9.5 9.5L2.5 12z" fill="url(#gJira)"/><path d="M12 8.5l3.5 3.5-3.5 3.5L8.5 12z" fill="#fff" opacity=".9"/></symbol>
    <symbol id="i-lab" viewBox="0 0 24 24"><path d="M12 21.5L2.8 14.6 4.9 4.2l3 7.6h8.2l3-7.6 2.1 10.4z" fill="url(#gLab)"/><path d="M12 21.5l-4.1-9.7h8.2z" fill="#ffd2a8" opacity=".55"/></symbol>
    <symbol id="i-branch" viewBox="0 0 24 24"><g fill="none" stroke="#344054" stroke-width="2" stroke-linecap="round"><circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="12" r="2.2"/><path d="M6 7.2v9.6M15.8 12H11a5 5 0 0 1-5-5"/></g></symbol>
    <symbol id="i-rocket" viewBox="0 0 24 24"><path d="M14.5 3.5c3.6-.7 6 0 6 0s.7 2.4 0 6c-.6 3.1-3 6.2-6.3 8.2l-3.9-3.9-3.9-3.9c2-3.3 5-5.7 8.1-6.4z" fill="url(#gRocket)"/><circle cx="15.2" cy="8.8" r="1.8" fill="#fff"/><path d="M6.4 13.9L3.5 15l2.3-4.6 3 .3zM10.1 17.6L9 20.5l4.6-2.3-.3-3z" fill="#0e9f6e"/><path d="M5.6 16.4c-1.3 1.3-1.6 4-1.6 4s2.7-.3 4-1.6" fill="none" stroke="#f79009" stroke-width="1.6" stroke-linecap="round"/></symbol>
    <symbol id="i-bot" viewBox="0 0 24 24"><rect x="3.5" y="7" width="17" height="13" rx="4" fill="url(#gBot)"/><circle cx="9" cy="13.5" r="1.6" fill="#fff"/><circle cx="15" cy="13.5" r="1.6" fill="#fff"/><path d="M12 7V3.5" stroke="#6941f5" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="3" r="1.5" fill="#6941f5"/></symbol>
    <symbol id="i-cr" viewBox="0 0 24 24"><path d="M12 2.8l8.6 4.6L12 12 3.4 7.4z" fill="#f472b6"/><path d="M3.4 11.6L12 16.2l8.6-4.6" fill="none" stroke="#db2777" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.4 15.8L12 20.4l8.6-4.6" fill="none" stroke="#9d174d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".75"/></symbol>
    <symbol id="i-chart" viewBox="0 0 24 24"><rect x="3" y="12" width="4" height="9" rx="1.5" fill="#7cc4ff"/><rect x="10" y="6" width="4" height="15" rx="1.5" fill="#1f6bff"/><rect x="17" y="9" width="4" height="12" rx="1.5" fill="#5b8cff"/></symbol>
  <symbol id="i-chev" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></symbol><linearGradient id="gHome" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd166"/><stop offset="1" stop-color="#f59e0b"/></linearGradient><linearGradient id="gGear" gradientUnits="userSpaceOnUse" x1="2" y1="2" x2="22" y2="22"><stop offset="0" stop-color="#5eead4"/><stop offset="1" stop-color="#0d9488"/></linearGradient><symbol id="i-home" viewBox="0 0 24 24"><path d="M2.8 11.4L12 3.4l9.2 8V20a1.6 1.6 0 0 1-1.6 1.6H4.4A1.6 1.6 0 0 1 2.8 20z" fill="url(#gHome)"/><rect x="9.6" y="13.6" width="4.8" height="8" rx="1.2" fill="#fff"/></symbol><symbol id="i-gear" viewBox="0 0 24 24"><g fill="url(#gGear)"><rect x="10.3" y="1.6" width="3.4" height="5" rx="1.2" transform="rotate(0 12 12)"/><rect x="10.3" y="1.6" width="3.4" height="5" rx="1.2" transform="rotate(45 12 12)"/><rect x="10.3" y="1.6" width="3.4" height="5" rx="1.2" transform="rotate(90 12 12)"/><rect x="10.3" y="1.6" width="3.4" height="5" rx="1.2" transform="rotate(135 12 12)"/><rect x="10.3" y="1.6" width="3.4" height="5" rx="1.2" transform="rotate(180 12 12)"/><rect x="10.3" y="1.6" width="3.4" height="5" rx="1.2" transform="rotate(225 12 12)"/><rect x="10.3" y="1.6" width="3.4" height="5" rx="1.2" transform="rotate(270 12 12)"/><rect x="10.3" y="1.6" width="3.4" height="5" rx="1.2" transform="rotate(315 12 12)"/><circle cx="12" cy="12" r="7.4"/></g><circle cx="12" cy="12" r="3" fill="#fff"/></symbol><linearGradient id="gRel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fb923c"/><stop offset="1" stop-color="#ea580c"/></linearGradient><symbol id="i-release" viewBox="0 0 24 24"><path d="M5 21.5V3" stroke="#9a3412" stroke-width="2" stroke-linecap="round"/><path d="M5.6 3.4h12.6l-2.6 4.6 2.6 4.6H5.6z" fill="url(#gRel)"/><circle cx="11" cy="8" r="1.6" fill="#fff"/></symbol></defs>`;

export function Sprite() {
  return <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: DEFS }} />;
}

export type GlyphName = "jira" | "lab" | "branch" | "rocket" | "bot" | "chart" | "chev" | "home" | "gear" | "cr" | "release";

export function Glyph({ name, size = 20, class: cls }: { name: GlyphName; size?: number; class?: string }) {
  return (
    <svg width={size} height={size} class={cls} aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  );
}
