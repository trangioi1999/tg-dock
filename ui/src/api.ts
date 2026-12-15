// Typed wrappers around the Tauri commands. In mock mode (`npm run dev:mock`, tests, or a plain
// browser without Tauri) the same functions answer from `api.mock.ts`.

import { invoke } from "@tauri-apps/api/core";
import type { AgentDetect } from "./bindings/AgentDetect";
import type { AppInfo } from "./bindings/AppInfo";
import type { BoardOption } from "./bindings/BoardOption";
import type { BoardState } from "./bindings/BoardState";
import type { BatchTagPlan } from "./bindings/BatchTagPlan";
import type { Bump } from "./bindings/Bump";
import type { CleanResult } from "./bindings/CleanResult";
import type { DeployPreset } from "./bindings/DeployPreset";
import type { EnvDeploy } from "./bindings/EnvDeploy";
import type { JiraTransition } from "./bindings/JiraTransition";
import type { DateInput } from "./bindings/DateInput";
import type { IssueDates } from "./bindings/IssueDates";
import type { JobAction } from "./bindings/JobAction";
import type { JobPlan } from "./bindings/JobPlan";
import type { VersionTag } from "./bindings/VersionTag";
import type { DeployStage as RedeployStage } from "./bindings/DeployStage";
import type { Planned } from "./bindings/Planned";
import type { TagPlan } from "./bindings/TagPlan";
import type { TagGuess } from "./bindings/TagGuess";
import type { TagResult } from "./bindings/TagResult";
import type { ImportResult } from "./bindings/ImportResult";
import type { ConnectionCheck } from "./bindings/ConnectionCheck";
import type { MrDetail } from "./bindings/MrDetail";
import type { MrQuery } from "./bindings/MrQuery";
import type { MrSearchResult } from "./bindings/MrSearchResult";
import type { PatchResult } from "./bindings/PatchResult";
import type { ProjectOption } from "./bindings/ProjectOption";
import type { SourceCheck } from "./bindings/SourceCheck";
import type { RepoCandidate } from "./bindings/RepoCandidate";
import type { ReviewRun } from "./bindings/ReviewRun";
import type { AgentKind } from "./bindings/AgentKind";
import type { RepoLink } from "./bindings/RepoLink";
import type { RepoStatus } from "./bindings/RepoStatus";
import type { SettingsView } from "./bindings/SettingsView";
import type { SourceId } from "./bindings/SourceId";
import type { ReleaseIssues } from "./bindings/ReleaseIssues";
import type { ReleaseList } from "./bindings/ReleaseList";
import type { DesktopNotice } from "./bindings/DesktopNotice";
import type { UiError } from "./bindings/UiError";
import type { UpdateStatus } from "./bindings/UpdateStatus";
import type { WorklogInput } from "./bindings/WorklogInput";
import type { WorktreeUsage } from "./bindings/WorktreeUsage";

export type TokenSource = "jira" | "gitlab" | "github";

