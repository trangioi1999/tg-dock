use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tg_dock_core::gitlab::watch::{
    watch_after_job, watch_tag_pipeline, STALE_FOR, WATCH_EVERY, WATCH_FOR,
};
use tg_dock_core::models::{PipelineRef, PipelineStatus, TagWatch};
use tg_dock_core::plans::{PlanError, PlanStore, PLAN_TTL};
use tokio_util::sync::CancellationToken;

#[test]
fn plan_is_used_once_and_expires_after_five_minutes() {
    let store: PlanStore<&str> = PlanStore::default();
    let t0 = Instant::now();
    let id = store.insert_at("tag", t0);
    assert_eq!(store.take_at(&id, t0 + Duration::from_secs(60)), Ok("tag"));
    assert_eq!(store.take_at(&id, t0), Err(PlanError::Unknown));

    let late = store.insert_at("late", t0);
    assert_eq!(
        store.take_at(&late, t0 + PLAN_TTL + Duration::from_secs(1)),
        Err(PlanError::Expired)
    );
    assert_eq!(store.take_at("nope", t0), Err(PlanError::Unknown));
}

#[test]
fn expired_plans_are_dropped_when_new_ones_arrive() {
    let store: PlanStore<u32> = PlanStore::new(Duration::from_secs(10));
    let t0 = Instant::now();
    let old = store.insert_at(1, t0);
    let _ = store.insert_at(2, t0 + Duration::from_secs(20));
    assert_eq!(store.take_at(&old, t0), Err(PlanError::Unknown));
}

fn base() -> TagWatch {
    TagWatch {
        component: "api".into(),
        project: "g/api".into(),
        tag: "v1.2.3".into(),
        pipeline: None,
        done: false,
        timed_out: false,
    }
}

fn pipe(status: PipelineStatus) -> PipelineRef {
    PipelineRef {
        status,
        raw_status: format!("{status:?}").to_lowercase(),
        url: None,
    }
}

#[tokio::test(start_paused = true)]
async fn watch_reports_changes_until_the_pipeline_finishes() {
    let script = Arc::new(Mutex::new(vec![
        None,
        Some(pipe(PipelineStatus::Pending)),
        Some(pipe(PipelineStatus::Running)),
        Some(pipe(PipelineStatus::Running)),
        Some(pipe(PipelineStatus::Failed)),
    ]));
    let calls = Arc::new(Mutex::new(0));
    let mut updates = Vec::new();
    let start = tokio::time::Instant::now();
    watch_tag_pipeline(
        base(),
        || {
            let s = script.clone();
            let c = calls.clone();
            async move {
                *c.lock().unwrap() += 1;
                Ok(s.lock().unwrap().remove(0))
            }
        },
        &CancellationToken::new(),
        |u| updates.push(u),
    )
    .await;
    assert_eq!(*calls.lock().unwrap(), 5);
    assert_eq!(start.elapsed(), WATCH_EVERY * 4);
    let statuses: Vec<_> = updates
        .iter()
        .map(|u| u.pipeline.as_ref().map(|p| p.status))
        .collect();
    assert_eq!(
        statuses,
        vec![
            None,
            Some(PipelineStatus::Pending),
            Some(PipelineStatus::Running),
            Some(PipelineStatus::Failed)
        ]
    );
    assert!(updates.last().unwrap().done);
}

#[tokio::test(start_paused = true)]
async fn watch_gives_up_after_fifteen_minutes() {
    let mut updates = Vec::new();
    let start = tokio::time::Instant::now();
    watch_tag_pipeline(
        base(),
        || async { Ok(Some(pipe(PipelineStatus::Running))) },
        &CancellationToken::new(),
        |u| updates.push(u),
    )
    .await;
    assert!(start.elapsed() <= WATCH_FOR);
    assert!(start.elapsed() >= WATCH_FOR - WATCH_EVERY);
    assert_eq!(updates.len(), 2);
    assert!(updates[1].timed_out && !updates[1].done);
}

