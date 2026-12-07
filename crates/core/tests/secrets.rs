use tg_dock_core::logfile::LogFile;
use tg_dock_core::secrets::*;

#[test]
fn redacts_tokens_and_auth_headers() {
    let secrets = vec!["glpat-abcdef123".to_string(), "x".to_string()];
    assert_eq!(
        redact("GET /api?token=glpat-abcdef123 failed", &secrets),
        "GET /api?token=*** failed"
    );
    assert_eq!(
        redact("PRIVATE-TOKEN: glpat-zzz", &[]),
        "PRIVATE-TOKEN: ***"
    );
    assert_eq!(
        redact("authorization=Basic bWU6dG9r next", &[]),
        "authorization=*** next"
    );
    assert_eq!(
        redact(r#"{"Authorization":"Bearer abc.def"}"#, &[]),
        r#"{"Authorization":"***"}"#
    );
    // Short "secrets" are ignored.
    assert_eq!(redact("x marks the spot", &secrets), "x marks the spot");
}

#[test]
fn memory_tokens_trim_and_clear() {
    let t = MemoryTokens::default();
    t.set(TokenKind::Gitlab, "  glpat-1  ").unwrap();
    assert_eq!(t.get(TokenKind::Gitlab).as_deref(), Some("glpat-1"));
    assert_eq!(current_secrets(&t), vec!["glpat-1"]);
    t.set(TokenKind::Gitlab, "   ").unwrap();
    assert_eq!(t.get(TokenKind::Gitlab), None);
    assert_eq!(TokenKind::parse("jira"), Some(TokenKind::Jira));
    assert_eq!(TokenKind::parse("x"), None);
}

#[test]
fn log_file_rotates() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("logs").join("tg-dock.log");
    let log = LogFile::with_limits(path.clone(), 100, 3);
    for i in 0..20 {
        log.write(&format!("line {i} {}", "x".repeat(40)));
    }
    let names: Vec<String> = {
        let mut v: Vec<String> = std::fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        v.sort();
        v
    };
    assert_eq!(names, vec!["tg-dock.log", "tg-dock.log.1", "tg-dock.log.2"]);
    let current = std::fs::read_to_string(&path).unwrap();
    assert!(current.contains("line 19"));
    assert!(std::fs::metadata(&path).unwrap().len() < 200);
}
