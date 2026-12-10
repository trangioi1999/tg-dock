// Logging time from TG Dock: reading what the user types and the time Jira wants.

/**
 * "2h", "1h 30m", "1h30", "90m", "1.5", "1,5h", "45 phút" → seconds. A bare number is hours.
 * `null` when it cannot be read or is not positive.
 */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase().replace(",", ".");
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return toSeconds(Number(t) * 3600);
  const m = t.match(/^(?:(\d+(?:\.\d+)?)\s*(?:h|giờ|g)\s*)?(?:(\d+)\s*(?:m|min|phút|p)?)?$/);
  if (!m || (!m[1] && !m[2])) return null;
  // "1h30" means 30 minutes; a lone "90" was handled above as hours, so "90m" needs its unit.
  if (!m[1] && !/(m|min|phút|p)$/.test(t)) return null;
  return toSeconds(Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60);
}

function toSeconds(s: number): number | null {
  const r = Math.round(s / 60) * 60;
  return r > 0 ? r : null;
}

/** 5400 → "1h 30m", 3600 → "1h", 1800 → "30m". */
export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return [h ? `${h}h` : "", m ? `${m}m` : ""].filter(Boolean).join(" ") || "0m";
}

/** Jira's worklog start for a local date and time: "2026-12-08T09:00:00.000+0700". */
export function jiraStarted(date: string, time = "09:00", offsetMinutes = -new Date(`${date}T${time}:00`).getTimezoneOffset()): string {
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date}T${time}:00.000${sign}${p(Math.floor(abs / 60))}${p(abs % 60)}`;
}

/** Hours left to fill a day, in seconds rounded to 15 minutes; `null` when the day is full. */
export function restOfDay(loggedHours: number, hoursPerDay: number): number | null {
  const left = Math.round(((hoursPerDay - loggedHours) * 3600) / 900) * 900;
  return left >= 900 ? left : null;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutesOf(time: string): number | null {
  const m = time.match(HHMM);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function hhmm(minutes: number): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(minutes / 60))}:${p(minutes % 60)}`;
}

/** "08:00" + 4h → "12:00"; `null` past midnight or for a bad time. */
export function endTime(start: string, seconds: number): string | null {
  const s = minutesOf(start);
  if (s === null) return null;
  const e = s + Math.round(seconds / 60);
  return e < 24 * 60 ? hhmm(e) : null;
}

/** Seconds from "08:00" to "12:00"; `null` unless the end is after the start. */
export function between(start: string, end: string): number | null {
  const s = minutesOf(start);
  const e = minutesOf(end);
  return s !== null && e !== null && e > s ? (e - s) * 60 : null;
}

/**
 * Where the next worklog of a day starts: when the latest one that day ended (local time, nearest
 * quarter hour), else
 * `fallback`. Worklogs are `{ startedAt (ISO), hours }`.
 */
export function nextStart(entries: { startedAt: string; hours: number }[], fallback = "08:00"): string {
  let latest = -1;
  for (const e of entries) {
    const d = new Date(e.startedAt);
    if (Number.isNaN(d.getTime())) continue;
    latest = Math.max(latest, d.getHours() * 60 + d.getMinutes() + Math.round(e.hours * 60));
  }
  // To the nearest quarter hour: 11:32 → 11:30.
  const q = Math.round(latest / 15) * 15;
  return latest > 0 && q < 24 * 60 ? hhmm(q) : fallback;
}

/** Jira refused a status change because its screen wants the time spent (a worklog). */
export function asksForTimeSpent(message: string): boolean {
  return /time\s*spent|worklog|log\s*work|timetracking|thời gian (đã )?làm/i.test(message);
}

/** Jira can't take a worklog inside this transition (no Log Work field on its screen). */
export function worklogNotOnScreen(message: string): boolean {
  return /cannot be set|not on the appropriate screen|unknown field/i.test(message);
}
