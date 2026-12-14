//! Deploy writes (spec §6.6). Each write is planned from what GitLab says now, handed to the UI
//! with a plan id, and run only from the stored plan within five minutes. One tag and starting a
//! production job are confirmed with an OS dialog (dev, uat and retries run at once); a batch is
//! confirmed in the app's own dialog. After a tag is created or a job is run, its pipeline is
//! watched, reported on `deploy://watch`, and may be moved on automatically (Settings > Deploy >
//! Automation).

use serde_json::json;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tg_dock_core::config::{DeployComponentConfig, DeployPreset};

use tg_dock_core::gitlab::auto::next_auto_step;
use tg_dock_core::gitlab::deploy::{
    create_batch, create_planned_tag, env_deploys, job_needs_confirm, plan_batch, plan_job,
    plan_redeploy, plan_tag, redeploy_stages, run_planned_job, tag_branches, tag_pipeline_stages,
    version_tag_list,
};
use tg_dock_core::gitlab::mapper::map_pipeline_ref;
use tg_dock_core::gitlab::watch::{watch_after_job, watch_tag_pipeline};
use tg_dock_core::gitlab::GitLabClient;
use tg_dock_core::http::to_ui_error;
use tg_dock_core::models::{
    BatchTagPlan, Bump, DeployStage, EnvDeploy, JobAction, JobPlan, Planned, SourceId, TagPlan,
    TagResult, TagWatch, UiError, UiErrorKind, VersionTag,
};
use tokio_util::sync::CancellationToken;

use super::local::blocking;
use super::ui_error;
use crate::state::{AppState, DeployPlan, PatchResult};

pub const WATCH_EVENT: &str = "deploy://watch";

fn component(state: &AppState, name: &str) -> Result<DeployComponentConfig, UiError> {
    state
        .config()
        .deploy
        .components
        .into_iter()
        .find(|c| c.name == name)
        .ok_or_else(|| {
            ui_error(
                UiErrorKind::Config,
                format!("Không có component \"{name}\" trong Cài đặt > Deploy."),
            )
        })
}

fn allowed_branch(state: &AppState, branch: &str) -> Result<(), UiError> {
    if state.config().deploy.branches.iter().any(|b| b == branch) {
        Ok(())
    } else {
        Err(ui_error(
            UiErrorKind::Config,
            format!("Nhánh {branch} không nằm trong danh sách nhánh deploy."),
        ))
    }
}

fn take(state: &AppState, plan_id: &str) -> Result<DeployPlan, UiError> {
    state
        .plans
        .take(plan_id)
        .map_err(|e| ui_error(UiErrorKind::Conflict, e.message()))
}

fn wrong_plan() -> UiError {
    ui_error(
        UiErrorKind::Conflict,
        "Kế hoạch không đúng loại. Hãy làm lại.",
    )
}

/// OS confirmation dialog; true when the user accepted.
async fn confirm(app: &AppHandle, title: &str, text: String, ok: &str) -> Result<bool, UiError> {
    let app = app.clone();
    let (title, ok) = (title.to_string(), ok.to_string());
    blocking(move || {
        app.dialog()
            .message(text)
            .title(title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(ok, "Hủy".into()))
            .blocking_show()
    })
    .await
}

fn reload_deploy(state: &AppState) {
    let board = state.board.clone();
    tauri::async_runtime::spawn(async move { board.refresh(&[SourceId::Deploy]).await });
}

/// Watch the new tag's pipeline in the background and report it to the UI.
fn watch(app: &AppHandle, client: GitLabClient, plan: &TagPlan) {
    watch_ref(
        app,
        client,
        &plan.component,
        &plan.project,
        &plan.tag_name,
        false,
        HashMap::new(),
    );
}

/// One live watch per tag: a newer watch of the same tag (after a job was run) replaces the older
/// one, so a pipeline is never acted on twice.
fn watch_generation(project: &str, tag: &str, bump: bool) -> u64 {
    static GENERATIONS: OnceLock<Mutex<HashMap<(String, String), u64>>> = OnceLock::new();
    let mut map = GENERATIONS
        .get_or_init(Default::default)
        .lock()
        .expect("watch generations");
    let g = map
        .entry((project.to_string(), tag.to_string()))
        .or_insert(0);
    if bump {
        *g += 1;
    }
    *g
}

