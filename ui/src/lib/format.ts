// Vietnamese display formatting shared by the webview (and unit-tested).

const numberFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

export function formatNumber(n: number): string {
  return numberFormat.format(n);
}

export function formatHours(n: number): string {
  return `${formatNumber(n)}h`;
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

/** "5 phút trước", "hôm qua", "3 ngày trước"… */
export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return "vừa xong";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "hôm qua";
  if (days < 30) return `${days} ngày trước`;
  return dateTime(iso).slice(0, 10);
}

/** "YYYY-MM-DD" → "dd/MM". */
export function shortDate(dateKey: string): string {
  const [, m, d] = dateKey.split("-");
  return m && d ? `${d}/${m}` : dateKey;
}

const WEEKDAY_SHORT = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const WEEKDAY_LONG = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"];

/** 1 = Monday … 7 = Sunday. */
export function weekdayShort(weekday: number): string {
  return WEEKDAY_SHORT[weekday - 1] ?? "";
}

export function weekdayLong(weekday: number): string {
  return WEEKDAY_LONG[weekday - 1] ?? "";
}

const fteFormat = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** FTE with two decimals ("0,78"); "—" when unknown. */
export function formatFte(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : fteFormat.format(v);
}
