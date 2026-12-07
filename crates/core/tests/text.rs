use tg_dock_core::text::mentions_key;

#[test]
fn matches_whole_keys_only() {
    // task-pilot/test/gitLinks.test.ts "matches whole keys only"
    assert!(mentions_key(Some("feature/BB-142-api"), "BB-142"));
    assert!(mentions_key(Some("feature/bb-142"), "BB-142"));
    assert!(!mentions_key(Some("feature/BB-1420"), "BB-142"));
    assert!(!mentions_key(Some("feature/XBB-142"), "BB-142"));
    assert!(mentions_key(Some("BB-142: fix"), "BB-142"));
    assert!(!mentions_key(Some("AxB-1"), "A.B-1"));
}

#[test]
fn plan_examples() {
    assert!(mentions_key(Some("feature/BB-1-x"), "BB-1"));
    assert!(!mentions_key(Some("feature/BB-10-x"), "BB-1"));
    assert!(!mentions_key(None, "BB-1"));
    assert!(!mentions_key(Some(""), "BB-1"));
    assert!(mentions_key(Some("BB-1"), "BB-1"));
    assert!(mentions_key(Some("fix BB-1"), "BB-1"));
}
