//! Version tags like "host-v0.2.2": a per-component prefix followed by MAJOR.MINOR.PATCH.
//! The prefix may be empty, for projects whose tags are just "1.4.0".
//! Translated from `task-pilot/src/shared/semver.ts`.

use std::cmp::Ordering;
use std::sync::LazyLock;

use regex::Regex;

use crate::models::{Bump, Version};

// ASCII digits only, like JavaScript's `\d` (Rust's `\d` also matches other scripts' digits).
static VERSION_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([0-9]+)\.([0-9]+)\.([0-9]+)$").expect("valid regex"));

// Anything (shortest first), then X.Y.Z at the very end: "pay-v1.2.3" → "pay-v", "1.2.3" → "".
static TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(.*?)[0-9]+\.[0-9]+\.[0-9]+$").expect("valid regex"));

/// Highest-version tag for a prefix.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LatestTag {
    pub tag: String,
    pub version: Version,
}

/// The version after `prefix`, or `None` when the tag is not exactly prefix + X.Y.Z
/// (or a number does not fit in `u32`).
pub fn parse_tag_version(tag: &str, prefix: &str) -> Option<Version> {
    let rest = tag.strip_prefix(prefix)?;
    let caps = VERSION_RE.captures(rest)?;
    let part = |i: usize| caps[i].parse::<u32>().ok();
    Some([part(1)?, part(2)?, part(3)?])
}

pub fn compare_versions(a: &Version, b: &Version) -> Ordering {
    a.cmp(b)
}

/// Next version. Saturates at `u32::MAX` rather than overflowing.
pub fn bump_version(v: Version, bump: Bump) -> Version {
    match bump {
        Bump::Major => [v[0].saturating_add(1), 0, 0],
        Bump::Minor => [v[0], v[1].saturating_add(1), 0],
        Bump::Patch => [v[0], v[1], v[2].saturating_add(1)],
    }
}

pub fn format_version(v: &Version) -> String {
    format!("{}.{}.{}", v[0], v[1], v[2])
}

/// Highest version among tags with the prefix (by version number, not by date).
/// On equal versions the first tag wins.
pub fn latest_tag<'a, I: IntoIterator<Item = &'a str>>(tags: I, prefix: &str) -> Option<LatestTag> {
    let mut best: Option<LatestTag> = None;
    for tag in tags {
        let Some(version) = parse_tag_version(tag, prefix) else {
            continue;
        };
        let better = best
            .as_ref()
            .is_none_or(|b| compare_versions(&version, &b.version) == Ordering::Greater);
        if better {
            best = Some(LatestTag {
                tag: tag.to_string(),
                version,
            });
        }
    }
    best
}

/// Next tag name. A component without any tag starts at 0.0.1 (patch), 0.1.0 (minor) or 1.0.0 (major).
pub fn next_tag(prefix: &str, latest: Option<Version>, bump: Bump) -> String {
    format!(
        "{prefix}{}",
        format_version(&bump_version(latest.unwrap_or([0, 0, 0]), bump))
    )
}

/// Every prefix a project's version tags use, from its tags (newest first), with how many tags
/// carry it: most used first, the newest first on a tie. One repo can hold several components
/// (host-v1.2.0, editor-v0.5.3…), one per prefix. `""` stands for bare "1.2.3" tags.
pub fn tag_prefixes<'a, I: IntoIterator<Item = &'a str>>(tags: I) -> Vec<(String, usize)> {
    // (prefix, count) in order of first sight, so the newest prefix wins a tie.
    let mut seen: Vec<(String, usize)> = Vec::new();
    for tag in tags {
        let Some(caps) = TAG_RE.captures(tag) else {
            continue;
        };
        let prefix = &caps[1];
        match seen.iter_mut().find(|(p, _)| p == prefix) {
            Some((_, n)) => *n += 1,
            None => seen.push((prefix.to_string(), 1)),
        }
    }
    // Stable: equal counts keep the order of first sight.
    seen.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
    seen
}

/// The prefix a project's version tags use, guessed from its tags (newest first): the prefix
/// most tags share, the newest one on a tie. `Some("")` when tags are bare "1.2.3";
/// `None` when no tag ends in X.Y.Z.
pub fn guess_prefix<'a, I: IntoIterator<Item = &'a str>>(tags: I) -> Option<String> {
    tag_prefixes(tags).into_iter().next().map(|(p, _)| p)
}
