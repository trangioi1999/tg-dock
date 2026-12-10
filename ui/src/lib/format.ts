// Display formatting shared by the webview (and unit-tested).

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function formatNumber(n: number): string {
  return numberFormat.format(n);
}

export function formatHours(n: number): string {
  // Sums of float hours can land on -0 or -0.0001, which would read "-0h".
  return `${formatNumber(Math.abs(n) < 0.005 ? 0 : n)}h`;
}

/** "HH:mm" in local time. */
export function clockTime(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** "dd/MM/yyyy HH:mm" in local time. */
export function dateTime(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "5 min ago", "yesterday", "3 days ago"… */
export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  return dateTime(iso).slice(0, 10);
}

/** "YYYY-MM-DD" → "dd/MM". */
export function shortDate(dateKey: string): string {
  const [, m, d] = dateKey.split("-");
  return m && d ? `${d}/${m}` : dateKey;
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** 1 = Monday … 7 = Sunday. */
export function weekdayShort(weekday: number): string {
  return WEEKDAY_SHORT[weekday - 1] ?? "";
}

export function weekdayLong(weekday: number): string {
  return WEEKDAY_LONG[weekday - 1] ?? "";
}

const fteFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** FTE with two decimals ("0.78"); "—" when unknown. */
export function formatFte(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : fteFormat.format(v);
}
