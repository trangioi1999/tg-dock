//! Convert Atlassian Document Format (Jira Cloud API v3 rich text) to simple Markdown.
//! Unknown nodes fall back to their children's text, so nothing is silently lost.
//! Translated from `task-pilot/src/sources/jira/adf.ts`.

use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

static MANY_NEWLINES: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\n{3,}").expect("valid regex"));
static NEWLINES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n+").expect("valid regex"));

const BLOCK_TYPES: &[&str] = &[
    "paragraph",
    "heading",
    "bulletList",
    "orderedList",
    "taskList",
    "decisionList",
    "codeBlock",
    "blockquote",
    "panel",
    "rule",
    "expand",
    "nestedExpand",
    "table",
    "mediaSingle",
    "mediaGroup",
    "blockCard",
    "embedCard",
];

/// Accepts ADF, a plain string (Jira Server returns wiki text) or nothing (`Null`).
pub fn adf_to_text(input: &Value) -> String {
    match input {
        Value::String(s) => s.trim().to_string(),
        v if is_node(v) => {
            let out = block(v, "");
            MANY_NEWLINES.replace_all(&out, "\n\n").trim().to_string()
        }
        _ => String::new(),
    }
}

fn is_node(v: &Value) -> bool {
    v.get("type").is_some_and(Value::is_string)
}

fn node_type(node: &Value) -> &str {
    node.get("type").and_then(Value::as_str).unwrap_or("")
}

fn is_block_type(ty: &str) -> bool {
    BLOCK_TYPES.contains(&ty)
}

/// JavaScript's `String(number)` for the values ADF uses (integers print without ".0").
fn js_number(n: f64) -> String {
    if n.is_finite() && n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{n:.0}")
    } else if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity" } else { "-Infinity" }.into()
    } else {
        n.to_string()
    }
}

/// JavaScript's `Number(string)`: trimmed, empty → 0, unparsable → NaN.
fn to_number(s: Option<&str>) -> f64 {
    let Some(s) = s else {
        return f64::NAN;
    };
    let s = s.trim();
    if s.is_empty() {
        return 0.0;
    }
    match s {
        "Infinity" | "+Infinity" => f64::INFINITY,
        "-Infinity" => f64::NEG_INFINITY,
        _ if s
            .chars()
            .any(|c| c.is_ascii_alphabetic() && c != 'e' && c != 'E') =>
        {
            f64::NAN
        }
        _ => s.parse::<f64>().unwrap_or(f64::NAN),
    }
}

/// `attrs[name]` as a string when it is a string or a number.
fn attr(node: &Value, name: &str) -> Option<String> {
    match node.get("attrs")?.get(name)? {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => n.as_f64().map(js_number),
        _ => None,
    }
}

fn children(node: &Value) -> Vec<&Value> {
    match node.get("content") {
        Some(Value::Array(items)) => items.iter().filter(|v| is_node(v)).collect(),
        _ => Vec::new(),
    }
}

fn node_text(node: &Value) -> String {
    match node.get("text") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.as_f64().map(js_number).unwrap_or_default(),
        _ => String::new(),
    }
}

fn inline(nodes: &[&Value]) -> String {
    nodes.iter().map(|n| inline_node(n)).collect()
}

fn inline_node(node: &Value) -> String {
    match node_type(node) {
        "text" => apply_marks(node_text(node), node.get("marks")),
        "hardBreak" => "\n".into(),
        "mention" => attr(node, "text").unwrap_or_else(|| "@user".into()),
        "emoji" => attr(node, "text")
            .or_else(|| attr(node, "shortName"))
            .unwrap_or_default(),
        "inlineCard" => attr(node, "url").unwrap_or_default(),
        "status" => format!("[{}]", attr(node, "text").unwrap_or_default()),
        "date" => {
            let ts = to_number(attr(node, "timestamp").as_deref());
            if !ts.is_finite() {
                return String::new();
            }
            // JS `new Date(ts).toISOString()` throws outside ±8.64e15 ms; show nothing there.
            chrono::DateTime::from_timestamp_millis(ts.trunc() as i64)
                .filter(|_| ts.abs() <= 8.64e15)
                .map(|d| d.format("%Y-%m-%d").to_string())
                .unwrap_or_default()
        }
        "placeholder" => String::new(),
        _ => inline(&children(node)),
    }
}

