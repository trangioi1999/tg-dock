// Draws the icons of the desktop notifications (src-tauri/icons/notify/<kind>.png): one tinted
// badge per notice kind, cropped to a circle by Windows. The names match `NoticeKind::slug`.
// Needs Playwright with Chromium:  node design/tools/notify-icons.mjs
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// A global Playwright (NODE_PATH) works too: `require` honours NODE_PATH, `import` does not.
const { chromium } = await import("playwright").catch(() => createRequire(import.meta.url)("playwright"));

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "..", "src-tauri", "icons", "notify");
const SIZE = 128;

// Glyphs on a 24×24 grid, drawn white over the badge.
const stroke = (d) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
const GLYPH = {
  // Merge request: two branches joining.
  mr: `<circle cx="6" cy="5.5" r="2.4" fill="none" stroke="#fff" stroke-width="2"/><circle cx="6" cy="18.5" r="2.4" fill="none" stroke="#fff" stroke-width="2"/><circle cx="18" cy="18.5" r="2.4" fill="none" stroke="#fff" stroke-width="2"/>${stroke("M6 8v8M18 16V10a3 3 0 0 0-3-3h-4M13 4.5 10.5 7l2.5 2.5")}`,
  assign: `<circle cx="10" cy="8" r="3.6" fill="none" stroke="#fff" stroke-width="2"/>${stroke("M3.5 20c.6-3.6 3.3-6 6.5-6 1.4 0 2.7.4 3.8 1.2M18.5 13v7M15 16.5h7")}`,
  check: stroke("M5 12.5l4.5 4.5L19 7.5"),
  comment: stroke("M5 4.5h14a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-7l-4.5 3.5v-3.5H5a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2zM7.5 9h9M7.5 12.5h6"),
  bot: `<rect x="4" y="8" width="16" height="12" rx="4" fill="none" stroke="#fff" stroke-width="2"/><circle cx="9.3" cy="14" r="1.5" fill="#fff"/><circle cx="14.7" cy="14" r="1.5" fill="#fff"/>${stroke("M12 8V4.5")}<circle cx="12" cy="3.6" r="1.4" fill="#fff"/>`,
  sparkle: `<path d="M10 3.5l1.6 4.4a3 3 0 0 0 1.8 1.8L17.8 11.3l-4.4 1.6a3 3 0 0 0-1.8 1.8L10 19.1l-1.6-4.4a3 3 0 0 0-1.8-1.8L2.2 11.3l4.4-1.6a3 3 0 0 0 1.8-1.8z" fill="#fff"/><path d="M18.5 14.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" fill="#fff"/><path d="M18 3l.6 1.4 1.4.6-1.4.6L18 7l-.6-1.4L16 5l1.4-.6z" fill="#fff"/>`,
  alert: stroke("M12 7.5v6M12 17h.01M10.3 3.9L2.6 17.5a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"),
  cross: stroke("M7 7l10 10M17 7L7 17"),
  rocket: stroke("M4.5 16.5c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2.2 2.2 0 0 0-2.9-.1zM12 15l-3-3a22 22 0 0 1 2-4A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22.4 22.4 0 0 1-4 2zM9 12H4s.6-3 2-4c1.6-1.1 5 0 5 0M12 15v5s3-.6 4-2c1.1-1.6 0-5 0-5"),
  play: `<path d="M8.5 5.5v13l10-6.5z" fill="#fff"/>`,
  download: stroke("M12 4v11M7 10.5l5 5 5-5M5 19.5h14"),
};

// Kind → [glyph, top-left color, bottom-right color]. Hues follow ui/src/styles/tokens.css.
const KINDS = {
  review: ["mr", "#2f8cf0", "#0058b0"],
  assigned: ["assign", "#8a6be0", "#5b3ba8"],
  approved: ["check", "#34b37a", "#1f7a4d"],
  comment: ["comment", "#f0a23b", "#b76e00"],
  linearb: ["bot", "#8c6cff", "#5b34e0"],
  "agent-done": ["sparkle", "#34b37a", "#1f7a4d"],
  "agent-failed": ["alert", "#e0574b", "#b42318"],
  "pipeline-failed": ["cross", "#e0574b", "#b42318"],
  "pipeline-success": ["rocket", "#34b37a", "#1f7a4d"],
  "pipeline-manual": ["play", "#f0a23b", "#b76e00"],
  update: ["download", "#2f8cf0", "#0058b0"],
};

function badge(glyph, from, to) {
  // The glyph sits in the middle 50%; Windows shows the icon at ~48 px inside a circle.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 128 128">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>
  <radialGradient id="shine" cx="0.3" cy="0.2" r="0.8"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
  <rect width="128" height="128" fill="url(#g)"/><rect width="128" height="128" fill="url(#shine)"/>
  <g transform="translate(32 32) scale(2.6667)">${GLYPH[glyph]}</g></svg>`;
}

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE }, deviceScaleFactor: 1 });
for (const [kind, [glyph, from, to]] of Object.entries(KINDS)) {
  await page.setContent(`<html><body style="margin:0">${badge(glyph, from, to)}</body></html>`);
  await page.locator("svg").screenshot({ path: join(out, `${kind}.png`), omitBackground: true });
  console.log(`${kind}.png`);
}
await browser.close();
