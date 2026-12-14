// New versions of TG Dock: what the banner and Settings › System say, from `UpdateStatus`.

import type { UpdateStatus } from "../bindings/UpdateStatus";
import type { ReviewRun } from "../bindings/ReviewRun";

const DISMISSED = "tg-dock.updateDismissed";

/** The version the user put off with "Later" (the banner comes back for a newer one). */
export function dismissedVersion(): string | null {
  return typeof localStorage === "undefined" ? null : localStorage.getItem(DISMISSED);
}

export function dismissVersion(version: string): void {
  localStorage.setItem(DISMISSED, version);
}

/** The banner shows for an update the user has not put off, and always while it installs. */
export function bannerShown(s: UpdateStatus | null, dismissed: string | null): boolean {
  if (!s?.enabled || !s.available) return false;
  if (s.phase === "downloading" || s.phase === "installing") return true;
  // A failed install keeps the banner so the error and "Try again" stay in view.
  if (s.phase === "error") return true;
  // A background check of a known update ("checking") keeps the banner instead of blinking.
  return (s.phase === "available" || s.phase === "checking") && s.available.version !== dismissed;
}

/** 0–100 while downloading, null when the size is unknown. */
export function progressPercent(s: UpdateStatus): number | null {
  if (!s.total) return null;
  return Math.max(0, Math.min(100, Math.round((s.downloaded / s.total) * 100)));
}

export function formatMb(bytes: number): string {
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

/** One line for the banner and the Settings card. */
export function updateLine(s: UpdateStatus): string {
  const v = s.available?.version;
  switch (s.phase) {
    case "checking":
      return "Checking for updates…";
    case "upToDate":
      return `TG Dock ${s.current} is the latest version.`;
    case "available":
      return `TG Dock ${v} is available. You have ${s.current}.`;
    case "downloading": {
      const pct = progressPercent(s);
      return pct === null ? `Downloading ${v}… ${formatMb(s.downloaded)}` : `Downloading ${v}… ${pct}%`;
    }
    case "installing":
      return `Installing ${v}. TG Dock restarts in a moment.`;
    case "error":
      return s.error ?? "Could not check for updates.";
    default:
      return s.enabled ? "Not checked yet." : "This build does not update itself.";
  }
}

/** AI runs that a restart would stop (they are saved, but the agent process ends). */
export function busyRuns(runs: ReviewRun[]): ReviewRun[] {
  return runs.filter((r) => r.status === "preparing" || r.status === "coding" || r.status === "pushing");
}

/** Release notes without the heading that repeats the version ("## 1.3.0"). */
export function cleanNotes(notes: string | undefined, version: string | undefined): string {
  if (!notes) return "";
  return notes
    .split("\n")
    .filter((line) => !(version && /^#{1,6}\s/.test(line.trim()) && line.includes(version)))
    .join("\n")
    .trim();
}
