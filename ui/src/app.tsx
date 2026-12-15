import { h } from "preact";
import { useEffect } from "preact/hooks";
import { api, asUiError, isTauri } from "./api";
import { Palette, focusItem } from "./components/Palette";
import { NotificationsPop, notifOpen } from "./components/Notifications";
import { watchIdle } from "./lib/idle";
import { UPDATER_ON, UpdateBanner, watchUpdates } from "./components/Update";
import { resolveNavigate } from "./lib/nav";
import { ErrorBox } from "./components/common";
import { ConfirmDialog, Dock, Side, Toasts, Top, toggleTheme } from "./components/layout";
import { showDock, sideCollapsed } from "./prefs";
import { Sprite } from "./components/sprite";
import { effectiveScale, roomy } from "./scale";
import { on } from "./events";
import { Placeholder } from "./screens/Placeholder";
import { installShortcuts } from "./shortcuts";
import { installSmoothWheel } from "./lib/smoothScroll";
import { applySourceChange, board, ensure, loadBoard, loadSettings, navigate, paletteOpen, refresh, resolvedTheme, reviewRuns, screen, settings, setup, sourcesOf, toast, type Screen } from "./store";
import { screenAllowed } from "./lib/access";
import { signal } from "@preact/signals";
import { useState } from "preact/hooks";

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
    // "#onboarding" opens the first-run flow on demand (handy in the browser preview).
    if (needsOnboarding() || location.hash === "#onboarding") navigate("onboarding");
  } catch (e) {
    startError.value = asUiError(e).message;
  }
}

export function App() {
  useEffect(() => {
    const off = installShortcuts();
    const offWheel = installSmoothWheel();
    let unlisten: (() => void) | undefined;
    void on("board://state", applySourceChange).then((u) => (unlisten = u));
    void on("app://navigate", (p) => {
      const target = resolveNavigate(p, setup.value);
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
    void on("app://open-notifications", () => (notifOpen.value = true)).then((u) => {
      const prev = unlisten;
      unlisten = () => (prev?.(), u());
    });
    // Auto update is off for now (UPDATER_ON): no status to follow.
    if (UPDATER_ON)
      void watchUpdates().then((u) => {
        const prev = unlisten;
        unlisten = () => (prev?.(), u());
      });
    void api
      .reviewRuns()
      .then((runs) => (reviewRuns.value = runs))
      .catch(() => undefined);
    void start();
    const offIdle = watchIdle();
    document.documentElement.classList.toggle("platform-macos", /Mac/.test(navigator.platform) && isTauri());
    return () => (off(), offWheel(), offIdle(), unlisten?.());
  }, []);

  // Theme on <html>.
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme.value;
  }, [resolvedTheme.value]);

  // Load what the current screen needs (cache permitting).
  const current = screen.value;
  // A screen hidden by the setup (a token was removed while on it): go Home.
  useEffect(() => {
    if (settings.value && !screenAllowed(current, setup.value)) navigate("home");
  }, [current, setup.value.jira, setup.value.gitlab, !!settings.value]);
  useEffect(() => {
    if (!board.value) return;
    ensure(sourcesOf(current)).catch((e) => toast(asUiError(e).message, "error"));
  }, [current, !!board.value]);

  const [menu, setMenu] = useState(false);
  if (startError.value) {
    return (
      <div class="window">
        <ErrorBox error={{ kind: "config", message: `TG Dock could not start: ${startError.value}` }} onRetry={() => ((startError.value = null), void start())} />
      </div>
    );
  }

  const View = SCREEN_VIEWS[current];
  const Onboarding = SCREEN_VIEWS.onboarding;
  const behind = current === "onboarding" ? SCREEN_VIEWS.home : View;
  return (
    <div class={`window ${sideCollapsed.value ? "side-mini" : ""} ${showDock.value ? "" : "no-dock"} ${roomy.value ? "fit" : ""}`} style={{ "--ui-scale": String(effectiveScale.value) }}>
      <Sprite />
      <Side onMenu={() => setMenu(!menu)} />
      <section class="main">
        <Top />
        {UPDATER_ON && <UpdateBanner />}
        {behind ? h(behind, {}) : <Placeholder screen={current} />}
        {showDock.value && <Dock />}
      </section>
      {menu && <UserMenu onClose={() => setMenu(false)} />}
      {notifOpen.value && <NotificationsPop />}
      {signOutAsk.value && <SignOutConfirm />}
      {current === "onboarding" && Onboarding && h(Onboarding, {})}
      {paletteOpen.value && <Palette />}
      <Toasts />
    </div>
  );
}

function UserMenu({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onDown = (e: MouseEvent) => !(e.target as HTMLElement).closest(".umenu, .me") && onClose();
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => (window.removeEventListener("keydown", onKey), window.removeEventListener("mousedown", onDown));
  }, []);
  const go = (f: () => void) => () => (onClose(), f());
  return (
    <div class="pop umenu" role="menu">
      <button class="um" role="menuitem" onClick={go(() => navigate("settings"))}>
        Settings
      </button>
      <button class="um" role="menuitem" onClick={go(() => navigate("onboarding"))}>
        Run first-run guide
      </button>
      <button class="um" role="menuitem" onClick={go(toggleTheme)}>
        Switch light or dark
      </button>
      {signedIn().length > 0 && (
        <>
          <div class="um-sep" role="separator" />
          <button class="um" role="menuitem" style={{ color: "#b42318" }} onClick={go(() => (signOutAsk.value = true))}>
            Sign out of {signedIn().join(" and ")}
          </button>
        </>
      )}
    </div>
  );
}

const signOutAsk = signal(false);

/** The tools with a token saved: what "Sign out" removes. */
function signedIn(): string[] {
  const has = settings.value?.hasToken;
  return [has?.jira && "Jira", has?.gitlab && "GitLab", has?.github && "GitHub"].filter((x): x is string => !!x);
}

/** Removes every saved token from the keychain; the config (URLs, repos, components) stays. */
function SignOutConfirm() {
  const close = () => (signOutAsk.value = false);
  const names = signedIn().join(" and ") || "your tools";
  const signOut = async () => {
    close();
    try {
      const has = settings.value?.hasToken;
      if (has?.jira) await api.tokenClear("jira");
      if (has?.gitlab) await api.tokenClear("gitlab");
      if (has?.github) await api.tokenClear("github");
      await loadSettings();
      await refresh(["jira", "gitlab", "mr", "linearb", "sprint", "deploy", "cr"]);
      toast(`Signed out of ${names}`, "ok");
    } catch (e) {
      toast(asUiError(e).message, "error");
    }
  };
  return (
    <ConfirmDialog
      title={`Sign out of ${names}?`}
      body="Every token is removed from the keychain. Your URLs, repos and deploy components stay; paste the tokens again in Settings to reconnect."
      action="Sign out"
      danger
      onConfirm={() => void signOut()}
      onClose={close}
    />
  );
}
