// A small Markdown parser for review comments and agent plans (GitLab-flavored subset). It returns a
// plain tree that the webview renders as elements: never HTML strings, so comment text cannot inject
// markup. Hidden HTML comments (e.g. "<!-- GS:ReviewPR-… -->" left by review bots) are dropped.

export type Inline =
  | { t: "text"; text: string }
  | { t: "code"; text: string }
  | { t: "strong"; children: Inline[] }
  | { t: "em"; children: Inline[] }
  | { t: "link"; text: string; href: string };

export type Block =
  | { t: "p"; children: Inline[] }
  | { t: "heading"; level: number; children: Inline[] }
  | { t: "code"; lang: string; text: string }
  | { t: "list"; ordered: boolean; items: Inline[][] }
  | { t: "quote"; children: Inline[] }
  | { t: "rule" };

const FENCE = /^\s*(`{3,}|~{3,})\s*([\w:+-]*)\s*$/;

export function parseMarkdown(source: string): Block[] {
  const text = source.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const lines = text.split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ t: "p", children: parseInline(paragraph.join("\n")) });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(FENCE);
    if (fence) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      blocks.push({ t: "code", lang: fence[2].toLowerCase(), text: dedent(body).join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      blocks.push({ t: "heading", level: heading[1].length, children: parseInline(heading[2].replace(/\s#+\s*$/, "")) });
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({ t: "rule" });
      continue;
    }
    const item = line.match(/^\s{0,3}([-*+]|\d+[.)])\s+(.*)$/);
    if (item) {
      flush();
      const ordered = /\d/.test(item[1]);
      const items: string[] = [item[2]];
      while (i + 1 < lines.length) {
        const next = lines[i + 1].match(/^\s{0,3}([-*+]|\d+[.)])\s+(.*)$/);
        if (next && /\d/.test(next[1]) === ordered) items.push(next[2]);
        else if (lines[i + 1].trim() && /^\s{2,}/.test(lines[i + 1]) && !FENCE.test(lines[i + 1])) items[items.length - 1] += `\n${lines[i + 1].trim()}`;
        else break;
        i++;
      }
      blocks.push({ t: "list", ordered, items: items.map(parseInline) });
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      flush();
      const quoted = [line.replace(/^\s{0,3}>\s?/, "")];
      while (i + 1 < lines.length && /^\s{0,3}>/.test(lines[i + 1])) quoted.push(lines[++i].replace(/^\s{0,3}>\s?/, ""));
      blocks.push({ t: "quote", children: parseInline(quoted.join("\n")) });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}

/** Remove the indentation shared by every non-empty line (suggestions are often indented). */
function dedent(lines: string[]): string[] {
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)![0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(Math.min(cut, l.match(/^[ \t]*/)![0].length)));
}

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|\*([^*\s][^*]*?)\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    const m = rest.match(INLINE);
    if (!m || m.index === undefined) {
      out.push({ t: "text", text: rest });
      break;
    }
    if (m.index > 0) out.push({ t: "text", text: rest.slice(0, m.index) });
    if (m[1]) out.push({ t: "code", text: m[2].trim() });
    else if (m[3] !== undefined || m[4] !== undefined) out.push({ t: "strong", children: parseInline(m[3] ?? m[4]) });
    else if (m[5] !== undefined) out.push({ t: "em", children: parseInline(m[5]) });
    else out.push({ t: "link", text: m[6], href: m[7] });
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}
