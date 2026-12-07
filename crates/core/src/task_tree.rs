//! Epic → standard issue → sub-task tree. Translated from `task-pilot/src/core/taskTree.ts`,
//! plus: issues caught in a parent cycle (A parent of B, B parent of A) still appear once.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use crate::models::{IssueLevel, StatusCategory, TaskItem, TaskTreeNode};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Progress {
    pub done: u32,
    pub total: u32,
}

fn category_order(c: StatusCategory) -> u8 {
    match c {
        StatusCategory::Inprogress => 0,
        StatusCategory::Todo => 1,
        StatusCategory::Unknown => 2,
        StatusCategory::Done => 3,
    }
}

/// `("BB", "10")` for "BB-10"; `(key, "0")` when the key does not end in `-<digits>`.
fn split_key(key: &str) -> (&str, &str) {
    // Like /^(.*?)-(\d+)$/: the prefix ends at the first "-" after which only ASCII digits remain.
    for (i, _) in key.match_indices('-') {
        let num = &key[i + 1..];
        if !num.is_empty() && num.bytes().all(|b| b.is_ascii_digit()) {
            return (&key[..i], num);
        }
    }
    (key, "0")
}

/// Compare digit strings by value without parsing (no overflow).
fn compare_numbers(a: &str, b: &str) -> Ordering {
    let a = a.trim_start_matches('0');
    let b = b.trim_start_matches('0');
    a.len().cmp(&b.len()).then_with(|| a.cmp(b))
}

/// Natural order for keys like BB-9 < BB-10.
pub fn compare_keys(a: &str, b: &str) -> Ordering {
    let (pa, na) = split_key(a);
    let (pb, nb) = split_key(b);
    if pa == pb {
        compare_numbers(na, nb)
    } else {
        pa.cmp(pb)
    }
}

/// `compare_keys`, then the raw key so the order never depends on map iteration.
fn compare_keys_total(a: &str, b: &str) -> Ordering {
    compare_keys(a, b).then_with(|| a.cmp(b))
}

struct Builder<'a> {
    issues: &'a HashMap<String, TaskItem>,
    children: HashMap<&'a str, Vec<&'a str>>,
    seen: HashSet<&'a str>,
}

impl<'a> Builder<'a> {
    fn by_status_then_key(&self, a: &str, b: &str) -> Ordering {
        category_order(self.issues[a].status_category)
            .cmp(&category_order(self.issues[b].status_category))
            .then_with(|| compare_keys_total(a, b))
    }

    fn node(&mut self, key: &'a str) -> TaskTreeNode {
        self.seen.insert(key);
        let mut kids: Vec<&'a str> = self
            .children
            .get(key)
            .map(|k| {
                k.iter()
                    .copied()
                    .filter(|k| !self.seen.contains(k))
                    .collect()
            })
            .unwrap_or_default();
        kids.sort_by(|a, b| self.by_status_then_key(a, b));
        // Mark first so a sibling's subtree cannot claim a later sibling.
        self.seen.extend(kids.iter().copied());
        let children = kids.into_iter().map(|k| self.node(k)).collect();
        TaskTreeNode {
            key: key.to_string(),
            children,
        }
    }
}

pub fn build_task_tree(issues: &HashMap<String, TaskItem>) -> Vec<TaskTreeNode> {
    let mut children: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut roots: Vec<&str> = Vec::new();
    for issue in issues.values() {
        match issue.parent_key.as_deref() {
            Some(parent) if parent != issue.key && issues.contains_key(parent) => {
                children.entry(parent).or_default().push(&issue.key);
            }
            _ => roots.push(&issue.key),
        }
    }
    let rank = |key: &str| -> u8 {
        if issues[key].level == IssueLevel::Epic {
            0
        } else if children.contains_key(key) {
            1
        } else {
            2
        }
    };
    roots.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| compare_keys_total(a, b)));

    let mut b = Builder {
        issues,
        children,
        seen: HashSet::new(),
    };
    let mut tree: Vec<TaskTreeNode> = roots.into_iter().map(|k| b.node(k)).collect();

    // Issues in a parent cycle have no root above them: make the first of each cycle a root.
    let mut orphans: Vec<&str> = issues
        .keys()
        .map(String::as_str)
        .filter(|k| !b.seen.contains(k))
        .collect();
    orphans.sort_by(|x, y| compare_keys_total(x, y));
    for key in orphans {
        if !b.seen.contains(key) {
            tree.push(b.node(key));
        }
    }
    tree
}

/// Sub-tasks done / total under a node (falls back to direct children when there are no sub-tasks).
pub fn progress_of(node: &TaskTreeNode, issues: &HashMap<String, TaskItem>) -> Progress {
    fn walk<'n>(n: &'n TaskTreeNode, issues: &HashMap<String, TaskItem>, out: &mut Vec<&'n str>) {
        for child in &n.children {
            if issues.get(&child.key).map(|i| i.level) == Some(IssueLevel::Subtask) {
                out.push(&child.key);
            }
            walk(child, issues, out);
        }
    }
    let mut subtasks = Vec::new();
    walk(node, issues, &mut subtasks);
    let counted: Vec<&str> = if subtasks.is_empty() {
        node.children.iter().map(|c| c.key.as_str()).collect()
    } else {
        subtasks
    };
    let done = counted
        .iter()
        .filter(|k| issues.get(**k).map(|i| i.status_category) == Some(StatusCategory::Done))
        .count();
    Progress {
        done: done as u32,
        total: counted.len() as u32,
    }
}

/// Keys of a node and all its descendants.
pub fn descendant_keys(node: &TaskTreeNode) -> Vec<String> {
    let mut out = vec![node.key.clone()];
    for child in &node.children {
        out.extend(descendant_keys(child));
    }
    out
}
