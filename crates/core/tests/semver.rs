use std::cmp::Ordering;
use tg_dock_core::models::Bump;
use tg_dock_core::semver::*;

#[test]
fn parses_only_prefix_plus_xyz() {
    assert_eq!(parse_tag_version("host-v0.2.2", "host-v"), Some([0, 2, 2]));
    assert_eq!(parse_tag_version("host-v0.2.2-rc1", "host-v"), None);
    assert_eq!(parse_tag_version("hostx-v0.2.2", "host-v"), None);
    assert_eq!(
        parse_tag_version("master-v0.0.86", "master-v"),
        Some([0, 0, 86])
    );
}

#[test]
fn picks_the_highest_version_not_the_newest() {
    let latest = latest_tag(
        [
            "host-v0.2.10",
            "host-v0.2.9",
            "host-v0.10.0-rc",
            "host-v0.2.2",
        ],
        "host-v",
    )
    .unwrap();
    assert_eq!(
        latest,
        LatestTag {
            tag: "host-v0.2.10".into(),
            version: [0, 2, 10]
        }
    );
    assert_eq!(latest_tag(["other-v1.0.0"], "host-v"), None);
}

#[test]
fn bumps() {
    assert_eq!(bump_version([0, 2, 2], Bump::Patch), [0, 2, 3]);
    assert_eq!(bump_version([0, 2, 2], Bump::Minor), [0, 3, 0]);
    assert_eq!(bump_version([0, 2, 2], Bump::Major), [1, 0, 0]);
    assert_eq!(
        next_tag("entitlement-v", Some([0, 1, 29]), Bump::Patch),
        "entitlement-v0.1.30"
    );
    assert_eq!(next_tag("new-v", None, Bump::Patch), "new-v0.0.1");
    assert_eq!(next_tag("new-v", None, Bump::Minor), "new-v0.1.0");
    assert_eq!(next_tag("new-v", None, Bump::Major), "new-v1.0.0");
}

#[test]
fn compares_and_formats() {
    assert_eq!(compare_versions(&[0, 2, 10], &[0, 2, 9]), Ordering::Greater);
    assert_eq!(compare_versions(&[1, 0, 0], &[1, 0, 0]), Ordering::Equal);
    assert_eq!(compare_versions(&[0, 9, 9], &[1, 0, 0]), Ordering::Less);
    assert_eq!(format_version(&[1, 2, 3]), "1.2.3");
}

#[test]
fn rejects_overflowing_numbers() {
    assert_eq!(parse_tag_version("host-v99999999999.0.0", "host-v"), None);
    assert_eq!(
        latest_tag(["host-v99999999999.0.0", "host-v0.0.1"], "host-v")
            .unwrap()
            .tag,
        "host-v0.0.1"
    );
}

#[test]
fn ignores_leading_plus_or_spaces() {
    assert_eq!(parse_tag_version("host-v+1.0.0", "host-v"), None);
    assert_eq!(parse_tag_version("host-v 1.0.0", "host-v"), None);
    assert_eq!(parse_tag_version("host-v1.0.0 ", "host-v"), None);
}

#[test]
fn ignores_non_ascii_digits() {
    // Rust's `\d` is Unicode-aware; TaskPilot's JS `\d` is ASCII only.
    assert_eq!(parse_tag_version("host-v١.0.0", "host-v"), None);
}

#[test]
fn bump_saturates_instead_of_panicking() {
    let max = u32::MAX;
    assert_eq!(bump_version([max, 0, 0], Bump::Major), [max, 0, 0]);
    assert_eq!(bump_version([0, max, 0], Bump::Minor), [0, max, 0]);
    assert_eq!(bump_version([0, 0, max], Bump::Patch), [0, 0, max]);
}
