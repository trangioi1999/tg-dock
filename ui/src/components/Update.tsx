// New versions: the banner over every screen and the "Updates" block in Settings › System.

import { signal } from "@preact/signals";
import { useState } from "preact/hooks";
import { api, asUiError } from "../api";
import type { UpdateStatus } from "../bindings/UpdateStatus";
import { on } from "../events";
import { relativeTime } from "../lib/format";
import { bannerShown, busyRuns, cleanNotes, dismissVersion, dismissedVersion, progressPercent, updateLine } from "../lib/update";
import { reviewRuns, toast } from "../store";
import { ConfirmDialog } from "./layout";
import { Markdown } from "./Markdown";

/** Auto update is switched off for now (matches `UPDATER_ON` in src-tauri/src/updater.rs). */
export const UPDATER_ON = false;

export const updateStatus = signal<UpdateStatus | null>(null);
const dismissed = signal<string | null>(dismissedVersion());
const askRestart = signal(false);

/** Load the status and follow `update://state`; returns the unsubscribe function. */
export async function watchUpdates(): Promise<() => void> {
  const off = await on("update://state", (s) => (updateStatus.value = s));
  try {
    updateStatus.value = await api.updateStatus();
  } catch {
    // An old backend without the updater: nothing to show.
  }
  return off;
}

export async function checkForUpdates(): Promise<void> {
  try {
    updateStatus.value = await api.updateCheck();
  } catch (e) {
    toast(asUiError(e).message, "error", 8000);
  }
}

async function install(): Promise<void> {
  try {
    // Returns only when it failed: on success the app restarts.
    await api.updateInstall();
  } catch (e) {
    toast(asUiError(e).message, "error", 8000);
  }
}

/** "Update and restart", asking first when an AI run would be stopped. */
export function startUpdate(): void {
  if (busyRuns(reviewRuns.value).length) askRestart.value = true;
  else void install();
}

function RestartConfirm() {
  const n = busyRuns(reviewRuns.value).length;
  return (
    <ConfirmDialog
      title="Restart while AI is working?"
      body={`${n === 1 ? "An AI fix is" : `${n} AI fixes are`} still running. Restarting stops ${n === 1 ? "it" : "them"}; you can run ${n === 1 ? "it" : "them"} again afterwards.`}
      action="Update and restart"
      onConfirm={() => ((askRestart.value = false), void install())}
      onClose={() => (askRestart.value = false)}
    />
  );
}

const DownloadIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" />
  </svg>
);

/** Shown on top of every screen while a new version waits, downloads or failed to install. */
export function UpdateBanner() {
  const s = updateStatus.value;
  const [notesOpen, setNotesOpen] = useState(false);
  if (!s || !bannerShown(s, dismissed.value)) return askRestart.value ? <RestartConfirm /> : null;
  const busy = s.phase === "downloading" || s.phase === "installing";
  const pct = progressPercent(s);
  const notes = cleanNotes(s.available?.notes, s.available?.version);
  return (
    <>
      <div class={`upd ${s.phase === "error" ? "err" : ""}`} role="status" aria-live="polite">
        <span class="upd-i">
          <DownloadIcon />
        </span>
        <div class="upd-t">
          <b>{s.phase === "error" ? "The update did not finish" : `TG Dock ${s.available?.version} is ready`}</b>
          <small>{s.phase === "available" ? `You have ${s.current}. Updating takes a few seconds and keeps your settings.` : updateLine(s)}</small>
          {busy && (
            <span class="upd-bar" aria-hidden="true">
              <i class={pct === null || s.phase === "installing" ? "indet" : ""} style={pct !== null && s.phase !== "installing" ? { width: `${pct}%` } : undefined} />
            </span>
          )}
        </div>
        {notes && !busy && (
          <button class="btn ghost sm" aria-expanded={notesOpen} onClick={() => setNotesOpen(!notesOpen)}>
            {notesOpen ? "Hide changes" : "What's new"}
          </button>
        )}
        {!busy && s.phase !== "error" && (
          <button class="btn ghost sm" onClick={() => s.available && (dismissVersion(s.available.version), (dismissed.value = s.available.version))}>
            Later
          </button>
        )}
        {!busy && (
          <button class="btn sm" onClick={startUpdate}>
            {s.phase === "error" ? "Try again" : "Update and restart"}
          </button>
        )}
      </div>
      {notesOpen && notes && !busy && (
        <div class="upd-notes">
          <Markdown text={notes} />
        </div>
      )}
      {askRestart.value && <RestartConfirm />}
    </>
  );
}

/** Settings › System: version, last check, "Check now" and the update button. */
export function UpdateStatusLine() {
  const s = updateStatus.value;
  if (!s) return null;
  if (!s.enabled) return <small class="muted">This build does not update itself (no update key). Releases from GitHub do.</small>;
  const busy = s.phase === "checking" || s.phase === "downloading" || s.phase === "installing";
  return (
    <div class="upd-line">
      <small class={s.phase === "error" ? "upd-err" : "muted"}>
        {updateLine(s)}
        {s.checkedAt && s.phase !== "checking" ? ` Checked ${relativeTime(s.checkedAt)}.` : ""}
      </small>
      <span class="acts">
        {s.available && (s.phase === "available" || s.phase === "error") && (
          <button class="btn sm" onClick={startUpdate}>
            Update to {s.available.version}
          </button>
        )}
        <button class="btn ghost sm" disabled={busy} onClick={() => void checkForUpdates()}>
          {s.phase === "checking" ? "Checking…" : "Check now"}
        </button>
      </span>
    </div>
  );
}
