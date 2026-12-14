import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "./styles/proto.css";
import "./styles/app.css";
import { render } from "preact";
import { isTauri, setHandler } from "./api";
import { isMacPlatform } from "./lib/keys";
import { App } from "./app";
import { Gallery } from "./screens/Gallery";
import "./screens";

async function boot() {
  if (!isTauri()) {
    // Mock mode: loaded only outside Tauri, so the fixtures stay out of the app's startup path.
    const { createMock } = await import("./api.mock");
    const query = new URLSearchParams(location.search);
    const mode = query.get("mock");
    const only = query.get("setup");
    setHandler(createMock({ empty: mode === "empty", big: mode === "big", delayMs: mode === "slow" ? 2000 : 250, setup: only === "jira" || only === "gitlab" ? only : undefined, update: query.has("update") }));
  }
  // Windows draws text lighter: styles add weight and contrast under html.win (?win=1 to preview).
  if (/Windows/i.test(navigator.userAgent) || new URLSearchParams(location.search).has("win")) document.documentElement.classList.add("win");
  // macOS draws the window buttons over the sidebar (titleBarStyle "Overlay"): leave them room.
  if (isTauri() && isMacPlatform(navigator.platform || navigator.userAgent)) document.documentElement.classList.add("mac-overlay");
  // The Windows notification window loads the same bundle with ?notify and draws only the cards.
  if (new URLSearchParams(location.search).has("notify")) {
    document.documentElement.classList.add("notify-window");
    const { DesktopNotices } = await import("./screens/DesktopNotices");
    render(<DesktopNotices />, document.getElementById("app")!);
    return;
  }
  const gallery = new URLSearchParams(location.search).has("gallery");
  if (gallery) document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") ?? "light";
  render(gallery ? <Gallery /> : <App />, document.getElementById("app")!);
}

void boot();
