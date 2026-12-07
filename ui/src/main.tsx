import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "./styles/tokens.css";
import "./styles/app.css";
import { render } from "preact";
import { isTauri, setHandler } from "./api";
import { App } from "./app";
import { Gallery } from "./screens/Gallery";
import "./screens";

async function boot() {
  if (!isTauri()) {
    // Mock mode: loaded only outside Tauri, so the fixtures stay out of the app's startup path.
    const { createMock } = await import("./api.mock");
    const mode = new URLSearchParams(location.search).get("mock");
    setHandler(createMock({ empty: mode === "empty", delayMs: mode === "slow" ? 2000 : 250 }));
  }
  const gallery = new URLSearchParams(location.search).has("gallery");
  if (gallery) document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") ?? "light";
  render(gallery ? <Gallery /> : <App />, document.getElementById("app")!);
}

void boot();