/** Every command, by name: arguments and result. */
export interface Commands {
  board_get: [{}, BoardState];
  board_ensure: [{ sources: SourceId[] }, BoardState];
  board_refresh: [{ sources: SourceId[] }, BoardState];
  settings_get: [{}, SettingsView];
  settings_patch: [{ patch: Record<string, unknown> }, PatchResult];
  token_set: [{ source: TokenSource; token: string }, null];
  token_clear: [{ source: TokenSource }, null];
  connection_test: [{}, ConnectionCheck[]];
  jira_boards: [{}, BoardOption[]];
  jira_transitions: [{ key: string }, JiraTransition[]];
  jira_releases: [{ project: string | null }, ReleaseList];
  jira_release_issues: [{ project: string; versionId: string }, ReleaseIssues];
  jira_transition: [{ key: string; transitionId: string; worklog: WorklogInput | null; dates: DateInput[] | null }, JiraTransition];
  jira_issue_dates: [{ key: string }, IssueDates];
  jira_log_work: [{ key: string; started: string; seconds: number; comment: string | null }, null];
  gitlab_projects: [{ groupIds: string[] }, ProjectOption[]];
  gitlab_check_sources: [{ groupIds: string[]; projectIds: string[] }, SourceCheck[]];
  deploy_detect_prefixes: [{ projects: string[] }, TagGuess[]];
  mr_detail: [{ projectId: number; iid: number }, MrDetail];
  mr_search: [{ query: MrQuery }, MrSearchResult];
  mr_approve: [{ projectId: number; iid: number; sha: string; comment: string | null }, null];
  mr_unapprove: [{ projectId: number; iid: number }, null];
  mr_merge: [{ projectId: number; iid: number; sha: string; squash: boolean; removeSourceBranch: boolean }, null];
  mr_reply: [{ projectId: number; iid: number; discussionId: string; body: string }, null];
  mr_comment: [{ projectId: number; iid: number; body: string }, null];
  mr_resolve: [{ projectId: number; iid: number; discussionId: string }, null];
  mr_open_in_ide: [{ projectId: number; iid: number }, string];
  deploy_plan_tag: [{ component: string; branch: string; bump: Bump }, Planned<TagPlan>];
  deploy_create_tag: [{ planId: string }, TagResult | null];
  deploy_plan_batch: [{ components: string[]; branch: string; bump: Bump }, Planned<BatchTagPlan>];
  deploy_create_batch: [{ planId: string }, TagResult[]];
  deploy_plan_job: [{ component: string; jobId: number; action: JobAction }, Planned<JobPlan>];
  deploy_run_job: [{ planId: string }, boolean];
  deploy_tags: [{ component: string }, VersionTag[]];
  deploy_env_tags: [{ component: string }, EnvDeploy[]];
  deploy_tag_stages: [{ component: string; tag: string }, RedeployStage[] | null];
  deploy_tag_branches: [{ component: string; sha: string }, string[]];
  deploy_plan_redeploy: [{ component: string; tag: string; jobId: number }, Planned<JobPlan>];
  deploy_presets_save: [{ presets: DeployPreset[] }, PatchResult];
  review_runs: [{}, ReviewRun[]];
  review_start: [{ req: { projectId: number; mrIid: number; discussionIds: string[]; agent: AgentKind; model?: string } }, ReviewRun];
  review_approve: [{ runId: string; replyAndResolve: boolean; squash: boolean; message: string | null }, boolean];
  review_redo: [{ runId: string; extra: string }, null];
  review_pause: [{ runId: string }, null];
  review_resume: [{ runId: string }, null];
  review_cancel: [{ runId: string }, null];
  review_dismiss: [{ runId: string }, null];
  config_import_file: [{}, ImportResult | null];
  config_export_file: [{}, string | null];
  pick_folder: [{}, string | null];
  repos_scan: [{ dir: string }, RepoCandidate[]];
  repos_status: [{}, RepoStatus[]];
  repos_set: [{ list: RepoLink[] }, PatchResult];
  agent_detect: [{}, AgentDetect];
  worktrees_usage: [{}, WorktreeUsage];
  worktrees_clean: [{}, CleanResult];
  app_info: [{}, AppInfo];
  open_url: [{ url: string }, null];
  update_status: [{}, UpdateStatus];
  update_check: [{}, UpdateStatus];
  update_install: [{}, null];
  desktop_notices_take: [{}, DesktopNotice[]];
  desktop_notice_act: [{ id: number; button: string | null }, null];
  desktop_notices_more: [{}, null];
  desktop_notices_layout: [{ height: number }, null];
}

export type CommandName = keyof Commands;
export type Args<C extends CommandName> = Commands[C][0];
export type Result<C extends CommandName> = Commands[C][1];

export type Handler = <C extends CommandName>(command: C, args: Args<C>) => Promise<Result<C>>;

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let handler: Handler = (command, args) => invoke(command, args as Record<string, unknown>);

/** Replace the transport (mock mode, tests). */
export function setHandler(next: Handler): void {
  handler = next;
}

/** A thrown command error, normalized to `UiError`. */
export function asUiError(error: unknown): UiError {
  if (error && typeof error === "object" && "kind" in error && "message" in error) return error as UiError;
  return { kind: "http", message: error instanceof Error ? error.message : String(error) };
}

export async function call<C extends CommandName>(command: C, args: Args<C>): Promise<Result<C>> {
  try {
    return await handler(command, args);
  } catch (error) {
    throw asUiError(error);
  }
}