/// Watch a tag's pipeline: right after the tag was created, or (`after_job`) after a manual job
/// of it was started, so the next stop (failed, done, or the next manual job) is reported too.
fn watch_ref(
    app: &AppHandle,
    client: GitLabClient,
    component: &str,
    project: &str,
    tag: &str,
    after_job: bool,
    retries: HashMap<String, u32>,
) {
    let app = app.clone();
    let generation = watch_generation(project, tag, true);
    let base = TagWatch {
        component: component.to_string(),
        project: project.to_string(),
        tag: tag.to_string(),
        pipeline: None,
        done: false,
        timed_out: false,
    };
    tauri::async_runtime::spawn(async move {
        let cancel = CancellationToken::new();
        let (project, tag) = (base.project.clone(), base.tag.clone());
        let fetch = || {
            let (client, project, tag, cancel) =
                (client.clone(), project.clone(), tag.clone(), cancel.clone());
            if watch_generation(&project, &tag, false) != generation {
                cancel.cancel();
            }
            async move {
                let list = client.pipelines_for_ref(&project, &tag, &cancel).await?;
                Ok(list.first().map(map_pipeline_ref))
            }
        };
        let on_update = |update: TagWatch| {
            let _ = app.emit(WATCH_EVENT, &update);
            let state = app.state::<AppState>();
            if update.pipeline.is_some() && !(update.done || update.timed_out) {
                // The pipeline appeared or moved on: refresh the board so the stage chips follow.
                reload_deploy(&state);
            }
            if update.done || update.timed_out {
                (state.log)(&format!(
                    "[deploy] {} pipeline {}",
                    update.tag,
                    update
                        .pipeline
                        .as_ref()
                        .map_or("none", |p| p.raw_status.as_str())
                ));
                reload_deploy(&state);
                if update.done {
                    // Failed or waiting for a manual job: maybe a step to take on its own.
                    let (app, client, retries) = (app.clone(), client.clone(), retries.clone());
                    let update = update.clone();
                    tauri::async_runtime::spawn(async move {
                        if !auto_step(&app, client, &update, retries).await {
                            crate::system::on_tag_watch(&app, &update);
                        }
                    });
                } else {
                    crate::system::on_tag_watch(&app, &update);
                }
            }
        };
        if after_job {
            watch_after_job(base, fetch, &cancel, on_update).await;
        } else {
            watch_tag_pipeline(base, fetch, &cancel, on_update).await;
        }
    });
}

/// Retry the failed job or start the chosen manual stage of a watched pipeline that just stopped,
/// as set in Settings > Deploy. Checked against GitLab like a click on Run; true when a job was
/// started (and is being watched again).
async fn auto_step(
    app: &AppHandle,
    client: GitLabClient,
    update: &TagWatch,
    mut retries: HashMap<String, u32>,
) -> bool {
    let state = app.state::<AppState>();
    let config = state.config().deploy;
    if config.auto_retry == 0 && config.auto_run_stages.is_empty() {
        return false;
    }
    let Some(c) = config
        .components
        .iter()
        .find(|c| c.name == update.component)
        .cloned()
    else {
        return false;
    };
    let cancel = CancellationToken::new();
    let stages = match tag_pipeline_stages(&client, &c.project, &update.tag, &cancel).await {
        Ok(Some(s)) => s,
        Ok(None) => return false,
        Err(e) => {
            (state.log)(&format!("[deploy] auto: {} stages: {}", update.tag, e));
            return false;
        }
    };
    let Some(step) = next_auto_step(
        &stages,
        config.auto_retry,
        &config.auto_run_stages,
        &retries,
    ) else {
        return false;
    };
    let started = match plan_job(&client, &c, step.job_id, step.action, &cancel).await {
        Ok(plan) => run_planned_job(&client, &plan)
            .await
            .map_err(|e| e.to_string()),
        Err(e) => Err(e.to_ui(&client, &c.project).message),
    };
    if let Err(e) = started {
        (state.log)(&format!(
            "[deploy] auto: {} job {} not started: {e}",
            update.tag, step.job_name
        ));
        return false;
    }
    (state.log)(&format!(
        "[deploy] auto: {} {:?} job {} ({})",
        update.tag, step.action, step.job_name, step.stage
    ));
    crate::system::on_auto_step(app, update, &step, config.auto_retry);
    if step.action == JobAction::Retry {
        retries.insert(step.job_name.clone(), step.attempt);
    }
    reload_deploy(&state);
    watch_ref(
        app,
        client,
        &update.component,
        &update.project,
        &update.tag,
        true,
        retries,
    );
    true
}

#[tauri::command]
pub async fn deploy_plan_tag(
    state: State<'_, AppState>,
    component: String,
    branch: String,
    bump: Bump,
) -> Result<Planned<TagPlan>, UiError> {
    allowed_branch(&state, &branch)?;
    let c = self::component(&state, &component)?;
    let client = state.board.gitlab_for_actions()?;
    let plan = plan_tag(&client, &c, &branch, bump, &CancellationToken::new())
        .await
        .map_err(|e| e.to_ui(&client, &c.project))?;
    Ok(Planned {
        plan_id: state.plans.insert(DeployPlan::Tag(plan.clone())),
        plan,
    })
}

