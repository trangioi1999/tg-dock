import { useEffect } from "preact/hooks";
import { api, asUiError, isTauri } from "./api";
import { Palette, focusItem } from "./components/Palette";
import { resolveNavigate } from "./lib/nav";
import { ErrorBox } from "./components/common";
import { Rail, Toasts } from "./components/layout";
import { on } from "./events";
import { Placeholder } from "./screens/Placeholder";
import { installShortcuts } from "./shortcuts";
import { applySourceChange, board, ensure, loadBoard, loadSettings, navigate, paletteOpen, resolvedTheme, reviewRuns, screen, settings, sourcesOf, toast, type Screen } from "./store";
import { signal } from "@preact/signals";

const startError = signal<string | null>(null);

/** Nothing configured yet: show the first-run flow. */
function needsOnboarding(): boolean {
  const s = settings.value;
  return !!s && !s.config.jira.baseUrl && !s.hasToken.jira && !s.hasToken.gitlab;
}

const SCREEN_VIEWS: Partial<Record<Screen, () => preact.JSX.Element>> = {};

/** Screens register themselves here (keeps app.tsx free of screen imports in tests). */
export function registerScreen(id: Screen, view: () => preact.JSX.Element): void {
  SCREEN_VIEWS[id] = view;
}

async function start() {
  try {
    await Promise.all([loadSettings(), loadBoard()]);
    if (needsOnboarding()) navigate("onboarding");
  } catch (e) {
    startError.value = asUiError(e).message;
  }
}

export function App() {
  useEffect(() => {
    const off = installShortcuts();
    let unlisten: (() => void) | undefined;
    void on("board://state", applySourceChange).then((u) => (unlisten = u));
    void on("app://navigate", (p) => {
      const target = resolveNavigate(p);
      if (!target) return;
      navigate(target.screen);
      if (target.focus) focusItem(target.focus.kind, target.focus.id);
    }).then((u) => {
      const prev = unlisten;
      unlisten = () => (prev?.(), u());
    });
    void on("runs://update", (runs) => (reviewRuns.value = runs)).then((u) => {
      const prev = unlisten;
      unlisten = () => (prev?.(), u());
    });
    void api
      .reviewRuns()
      .then((runs) => (reviewRuns.value = runs))
      .catch(() => undefined);
    void start();
    document.documentElement.classList.toggle("platform-macos", /Mac/.test(navigator.platform) && isTauri());
    return () => (off(), unlisten?.());
  }, []);

  // Theme on <html>.
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme.value;
  }, [resolvedTheme.value]);

  // Load what the current screen needs (cache permitting).
  const current = screen.value;
  useEffect(() => {
    if (!board.value) return;
    ensure(sourcesOf(current)).catch((e) => toast(asUiError(e).message, "error"));
  }, [current, !!board.value]);

  if (startError.value) {
    return (
      <div class="app">
        <ErrorBox error={{ kind: "config", message: `Không khởi động được: ${startError.value}` }} onRetry={() => ((startError.value = null), void start())} />
      </div>
    );
  }

  const View = SCREEN_VIEWS[current];
  if (current === "onboarding" && View) return <View />;
  return (
    <div class="app">
      <Rail />
      <main class="main">{View ? <View /> : <Placeholder screen={current} />}</main>
      {paletteOpen.value && <Palette />}
      <Toasts />
    </div>
  );
}