export const api = {
  boardGet: () => call("board_get", {}),
  boardEnsure: (sources: SourceId[]) => call("board_ensure", { sources }),
  boardRefresh: (sources: SourceId[]) => call("board_refresh", { sources }),
  settingsGet: () => call("settings_get", {}),
  settingsPatch: (patch: Record<string, unknown>) => call("settings_patch", { patch }),
  tokenSet: (source: TokenSource, token: string) => call("token_set", { source, token }),
  tokenClear: (source: TokenSource) => call("token_clear", { source }),
  connectionTest: () => call("connection_test", {}),
  jiraBoards: () => call("jira_boards", {}),
  jiraTransitions: (key: string) => call("jira_transitions", { key }),
  jiraReleases: (project: string | null) => call("jira_releases", { project }),
  jiraReleaseIssues: (project: string, versionId: string) => call("jira_release_issues", { project, versionId }),
  jiraTransition: (key: string, transitionId: string, worklog: WorklogInput | null = null, dates: DateInput[] | null = null) => call("jira_transition", { key, transitionId, worklog, dates }),
  jiraIssueDates: (key: string) => call("jira_issue_dates", { key }),
  jiraLogWork: (key: string, started: string, seconds: number, comment: string | null) => call("jira_log_work", { key, started, seconds, comment }),
  gitlabProjects: (groupIds: string[]) => call("gitlab_projects", { groupIds }),
  gitlabCheckSources: (groupIds: string[], projectIds: string[]) => call("gitlab_check_sources", { groupIds, projectIds }),
  deployDetectPrefixes: (projects: string[]) => call("deploy_detect_prefixes", { projects }),
  mrDetail: (projectId: number, iid: number) => call("mr_detail", { projectId, iid }),
  mrSearch: (query: MrQuery) => call("mr_search", { query }),
  mrApprove: (projectId: number, iid: number, sha: string, comment: string | null) => call("mr_approve", { projectId, iid, sha, comment }),
  mrUnapprove: (projectId: number, iid: number) => call("mr_unapprove", { projectId, iid }),
  mrMerge: (projectId: number, iid: number, sha: string, squash: boolean, removeSourceBranch: boolean) => call("mr_merge", { projectId, iid, sha, squash, removeSourceBranch }),
  mrReply: (projectId: number, iid: number, discussionId: string, body: string) => call("mr_reply", { projectId, iid, discussionId, body }),
  mrComment: (projectId: number, iid: number, body: string) => call("mr_comment", { projectId, iid, body }),
  mrResolve: (projectId: number, iid: number, discussionId: string) => call("mr_resolve", { projectId, iid, discussionId }),
  mrOpenInIde: (projectId: number, iid: number) => call("mr_open_in_ide", { projectId, iid }),
  deployPlanTag: (component: string, branch: string, bump: Bump) => call("deploy_plan_tag", { component, branch, bump }),
  deployCreateTag: (planId: string) => call("deploy_create_tag", { planId }),
  deployPlanBatch: (components: string[], branch: string, bump: Bump) => call("deploy_plan_batch", { components, branch, bump }),
  deployCreateBatch: (planId: string) => call("deploy_create_batch", { planId }),
  deployPlanJob: (component: string, jobId: number, action: JobAction) => call("deploy_plan_job", { component, jobId, action }),
  deployRunJob: (planId: string) => call("deploy_run_job", { planId }),
  deployTags: (component: string) => call("deploy_tags", { component }),
  deployEnvTags: (component: string) => call("deploy_env_tags", { component }),
  deployTagStages: (component: string, tag: string) => call("deploy_tag_stages", { component, tag }),
  deployTagBranches: (component: string, sha: string) => call("deploy_tag_branches", { component, sha }),
  deployPlanRedeploy: (component: string, tag: string, jobId: number) => call("deploy_plan_redeploy", { component, tag, jobId }),
  deployPresetsSave: (presets: DeployPreset[]) => call("deploy_presets_save", { presets }),
  reviewRuns: () => call("review_runs", {}),
  reviewStart: (req: Args<"review_start">["req"]) => call("review_start", { req }),
  reviewApprove: (runId: string, replyAndResolve: boolean, squash: boolean, message: string | null) => call("review_approve", { runId, replyAndResolve, squash, message }),
  reviewRedo: (runId: string, extra: string) => call("review_redo", { runId, extra }),
  reviewPause: (runId: string) => call("review_pause", { runId }),
  reviewResume: (runId: string) => call("review_resume", { runId }),
  reviewCancel: (runId: string) => call("review_cancel", { runId }),
  reviewDismiss: (runId: string) => call("review_dismiss", { runId }),
  configImportFile: () => call("config_import_file", {}),
  configExportFile: () => call("config_export_file", {}),
  pickFolder: () => call("pick_folder", {}),
  reposScan: (dir: string) => call("repos_scan", { dir }),
  reposStatus: () => call("repos_status", {}),
  reposSet: (list: RepoLink[]) => call("repos_set", { list }),
  agentDetect: () => call("agent_detect", {}),
  worktreesUsage: () => call("worktrees_usage", {}),
  worktreesClean: () => call("worktrees_clean", {}),
  appInfo: () => call("app_info", {}),
  openUrl: (url: string) => call("open_url", { url }),
  desktopNoticesTake: () => call("desktop_notices_take", {}),
  desktopNoticeAct: (id: number, button: "web" | null) => call("desktop_notice_act", { id, button }),
  desktopNoticesMore: () => call("desktop_notices_more", {}),
  desktopNoticesLayout: (height: number) => call("desktop_notices_layout", { height }),
  updateStatus: () => call("update_status", {}),
  updateCheck: () => call("update_check", {}),
  updateInstall: () => call("update_install", {}),
};
