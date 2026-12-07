use tg_dock_core::models::*;

#[test]
fn task_item_matches_taskpilot_json() {
    let json = serde_json::json!({"source":"jira","key":"BB-1","title":"T","status":"In Progress",
        "statusCategory":"inprogress","level":"subtask","parentKey":"BB-0","updatedAt":"2026-12-01T10:00:00.000Z",
        "url":"https://x/browse/BB-1"});
    let item: TaskItem = serde_json::from_value(json.clone()).unwrap();
    assert_eq!(item.level, IssueLevel::Subtask);
    assert_eq!(serde_json::to_value(&item).unwrap(), json);
}

#[test]
fn pipeline_status_strings() {
    assert_eq!(
        serde_json::to_string(&PipelineStatus::Canceled).unwrap(),
        "\"canceled\""
    );
    assert_eq!(
        serde_json::to_string(&UiErrorKind::RateLimit).unwrap(),
        "\"rateLimit\""
    );
    assert_eq!(serde_json::to_string(&WeekdayId::Mon).unwrap(), "\"mon\"");
    assert_eq!(serde_json::to_string(&Bump::Minor).unwrap(), "\"minor\"");
    assert_eq!(
        serde_json::to_string(&MissingItemId::JiraBaseUrl).unwrap(),
        "\"jira.baseUrl\""
    );
    assert_eq!(
        serde_json::to_string(&MissingAction::SetGitLabToken).unwrap(),
        "\"setGitLabToken\""
    );
}

#[test]
fn sprint_day_round_trips() {
    let json = serde_json::json!({"date":"2026-12-07","weekday":1,"isWorkDay":true,"isToday":false,
        "isFuture":true,"hours":0.0,"fte":null,"status":"future","shortBy":0.0,"entries":[],"tasks":[]});
    let day: SprintDay = serde_json::from_value(json.clone()).unwrap();
    assert_eq!(day.date.to_string(), "2026-12-07");
    assert_eq!(day.fte, None);
    assert_eq!(serde_json::to_value(&day).unwrap(), json);
}

#[test]
fn deploy_component_round_trips() {
    let json = serde_json::json!({"name":"payment","project":"bb/payment-service","tagPrefix":"payment-v",
        "group":"bb","icon":"card","color":"#E2621F",
        "latestTag":"payment-v1.2.3","latestVersion":[1,2,3],"latestAt":"2026-12-01T10:00:00.000Z",
        "pipeline":{"status":"failed","rawStatus":"failed","url":"https://g/p/-/pipelines/1"},
        "stages":[{"name":"build","status":"success","jobs":[{"id":7,"name":"build","status":"success",
            "rawStatus":"success","allowFailure":false}]}],
        "branches":[{"name":"develop","sha":"abcdef123","shortSha":"abcdef12"},{"name":"master","missing":true}],
        "ahead":[{"branch":"develop","commits":4}]});
    let c: DeployComponent = serde_json::from_value(json.clone()).unwrap();
    assert_eq!(c.latest_version, Some([1, 2, 3]));
    assert_eq!(c.ahead[0].commits, 4);
    assert_eq!(serde_json::to_value(&c).unwrap(), json);
}

#[test]
fn bindings_use_taskpilot_names_and_plain_numbers() {
    use ts_rs::TS;
    let decls = [
        TaskItem::decl(),
        PipelineItem::decl(),
        MergeRequestItem::decl(),
        IndexedMr::decl(),
        PushInfo::decl(),
        SprintInfo::decl(),
        DeployJob::decl(),
    ];
    for d in &decls {
        assert!(!d.contains("bigint"), "bigint leaked into bindings: {d}");
    }
    assert!(decls[0].contains("type?: string"), "{}", decls[0]);
    assert!(decls[1].contains("ref: string"), "{}", decls[1]);
}