/// Create one planned tag after the OS confirmation; `None` when the user cancelled.
#[tauri::command]
pub async fn deploy_create_tag(
    app: AppHandle,
    state: State<'_, AppState>,
    plan_id: String,
) -> Result<Option<TagResult>, UiError> {
    let DeployPlan::Tag(plan) = take(&state, &plan_id)? else {
        return Err(wrong_plan());
    };
    let text = format!(
        "Tạo tag {} cho {} từ nhánh {} (commit {} — {})?{}",
        plan.tag_name,
        plan.component,
        plan.branch,
        plan.short_sha,
        plan.commit_title,
        plan.previous_tag
            .as_deref()
            .map(|t| format!("\n\nTag trước: {t}"))
            .unwrap_or_default()
    );
    if !confirm(&app, "Tạo tag deploy", text, "Tạo tag").await? {
        return Ok(None);
    }
    let client = state.board.gitlab_for_actions()?;
    let result = create_planned_tag(&client, &plan).await;
    (state.log)(&format!(
        "[deploy] tag {} {} -> {}",
        plan.project,
        plan.tag_name,
        if result.is_ok() { "ok" } else { "failed" }
    ));
    if result.is_ok() {
        watch(&app, client.clone(), &plan);
        reload_deploy(&state);
    }
    Ok(Some(TagResult {
        component: plan.component.clone(),
        tag_name: plan.tag_name.clone(),
        ok: result.is_ok(),
        error: result.err().map(|e| e.to_ui(&client, &plan.project)),
    }))
}

#[tauri::command]
pub async fn deploy_plan_batch(
    state: State<'_, AppState>,
    components: Vec<String>,
    branch: String,
    bump: Bump,
) -> Result<Planned<BatchTagPlan>, UiError> {
    allowed_branch(&state, &branch)?;
    let list = components
        .iter()
        .map(|n| component(&state, n))
        .collect::<Result<Vec<_>, _>>()?;
    if list.is_empty() {
        return Err(ui_error(UiErrorKind::Config, "Chưa chọn component nào."));
    }
    let client = state.board.gitlab_for_actions()?;
    let plan = plan_batch(&client, &list, &branch, bump, &CancellationToken::new())
        .await
        .map_err(|e| to_ui_error(&e, "GitLab", client.http().timeout()))?;
    Ok(Planned {
        plan_id: state.plans.insert(DeployPlan::Batch(plan.clone())),
        plan,
    })
}

/// Create a confirmed batch (the app's own dialog listed every tag), one component at a time.
#[tauri::command]
pub async fn deploy_create_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    plan_id: String,
) -> Result<Vec<TagResult>, UiError> {
    let DeployPlan::Batch(plan) = take(&state, &plan_id)? else {
        return Err(wrong_plan());
    };
    let client = state.board.gitlab_for_actions()?;
    let results = create_batch(&client, &plan).await;
    for (item, r) in plan.items.iter().zip(&results) {
        (state.log)(&format!(
            "[deploy] tag {} {} -> {}",
            item.project,
            item.tag_name,
            if r.ok { "ok" } else { "failed" }
        ));
        if r.ok {
            watch(&app, client.clone(), item);
        }
    }
    reload_deploy(&state);
    Ok(results)
}

#[tauri::command]
pub async fn deploy_plan_job(
    state: State<'_, AppState>,
    component: String,
    job_id: u64,
    action: JobAction,
) -> Result<Planned<JobPlan>, UiError> {
    let c = self::component(&state, &component)?;
    let client = state.board.gitlab_for_actions()?;
    let plan = plan_job(&client, &c, job_id, action, &CancellationToken::new())
        .await
        .map_err(|e| e.to_ui(&client, &c.project))?;
    Ok(Planned {
        plan_id: state.plans.insert(DeployPlan::Job(plan.clone())),
        plan,
    })
}

/// Version tags of a component, highest first, for "Redeploy an older tag".
#[tauri::command]
pub async fn deploy_tags(
    state: State<'_, AppState>,
    component: String,
) -> Result<Vec<VersionTag>, UiError> {
    let c = self::component(&state, &component)?;
    let client = state.board.gitlab_for_actions()?;
    version_tag_list(&client, &c, &CancellationToken::new())
        .await
        .map_err(|e| {
            to_ui_error(
                &e,
                &format!("GitLab ({})", c.project),
                client.http().timeout(),
            )
        })
}

