use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tg_dock_core::gitlab::watch::{watch_after_job, watch_tag_pipeline, WATCH_EVERY, WATCH_FOR};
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
async fn after_a_job_the_old_manual_stop_is_ignored_until_the_pipeline_moves() {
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