fn apply_marks(text: String, marks: Option<&Value>) -> String {
    let mut out = text;
    let Some(Value::Array(marks)) = marks else {
        return out;
    };
    for mark in marks {
        match mark.get("type").and_then(Value::as_str) {
            Some("code") => out = format!("`{out}`"),
            Some("strong") => out = format!("**{out}**"),
            Some("em") => out = format!("*{out}*"),
            Some("strike") => out = format!("~~{out}~~"),
            Some("link") => {
                let href = mark
                    .get("attrs")
                    .and_then(|a| a.get("href"))
                    .and_then(Value::as_str);
                if let Some(href) = href {
                    if !href.is_empty() && href != out {
                        out = format!("[{out}]({href})");
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// Render a block node. `indent` prefixes every line (used for nested lists and quotes).
fn block(node: &Value, indent: &str) -> String {
    let kids = children(node);
    match node_type(node) {
        "doc" => blocks(&kids, indent),
        "paragraph" => prefix_lines(&inline(&kids), indent),
        "heading" => {
            let n = to_number(attr(node, "level").as_deref());
            let n = if n.is_nan() || n == 0.0 { 1.0 } else { n };
            let level = n.clamp(1.0, 6.0) as usize;
            format!("{indent}{} {}", "#".repeat(level), inline(&kids))
        }
        "bulletList" | "decisionList" => kids
            .iter()
            .map(|item| list_item(item, indent, "- "))
            .collect::<Vec<_>>()
            .join("\n"),
        "orderedList" => {
            let n = to_number(attr(node, "order").as_deref());
            let start = if n.is_nan() || n == 0.0 { 1.0 } else { n };
            kids.iter()
                .enumerate()
                .map(|(i, item)| {
                    list_item(item, indent, &format!("{}. ", js_number(start + i as f64)))
                })
                .collect::<Vec<_>>()
                .join("\n")
        }
        "taskList" => kids
            .iter()
            .map(|item| {
                let bullet = if attr(item, "state").as_deref() == Some("DONE") {
                    "- [x] "
                } else {
                    "- [ ] "
                };
                list_item(item, indent, bullet)
            })
            .collect::<Vec<_>>()
            .join("\n"),
        "codeBlock" => {
            let lang = attr(node, "language").unwrap_or_default();
            let code: String = kids.iter().map(|k| node_text(k)).collect();
            prefix_lines(&format!("```{lang}\n{code}\n```"), indent)
        }
        "blockquote" | "panel" => blocks(&kids, &format!("{indent}> ")),
        "rule" => format!("{indent}---"),
        "expand" | "nestedExpand" => {
            let body = blocks(&kids, indent);
            match attr(node, "title").filter(|t| !t.is_empty()) {
                Some(title) => format!("{indent}**{title}**\n\n{body}"),
                None => body,
            }
        }
        "table" => table(node, indent),
        "mediaSingle" | "mediaGroup" | "media" => format!("{indent}[đính kèm]"),
        "blockCard" | "embedCard" => format!("{indent}{}", attr(node, "url").unwrap_or_default()),
        _ => {
            // Inline node at block level, or an unknown block: keep its text.
            if !kids.is_empty() && kids.iter().all(|k| is_block_type(node_type(k))) {
                blocks(&kids, indent)
            } else {
                prefix_lines(&inline_node(node), indent)
            }
        }
    }
}

fn blocks(nodes: &[&Value], indent: &str) -> String {
    // Blank line between blocks; inside a quote the blank line keeps the "> " marker.
    let sep = format!("\n{}\n", indent.trim_end());
    nodes
        .iter()
        .map(|n| block(n, indent))
        .filter(|s| !s.trim().is_empty())
        .collect::<Vec<_>>()
        .join(&sep)
}

fn list_item(item: &Value, indent: &str, bullet: &str) -> String {
    let kids = children(item);
    // taskItem/decisionItem hold inline content directly; listItem holds blocks.
    if kids.is_empty() || !is_block_type(node_type(kids[0])) {
        return format!("{indent}{bullet}{}", inline(&kids));
    }
    let pad = " ".repeat(bullet.chars().count());
    let continuation = format!("\n{indent}{pad}");
    let head = format!(
        "{indent}{bullet}{}",
        block(kids[0], "").replace('\n', &continuation)
    );
    let nested_indent = format!("{indent}{pad}");
    let mut parts = vec![head];
    parts.extend(kids[1..].iter().map(|k| block(k, &nested_indent)));
    parts.join("\n")
}

fn table(node: &Value, indent: &str) -> String {
    let rows: Vec<Vec<String>> = children(node)
        .iter()
        .map(|row| {
            children(row)
                .iter()
                .map(|cell| {
                    let text = blocks(&children(cell), "");
                    NEWLINES.replace_all(&text, " ").replace('|', "\\|")
                })
                .collect()
        })
        .collect();
    if rows.is_empty() {
        return String::new();
    }
    let width = rows.iter().map(Vec::len).max().unwrap_or(0);
    let line = |cells: &Vec<String>| {
        let padded: Vec<&str> = (0..width)
            .map(|i| cells.get(i).map(String::as_str).unwrap_or(""))
            .collect();
        format!("{indent}| {} |", padded.join(" | "))
    };
    let separator = format!("{indent}|{}", " --- |".repeat(width));
    let mut out = vec![line(&rows[0]), separator];
    out.extend(rows[1..].iter().map(line));
    out.join("\n")
}

fn prefix_lines(text: &str, indent: &str) -> String {
    if indent.is_empty() {
        return text.to_string();
    }
    text.split('\n')
        .map(|l| format!("{indent}{l}"))
        .collect::<Vec<_>>()
        .join("\n")
}