#[tokio::test(start_paused = true)]
async fn after_a_job_the_old_stop_is_ignored_until_the_pipeline_moves() {
    let script = Arc::new(Mutex::new(vec![
        Some(pipe(PipelineStatus::Manual)),
        Some(pipe(PipelineStatus::Running)),
        Some(pipe(PipelineStatus::Manual)),
    ]));
    let mut updates = Vec::new();
    watch_after_job(
        base(),
        || {
            let s = script.clone();
            async move { Ok(s.lock().unwrap().remove(0)) }
        },
        &CancellationToken::new(),
        |u| updates.push(u),
    )
    .await;
    let seen: Vec<_> = updates
        .iter()
        .map(|u| (u.pipeline.as_ref().map(|p| p.status), u.done))
        .collect();
    assert_eq!(
        seen,
        vec![
            (Some(PipelineStatus::Manual), false),
            (Some(PipelineStatus::Running), false),
            (Some(PipelineStatus::Manual), true),
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn after_a_retry_a_failure_that_stays_counts_once_the_stale_window_passed() {
    let mut updates = Vec::new();
    let start = tokio::time::Instant::now();
    watch_after_job(
        base(),
        || async { Ok(Some(pipe(PipelineStatus::Failed))) },
        &CancellationToken::new(),
        |u| updates.push(u),
    )
    .await;
    assert!(start.elapsed() >= STALE_FOR);
    assert!(start.elapsed() < STALE_FOR + WATCH_EVERY);
    assert!(updates.last().unwrap().done);
}

mod auto {
    use std::collections::HashMap;

    use tg_dock_core::gitlab::auto::{next_auto_step, stage_label};
    use tg_dock_core::models::{DeployJob, DeployStage, JobAction, PipelineStatus};

    fn job(id: u64, name: &str, status: PipelineStatus, action: Option<JobAction>) -> DeployJob {
        DeployJob {
            id,
            name: name.into(),
            status,
            raw_status: format!("{status:?}").to_lowercase(),
            url: None,
            allow_failure: false,
            started_at: None,
            finished_at: None,
            action,
        }
    }

    fn stage(name: &str, status: PipelineStatus, jobs: Vec<DeployJob>) -> DeployStage {
        DeployStage {
            name: name.into(),
            status,
            jobs,
        }
    }

    fn dev_failed() -> Vec<DeployStage> {
        vec![
            stage(
                "📦 Package",
                PipelineStatus::Success,
                vec![job(1, "build", PipelineStatus::Success, None)],
            ),
            stage(
                "🚀 deploy_dev",
                PipelineStatus::Failed,
                vec![job(
                    2,
                    "deploy-dev",
                    PipelineStatus::Failed,
                    Some(JobAction::Retry),
                )],
            ),
            stage(
                "deploy_uat",
                PipelineStatus::Manual,
                vec![job(
                    3,
                    "deploy-uat",
                    PipelineStatus::Manual,
                    Some(JobAction::Play),
                )],
            ),
        ]
    }

    #[test]
    fn labels_follow_the_stage_chips() {
        assert_eq!(stage_label("🚀 deploy_dev"), Some("dev"));
        assert_eq!(stage_label("Deploy-UAT"), Some("uat"));
        assert_eq!(stage_label("production"), Some("prod"));
        assert_eq!(stage_label("📦 Package"), None);
        assert_eq!(stage_label("devtools"), None);
    }

    #[test]
    fn retries_a_failed_job_up_to_the_limit() {
        let none = HashMap::new();
        let step = next_auto_step(&dev_failed(), 2, &[], &none).unwrap();
        assert_eq!(
            (step.job_id, step.action, step.attempt),
            (2, JobAction::Retry, 1)
        );
        let once = HashMap::from([("deploy-dev".to_string(), 1)]);
        assert_eq!(
            next_auto_step(&dev_failed(), 2, &[], &once)
                .unwrap()
                .attempt,
            2
        );
        let twice = HashMap::from([("deploy-dev".to_string(), 2)]);
        assert!(next_auto_step(&dev_failed(), 2, &[], &twice).is_none());
        assert!(next_auto_step(&dev_failed(), 0, &[], &none).is_none());
    }

    #[test]
    fn starts_only_the_chosen_manual_stage() {
        let mut stages = dev_failed();
        stages[1] = stage(
            "🚀 deploy_dev",
            PipelineStatus::Success,
            vec![job(2, "deploy-dev", PipelineStatus::Success, None)],
        );
        let none = HashMap::new();
        let step = next_auto_step(&stages, 1, &["uat".into()], &none).unwrap();
        assert_eq!((step.job_id, step.action), (3, JobAction::Play));
        assert!(next_auto_step(&stages, 1, &["prod".into()], &none).is_none());
        assert!(next_auto_step(&stages, 1, &["deploy-uat".into()], &none).is_some());
        assert!(next_auto_step(&stages, 1, &[], &none).is_none());
    }

    #[test]
    fn an_allowed_failure_is_not_retried() {
        let mut stages = dev_failed();
        stages[1].jobs[0].allow_failure = true;
        assert!(next_auto_step(&stages, 3, &[], &HashMap::new()).is_none());
    }
}
