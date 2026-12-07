// Renders the Markdown tree of src/shared/markdown.ts as elements (no innerHTML).
// A GitLab ```suggestion block is shown as "Đề xuất sửa" with added lines, like on GitLab.

import { useMemo } from "preact/hooks";
import { parseMarkdown, type Block, type Inline } from "../lib/markdown";
import { openExternal } from "./common";

export function Markdown({ text, class: cls }: { text: string; class?: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div class={`md ${cls ?? ""}`}>{blocks.map((b, i) => <BlockView key={i} block={b} />)}</div>;
}

function BlockView({ block }: { block: Block }) {
  switch (block.t) {
    case "p":
      return (
        <p>
          <Inlines items={block.children} />
        </p>
      );
    case "heading":
      return (
        <p class={`md-h md-h${Math.min(block.level, 3)}`}>
          <Inlines items={block.children} />
        </p>
      );
    case "code":
      return block.lang.startsWith("suggestion") ? (
        <div class="md-suggestion">
          <div class="md-suggestion-head">Đề xuất sửa</div>
          <pre>
            {block.text.split("\n").map((line, i) => (
              <span key={i} class="md-sug-line">
                <span class="sign" aria-hidden="true">
                  +
                </span>
                {line || " "}
              </span>
            ))}
          </pre>
        </div>
      ) : (
        <pre class="md-code" data-lang={block.lang || undefined}>
          <code>{block.text}</code>
        </pre>
      );
    case "list": {
      const items = block.items.map((item, i) => (
        <li key={i}>
          <Inlines items={item} />
        </li>
      ));
      return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }
    case "quote":
      return (
        <blockquote>
          <Inlines items={block.children} />
        </blockquote>
      );
    case "rule":
      return <hr />;
  }
}

function Inlines({ items }: { items: Inline[] }) {
  return (
    <>
      {items.map((item, i) => {
        switch (item.t) {
          case "text":
            return <span key={i}>{item.text}</span>;
          case "code":
            return <code key={i}>{item.text}</code>;
          case "strong":
            return (
              <strong key={i}>
                <Inlines items={item.children} />
              </strong>
            );
          case "em":
            return (
              <em key={i}>
                <Inlines items={item.children} />
              </em>
            );
          case "link":
            return (
              <button key={i} class="link-btn" title={item.href} onClick={() => openExternal(item.href)}>
                {item.text}
              </button>
            );
        }
      })}
    </>
  );
}
