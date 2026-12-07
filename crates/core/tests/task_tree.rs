use std::collections::HashMap;

use tg_dock_core::models::{IssueLevel, JiraSource, StatusCategory, TaskItem, TaskTreeNode};
use tg_dock_core::task_tree::*;

fn task(key: &str, level: IssueLevel, parent: Option<&str>, cat: StatusCategory) -> TaskItem {
    TaskItem {
        source: JiraSource::Jira,
        key: key.into(),
        title: key.into(),
        status: format!("{cat:?}"),
        status_category: cat,
        priority: None,
        issue_type: None,
        level,
        parent_key: parent.map(Into::into),
        assignee: None,
        updated_at: String::new(),
        due_date: None,
        time_spent_seconds: None,
        original_estimate_seconds: None,
        remaining_estimate_seconds: None,
        url: String::new(),
    }
}

fn index(list: Vec<TaskItem>) -> HashMap<String, TaskItem> {
    list.into_iter().map(|t| (t.key.clone(), t)).collect()
}

fn sample() -> HashMap<String, TaskItem> {
    use IssueLevel::*;
    use StatusCategory::*;
    index(vec![
        task("BB-10", Epic, None, Todo),
        task("BB-12", Standard, Some("BB-10"), Inprogress),
        task("BB-142", Subtask, Some("BB-12"), Inprogress),
        task("BB-145", Subtask, Some("BB-12"), Done),
        task("BB-143", Subtask, Some("BB-12"), Todo),
        task("BB-9", Epic, None, Todo),
        task("BB-151", Standard, None, Todo),
        task("BB-200", Subtask, Some("BB-999"), Todo), // parent not loaded
    ])
}

fn keys(nodes: &[TaskTreeNode]) -> Vec<&str> {
    nodes.iter().map(|n| n.key.as_str()).collect()
}

fn all_keys(nodes: &[TaskTreeNode]) -> Vec<String> {
    nodes.iter().flat_map(descendant_keys).collect()
}

#[test]
fn nests_epic_story_subtask_and_sorts_by_status_then_key() {
    let tree = build_task_tree(&sample());
    assert_eq!(keys(&tree), ["BB-9", "BB-10", "BB-151", "BB-200"]);
    let story = &tree[1].children[0];
    assert_eq!(story.key, "BB-12");
    assert_eq!(keys(&story.children), ["BB-142", "BB-143", "BB-145"]);
}

#[test]
fn counts_progress_by_subtasks() {
    let issues = sample();
    let tree = build_task_tree(&issues);
    assert_eq!(
        progress_of(&tree[1], &issues),
        Progress { done: 1, total: 3 }
    );
}

#[test]
fn progress_falls_back_to_direct_children() {
    use IssueLevel::*;
    use StatusCategory::*;
    let issues = index(vec![
        task("E-1", Epic, None, Todo),
        task("E-2", Standard, Some("E-1"), Done),
        task("E-3", Standard, Some("E-1"), Todo),
    ]);
    let tree = build_task_tree(&issues);
    assert_eq!(
        progress_of(&tree[0], &issues),
        Progress { done: 1, total: 2 }
    );
}

#[test]
fn orders_keys_naturally() {
    let mut list = vec!["BB-10", "BB-9", "AA-100"];
    list.sort_by(|a, b| compare_keys(a, b));
    assert_eq!(list, ["AA-100", "BB-9", "BB-10"]);
}

#[test]
fn huge_key_numbers_do_not_overflow() {
    let mut list = vec![
        "BB-99999999999999999999999",
        "BB-2",
        "BB-100000000000000000000000",
    ];
    list.sort_by(|a, b| compare_keys(a, b));
    assert_eq!(
        list,
        [
            "BB-2",
            "BB-99999999999999999999999",
            "BB-100000000000000000000000"
        ]
    );
}

#[test]
fn descendant_keys_lists_node_then_children() {
    let tree = build_task_tree(&sample());
    assert_eq!(
        descendant_keys(&tree[1]),
        ["BB-10", "BB-12", "BB-142", "BB-143", "BB-145"]
    );
}

#[test]
fn parent_cycle_keeps_every_issue() {
    use IssueLevel::*;
    use StatusCategory::*;
    let issues = index(vec![
        task("A-1", Standard, Some("B-1"), Todo),
        task("B-1", Standard, Some("A-1"), Todo),
        task("C-1", Standard, None, Todo),
    ]);
    let tree = build_task_tree(&issues);
    let mut all = all_keys(&tree);
    assert_eq!(all.len(), 3, "{tree:?}");
    all.sort();
    assert_eq!(all, ["A-1", "B-1", "C-1"]);
}

#[test]
fn self_parent_is_a_root() {
    use IssueLevel::*;
    use StatusCategory::*;
    let issues = index(vec![task("A-1", Standard, Some("A-1"), Todo)]);
    let tree = build_task_tree(&issues);
    assert_eq!(all_keys(&tree), ["A-1"]);
}

#[test]
fn every_issue_appears_once_in_sample() {
    let issues = sample();
    let mut all = all_keys(&build_task_tree(&issues));
    all.sort();
    let mut expected: Vec<_> = issues.keys().cloned().collect();
    expected.sort();
    assert_eq!(all, expected);
}
