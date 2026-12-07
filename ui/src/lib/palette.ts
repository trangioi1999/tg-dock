// ⌘K palette: items from the board plus screens and commands, filtered by a query.

export type PaletteGroup = "Screens" | "Commands" | "Tasks" | "Merge requests" | "Deploy";

export interface PaletteItem {
  id: string;
  group: PaletteGroup;
  title: string;
  /** Short code shown in mono: "PAY-415", "!482". */
  code?: string;
  hint?: string;
  /** Extra words that match (not shown). */
  keywords?: string;
}

const GROUP_ORDER: PaletteGroup[] = ["Tasks", "Merge requests", "Deploy", "Commands", "Screens"];

/** Lowercase, without Vietnamese accents (đ → d), so "cong viec" finds "Công việc". */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

function score(item: PaletteItem, words: string[]): number {
  const code = fold(item.code ?? "");
  const title = fold(item.title);
  const hay = `${code} ${title} ${fold(item.hint ?? "")} ${fold(item.keywords ?? "")}`;
  let total = 0;
  for (const w of words) {
    if (!hay.includes(w)) return -1;
    if (code === w || code === `!${w}`) total += 100;
    else if (code.startsWith(w) || code.startsWith(`!${w}`)) total += 50;
    else if (title.startsWith(w)) total += 20;
    else if (title.includes(` ${w}`)) total += 10;
    else total += 1;
  }
  return total;
}

/**
 * Items matching every word of the query (accent-insensitive), best first, at most `limit` per
 * group. An empty query lists screens and commands only.
 */
export function filterPalette(items: PaletteItem[], query: string, limit = 8): PaletteItem[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const scored = items
    .map((item, index) => ({ item, index, s: words.length ? score(item, words) : item.group === "Screens" || item.group === "Commands" ? 0 : -1 }))
    .filter((x) => x.s >= 0);
  const out: PaletteItem[] = [];
  for (const group of GROUP_ORDER) {
    const inGroup = scored.filter((x) => x.item.group === group).sort((a, b) => b.s - a.s || a.index - b.index);
    out.push(...inGroup.slice(0, limit).map((x) => x.item));
  }
  return out;
}
