use serde_json::{json, Value};
use tg_dock_core::jira::adf::adf_to_text;

fn doc(content: Vec<Value>) -> Value {
    json!({"type": "doc", "version": 1, "content": content})
}
fn p(content: Vec<Value>) -> Value {
    json!({"type": "paragraph", "content": content})
}
fn t(text: &str) -> Value {
    json!({"type": "text", "text": text})
}
fn tm(text: &str, marks: Value) -> Value {
    json!({"type": "text", "text": text, "marks": marks})
}

#[test]
fn handles_empty_and_plain_text_input() {
    assert_eq!(adf_to_text(&Value::Null), "");
    assert_eq!(adf_to_text(&json!("  wiki *text*  ")), "wiki *text*");
    assert_eq!(adf_to_text(&json!({"nope": true})), "");
    assert_eq!(adf_to_text(&json!(42)), "");
}

#[test]
fn renders_paragraphs_marks_and_links() {
    let input = doc(vec![
        p(vec![
            t("Hello "),
            tm("bold", json!([{"type": "strong"}])),
            t(" and "),
            tm("code", json!([{"type": "code"}])),
        ]),
        p(vec![
            tm(
                "docs",
                json!([{"type": "link", "attrs": {"href": "https://x.test"}}]),
            ),
            json!({"type": "hardBreak"}),
            t("next line"),
        ]),
    ]);
    assert_eq!(
        adf_to_text(&input),
        "Hello **bold** and `code`\n\n[docs](https://x.test)\nnext line"
    );
}

#[test]
fn renders_headings_lists_and_nested_lists() {
    let input = doc(vec![
        json!({"type": "heading", "attrs": {"level": 2}, "content": [t("Acceptance criteria")]}),
        json!({"type": "bulletList", "content": [
            {"type": "listItem", "content": [p(vec![t("one")])]},
            {"type": "listItem", "content": [
                p(vec![t("two")]),
                {"type": "orderedList", "attrs": {"order": 1}, "content": [
                    {"type": "listItem", "content": [p(vec![t("two.a")])]}
                ]}
            ]}
        ]}),
    ]);
    assert_eq!(
        adf_to_text(&input),
        "## Acceptance criteria\n\n- one\n- two\n  1. two.a"
    );
}

#[test]
fn renders_code_blocks_quotes_rules_tasks_and_inline_nodes() {
    let input = doc(vec![
        json!({"type": "codeBlock", "attrs": {"language": "ts"}, "content": [t("const a = 1;")]}),
        json!({"type": "blockquote", "content": [p(vec![t("quoted")])]}),
        json!({"type": "rule"}),
        json!({"type": "taskList", "content": [
            {"type": "taskItem", "attrs": {"state": "DONE"}, "content": [t("done")]},
            {"type": "taskItem", "attrs": {"state": "TODO"}, "content": [t("todo")]}
        ]}),
        p(vec![
            json!({"type": "mention", "attrs": {"text": "@An"}}),
            t(" "),
            json!({"type": "status", "attrs": {"text": "BLOCKED"}}),
            t(" "),
            json!({"type": "inlineCard", "attrs": {"url": "https://jira.test/browse/A-1"}}),
        ]),
    ]);
    assert_eq!(
        adf_to_text(&input),
        "```ts\nconst a = 1;\n```\n\n> quoted\n\n---\n\n- [x] done\n- [ ] todo\n\n@An [BLOCKED] https://jira.test/browse/A-1"
    );
}

#[test]
fn renders_tables_and_keeps_text_of_unknown_nodes() {
    let cell = |ty: &str, text: &str| json!({"type": ty, "content": [p(vec![t(text)])]});
    let input = doc(vec![
        json!({"type": "table", "content": [
            {"type": "tableRow", "content": [cell("tableHeader", "Key"), cell("tableHeader", "Value")]},
            {"type": "tableRow", "content": [cell("tableCell", "a|b"), cell("tableCell", "1")]}
        ]}),
        json!({"type": "someFutureNode", "content": [t("kept")]}),
        json!({"type": "mediaSingle", "content": [{"type": "media", "attrs": {}}]}),
    ]);
    assert_eq!(
        adf_to_text(&input),
        "| Key | Value |\n| --- | --- |\n| a\\|b | 1 |\n\nkept\n\n[đính kèm]"
    );
}

#[test]
fn dates_numbers_and_bad_values() {
    let input = doc(vec![p(vec![
        json!({"type": "date", "attrs": {"timestamp": "1796601600000"}}),
        t(" "),
        json!({"type": "date", "attrs": {"timestamp": "nope"}}),
        json!({"type": "date", "attrs": {"timestamp": 1e300}}),
        json!({"type": "emoji", "attrs": {"shortName": ":ok:"}}),
    ])]);
    assert_eq!(adf_to_text(&input), "2026-12-07 :ok:");
    let heading = doc(vec![
        json!({"type": "heading", "attrs": {"level": 9}, "content": [t("H")]}),
    ]);
    assert_eq!(adf_to_text(&heading), "###### H");
    let ordered = doc(vec![
        json!({"type": "orderedList", "attrs": {"order": 3.0}, "content": [
            {"type": "listItem", "content": [p(vec![t("c")])]}
        ]}),
    ]);
    assert_eq!(adf_to_text(&ordered), "3. c");
}