/// The tag each deploy job last put on its environment, and runs going on now.
#[tauri::command]
pub async fn deploy_env_tags(
    state: State<'_, AppState>,
    component: String,
) -> Result<Vec<EnvDeploy>, UiError> {
    let c = self::component(&state, &component)?;
    let client = state.board.gitlab_for_actions()?;
    env_deploys(&client, &c, &CancellationToken::new())
        .await
        .map_err(|e| {
            to_ui_error(
                &e,
                &format!("GitLab ({})", c.project),
                client.http().timeout(),
            )
        })
}

/// Jobs of a tag's latest pipeline and what a redeploy can do with each; None without a pipeline.
#[tauri::command]
pub async fn deploy_tag_stages(
    state: State<'_, AppState>,
    component: String,
    tag: String,
) -> Result<Option<Vec<DeployStage>>, UiError> {
    let c = self::component(&state, &component)?;
    let client = state.board.gitlab_for_actions()?;
    redeploy_stages(&client, &c, &tag, &CancellationToken::new())
        .await
        .map_err(|e| e.to_ui(&client, &c.project))
}

/// Branches that hold a tag's commit, deploy branches first.
#[tauri::command]
pub async fn deploy_tag_branches(
    state: State<'_, AppState>,
    component: String,
    sha: String,
) -> Result<Vec<String>, UiError> {
    let c = self::component(&state, &component)?;
    let client = state.board.gitlab_for_actions()?;
    let preferred = state.config().deploy.branches;
    tag_branches(&client, &c, &sha, &preferred, &CancellationToken::new())
        .await
        .map_err(|e| {
            to_ui_error(
                &e,
                &format!("GitLab ({})", c.project),
                client.http().timeout(),
            )
        })
}

/// Check that a job of `tag`'s pipeline can be started or run again now.
#[tauri::command]
pub async fn deploy_plan_redeploy(
    state: State<'_, AppState>,
    component: String,
    tag: String,
    job_id: u64,
) -> Result<Planned<JobPlan>, UiError> {
    let c = self::component(&state, &component)?;
    let client = state.board.gitlab_for_actions()?;
    let plan = plan_redeploy(&client, &c, &tag, job_id, &CancellationToken::new())
        .await
        .map_err(|e| e.to_ui(&client, &c.project))?;
    Ok(Planned {
        plan_id: state.plans.insert(DeployPlan::Job(plan.clone())),
        plan,
    })
}

/// Run a planned job after the OS confirmation; false when the user cancelled.
#[tauri::command]
pub async fn deploy_run_job(
    app: AppHandle,
    state: State<'_, AppState>,
    plan_id: String,
) -> Result<bool, UiError> {
    let DeployPlan::Job(plan) = take(&state, &plan_id)? else {
        return Err(wrong_plan());
    };
    let verb = match plan.action {
        JobAction::Play => "Chạy",
        JobAction::Retry => "Chạy lại",
    };
    let (title, verb, text) = if plan.redeploy {
        (
            "Redeploy tag",
            "Redeploy",
            format!(
                "Redeploy {} của {}: chạy lại job {} (stage {})?\nMôi trường đó sẽ quay về phiên bản {}.",
                plan.tag, plan.component, plan.job_name, plan.stage, plan.tag
            ),
        )
    } else {
        (
            "Chạy job deploy",
            verb,
            format!(
                "{verb} job {} (stage {}) của {} ở tag {}?",
                plan.job_name, plan.stage, plan.component, plan.tag
            ),
        )
    };
    // Dev and uat start on the click, and so does a retry; a production job or a redeploy (which
    // rolls an environment back) asks first.
    if job_needs_confirm(&plan) && !confirm(&app, title, text, verb).await? {
        return Ok(false);
    }
    let client = state.board.gitlab_for_actions()?;
    run_planned_job(&client, &plan).await.map_err(|e| {
        to_ui_error(
            &e,
            &format!("GitLab ({})", plan.project),
            client.http().timeout(),
        )
    })?;
    (state.log)(&format!(
        "[deploy] job {} {} ({:?})",
        plan.project, plan.job_id, plan.action
    ));
    reload_deploy(&state);
    watch_ref(
        &app,
        client,
        &plan.component,
        &plan.project,
        &plan.tag,
        true,
        HashMap::new(),
    );
    Ok(true)
}

#[tauri::command]
pub fn deploy_presets_save(state: State<'_, AppState>, presets: Vec<DeployPreset>) -> PatchResult {
    let (result, sources) = state.patch_settings(&json!({ "deploy.presets": presets }));
    if !sources.is_empty() {
        let board = state.board.clone();
        tauri::async_runtime::spawn(async move { board.refresh(&sources).await });
    }
    result
}
