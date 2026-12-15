// Mock transport for running the UI without Rust: `npm run dev:mock`, tests, screenshots.
// `?mock=empty` starts with an empty config (onboarding); `?mock=slow` delays every load.

import type { Args, CommandName, Handler, Result } from "./api";
import type { BoardState } from "./bindings/BoardState";
import type { Config } from "./bindings/Config";
import type { ReviewRun } from "./bindings/ReviewRun";
import type { UpdateStatus } from "./bindings/UpdateStatus";
import type { SourceId } from "./bindings/SourceId";
import type { SourceState } from "./bindings/SourceState";
import { emitLocal } from "./events";
import type { JiraTransition } from "./bindings/JiraTransition";
import * as fx from "./mock/fixtures";
import { nextTag } from "./lib/deploy";

export interface MockOptions {
  empty?: boolean;
  /** A big backend (`?mock=big`), to check speed: 100 deploy components, 300 CRs, ~300 Jira issues, 60 MRs, 100 watched projects. */
  big?: boolean;
  delayMs?: number;
  /** Only one tool set up (`?setup=jira|gitlab`): the other has no token. */
  setup?: "jira" | "gitlab";
  /** A new version waits (`?update=1`): the update banner and its download. */
  update?: boolean;
}

type Impl = { [C in CommandName]?: (args: Args<C>) => Result<C> | Promise<Result<C>> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setDotted(target: Record<string, unknown>, key: string, value: unknown) {
  const parts = key.split(".");
  let obj = target;
  for (const p of parts.slice(0, -1)) obj = obj[p] as Record<string, unknown>;
  obj[parts[parts.length - 1]] = value;
}

function mockTags(component: string) {
  const c = fx.deployComponents().find((x) => x.name === component || component.startsWith(`${x.name}-`));
  if (!c?.latestVersion) return [];
  const [ma, mi, pa] = c.latestVersion;
  return Array.from({ length: Math.min(pa + 1, 8) }, (_, i) => ({
    tag: `${c.tagPrefix}${ma}.${mi}.${pa - i}`,
    sha: `sha${i}`,
    // Tags TG Dock made say their branch; older ones (here every third) do not.
    branch: i % 3 === 2 ? undefined : i % 2 ? "master" : "develop",
    at: new Date(Date.now() - (i + 1) * 2 * 86_400_000).toISOString(),
  }));
}

export function createMock(options: MockOptions = {}): Handler {
  const delay = options.delayMs ?? 250;
  let config: Config = fx.config();
  let noticesTaken = false;
  const tokens = { jira: !options.empty && options.setup !== "gitlab", gitlab: !options.empty && options.setup !== "jira", github: false };
  if (options.empty) {
    config = { ...config, jira: { ...config.jira, baseUrl: "", email: "" }, sprint: { ...config.sprint, boardId: null }, deploy: { ...config.deploy, components: [] }, repos: [] };
  }
  const full = fx.readyBoard();
  if (options.big) {
    const grow = <T,>(list: T[], n: number, f: (x: T, i: number) => T) => Array.from({ length: n }, (_, i) => f(list[i % list.length], i));
    const deploy = full.deploy.data!;
    deploy.components = grow(deploy.components, 100, (c, i) => ({ ...c, name: `${c.name}-${i}`, project: `${c.project}-${i}` }));
    config = { ...config, deploy: { ...config.deploy, components: deploy.components.map((c) => ({ name: c.name, project: c.project, tagPrefix: c.tagPrefix, icon: c.icon, color: c.color })) } };
    const cr = full.cr.data!;
    cr.items = grow(cr.items, 300, (c, i) => ({ ...c, key: `${c.key.split("-")[0]}-${1000 + i}` }));
    // Tasks: the whole tree copied until it holds about 300 issues.
    const jira = full.jira.data!;
    const base = { issues: { ...jira.issues }, mine: [...jira.mine], tree: [...jira.tree] };
    const copies = Math.ceil(300 / Object.keys(base.issues).length);
    const rename = (k: string, c: number) => `${k}${c}`;
    const copyNode = (n: (typeof base.tree)[number], c: number): (typeof base.tree)[number] => ({ key: rename(n.key, c), children: n.children.map((x) => copyNode(x, c)) });
    for (let c = 1; c < copies; c++) {
      for (const [k, t] of Object.entries(base.issues)) jira.issues[rename(k, c)] = { ...t!, key: rename(k, c), parentKey: t!.parentKey ? rename(t!.parentKey, c) : t!.parentKey };
      jira.mine.push(...base.mine.map((k) => rename(k, c)));
      jira.tree.push(...base.tree.map((n) => copyNode(n, c)));
    }
    // Home and Merge requests: 60 open MRs, 100 watched projects; Review: 40 MRs with LinearB threads.
    const gl = full.gitlab.data!;
    gl.mergeRequests = grow(gl.mergeRequests, 60, (m, i) => ({ ...m, id: 10_000 + i, iid: 500 + i }));
    gl.projects = grow(gl.projects, 100, (p, i) => ({ ...p, project: `${p.project}-${i}` }));
    gl.mrIndex = grow(gl.mrIndex, 2000, (m, i) => ({ ...m, id: 20_000 + i, iid: 900 + i }));
    const mr = full.mr.data!;
    for (const k of ["review", "assigned", "created"] as const) mr[k] = grow(mr[k], 40, (m, i) => ({ ...m, id: 30_000 + i + (k === "review" ? 0 : k === "assigned" ? 100 : 200), iid: 700 + i }));
    const lb = full.linearb.data!;
    lb.items = grow(lb.items, 40, (x, i) => ({ ...x, mr: { ...x.mr, id: 40_000 + i, iid: 800 + i } }));
  }
  const idle = { status: "idle" as const };
  // Start dates set from the "start work" dialog, by issue key.
  const startDates = new Map<string, string>();
  const state: BoardState = { jira: idle, gitlab: idle, mr: idle, linearb: idle, sprint: idle, deploy: idle, cr: idle, context: full.context };
  const loaded = new Set<SourceId>();
  const plans = new Map<string, unknown>();
  let runs: ReviewRun[] = [];
  const timers = new Map<string, ReturnType<typeof setTimeout>[]>();
  const pushRuns = () => emitLocal("runs://update", runs);
  const patchRun = (id: string, patch: Partial<ReviewRun>, line?: string) => {
    runs = runs.map((r) => (r.id === id ? { ...r, ...patch, log: line ? [...r.log, { at: new Date().toISOString(), message: line }] : r.log } : r));
    pushRuns();
  };
  const later = (id: string, ms: number, f: () => void) => {
    const t = setTimeout(f, ms);
    timers.set(id, [...(timers.get(id) ?? []), t]);
  };
  const stopTimers = (id: string) => {
    for (const t of timers.get(id) ?? []) clearTimeout(t);
    timers.delete(id);
  };
  const playAgent = (id: string) => {
    const run = runs.find((r) => r.id === id)!;
    const agent = run.agent === "kiro" ? "kiro-cli" : "Claude Code";
    patchRun(id, { status: "coding", error: undefined, diff: undefined }, `Chạy ${run.agent} (${agent})…`);
    later(id, 900, () => patchRun(id, {}, "Đọc src/refund/partial.ts"));
    later(id, 1700, () => patchRun(id, {}, "> Edit src/refund/partial.ts"));
    later(id, 2500, () => patchRun(id, {}, "> Bash npm test -- refund"));
    later(id, 3300, () =>
      patchRun(
        id,
        { status: "awaiting_approval", diff: fx.agentDiff(), diffStat: " src/refund/partial.ts     | 18 ++++++++++++------\n test/refund/partial.test.ts | 22 ++++++++++++++++++++++\n 2 files changed, 36 insertions(+), 4 deletions(-)", summary: "Bọc phần hoàn tiền trong transaction và khóa đơn bằng getForUpdate. Khi cổng thanh toán lỗi: ghi log, đánh dấu FAILED và ném RefundGatewayError. Thêm 3 test cho hai trường hợp." },
        "Xong sau 9 lượt: đã sửa 2 file, test đạt.",
      ),
    );
  };
  let planSeq = 0;
  const tagPlanOf = (c: ReturnType<typeof fx.deployComponents>[number], branch: string, bump: "patch" | "minor" | "major") => {
    const b = c.branches.find((x) => x.name === branch);
    const plan = {
      component: c.name,
      project: c.project,
      tagPrefix: c.tagPrefix,
      branch,
      sha: b?.sha ?? "",
      shortSha: b?.shortSha ?? "",
      commitTitle: b?.title ?? "",
      previousTag: c.latestTag,
      tagName: nextTag(c, bump),
    };
    plans.set(`plan-${planSeq + 1}`, plan);
    return plan;
  };
  const fakeWatch = (component: string, project: string, tag: string) => {
    const steps = ["pending", "running", "success"] as const;
    steps.forEach((status, i) =>
      setTimeout(() => emitLocal("deploy://watch", { component, project, tag, pipeline: { status, rawStatus: status }, done: status === "success", timedOut: false }), (i + 1) * 1500),
    );
  };

  const onGithub = () => config.gitHost === "github";
  const configured = (s: SourceId) => (s === "jira" || s === "sprint" ? tokens.jira && !!config.jira.baseUrl : s === "mr" && onGithub() ? tokens.github : !onGithub() && tokens.gitlab);
  const set = (source: SourceId, next: SourceState<unknown>) => {
    (state as Record<string, unknown>)[source] = next;
    emitLocal("board://state", { source, state: next as never });
  };

  async function load(sources: SourceId[], force: boolean) {
    await Promise.all(
      sources.map(async (s) => {
        if (!force && loaded.has(s)) return;
        if (!configured(s)) {
          set(s, { status: "unconfigured", missing: [{ id: s === "jira" || s === "sprint" ? "jira.baseUrl" : "gitlab.token", label: s === "jira" || s === "sprint" ? "Base URL của Jira" : "GitLab token", action: s === "jira" || s === "sprint" ? "openSettings" : "setGitLabToken" }] });
          return;
        }
        const prev = state[s] as SourceState<unknown>;
        set(s, { ...prev, status: "loading" });
        await sleep(delay);
        set(s, { ...(full[s] as SourceState<unknown>), updatedAt: new Date().toISOString() });
        loaded.add(s);
      }),
    );
  }

  const NOTES = "## 1.3.0\n\n- Desktop notifications show who asked, the project and a Review button.\n- TG Dock updates itself: this banner.\n- Fixed the sprint report missing sub-tasks.";
  let update: UpdateStatus = options.update
    ? { enabled: true, phase: "available", current: "1.2.1", available: { version: "1.3.0", notes: NOTES, date: "2026-12-14T03:00:00Z" }, downloaded: 0, checkedAt: new Date().toISOString() }
    : { enabled: true, phase: "upToDate", current: "1.2.1", downloaded: 0, checkedAt: new Date().toISOString() };
  const setUpdate = (next: UpdateStatus) => {
    update = next;
    emitLocal("update://state", next);
  };
  const impl: Impl = {
    update_status: () => update,
    // The Windows notification window (?notify): a few cards once, as Rust would queue them.
    desktop_notices_take: () => {
      if (noticesTaken) return [];
      noticesTaken = true;
      const at = new Date().toISOString();
      const earlier = new Date(Date.now() - 2 * 60_000).toISOString();
      return [
        { id: 1, kind: "pipeline-failed", source: "Deploy", title: "Pipeline gateway-v1.4.2 thất bại", body: "Job deploy-dev lỗi ở bước helm upgrade", meta: "dev · gateway", action: "Xem deploy", web: "Mở GitLab", at: earlier },
        { id: 2, kind: "pipeline-manual", source: "Deploy", title: "refund-worker chờ bạn bấm deploy prod", body: "Tag refund-worker-v0.1.29 đã qua UAT", meta: "prod · refund-worker", action: "Mở Deploy", web: null, at: earlier },
        { id: 3, kind: "agent-done", source: "AI agent", title: "AI sửa xong, chờ bạn duyệt", body: "3 comment LinearB trên !482 · 4 file đổi", meta: "Claude Code · 2m 14s", action: "Duyệt diff", web: null, at },
        { id: 4, kind: "review", source: "Merge requests", title: "Phạm Lan cần bạn review", body: "BB-140 Đồng bộ tồn kho theo lô", meta: "!491 · bb/payment-service", action: "Review", web: "Mở GitLab", at },
      ];
    },
    desktop_notice_act: () => null,
    desktop_notices_more: () => null,
    desktop_notices_layout: () => null,
    update_check: async () => {
      setUpdate({ ...update, phase: "checking" });
      await sleep(delay * 3);
      setUpdate({ ...update, phase: update.available ? "available" : "upToDate", checkedAt: new Date().toISOString() });
      return update;
    },
    update_install: async () => {
      const total = 9_400_000;
      for (let done = 0; done <= total; done += 940_000) {
        setUpdate({ ...update, phase: "downloading", downloaded: done, total });
        await sleep(200);
      }
      setUpdate({ ...update, phase: "installing", downloaded: total });
      await sleep(1500);
      // A browser cannot restart: pretend it failed so the banner shows its error state.
      setUpdate({ ...update, phase: "error", error: "Mock mode cannot restart the app." });
      throw { kind: "http", message: "Mock mode cannot restart the app." };
    },
    board_get: () => state,
    board_ensure: async ({ sources }) => (await load(sources, false), state),
    board_refresh: async ({ sources }) => (await load(sources, true), state),
    settings_get: () => ({ config, hasToken: { ...tokens }, setup: { jira: tokens.jira && !!config.jira.baseUrl, gitlab: !onGithub() && tokens.gitlab, github: onGithub() && tokens.github && !!config.github.baseUrl }, configPath: "~/Library/Application Support/dev.tgdock.app/config.json", logPath: "~/Library/Logs/dev.tgdock.app/tg-dock.log" }),
    settings_patch: ({ patch }) => {
      const fieldErrors: Record<string, string> = {};
      for (const [k, v] of Object.entries(patch)) {
        if (k.endsWith(".baseUrl") && typeof v === "string" && v && !/^https?:\/\/[^/]+/.test(v)) {
          fieldErrors[k] = "Base URL phải bắt đầu bằng https://";
          delete patch[k];
        }
      }
      const next = structuredClone(config) as unknown as Record<string, unknown>;
      for (const [k, v] of Object.entries(patch)) setDotted(next, k, v);
      config = next as unknown as Config;
      loaded.clear();
      return { errors: Object.values(fieldErrors), fieldErrors };
    },
    token_set: ({ source }) => ((tokens[source] = true), loaded.clear(), null),
    token_clear: ({ source }) => ((tokens[source] = false), loaded.clear(), null),
    connection_test: async () => {
      await sleep(delay);
      return [
        { target: "jira", ok: tokens.jira && !!config.jira.baseUrl, message: tokens.jira ? "Kết nối được, đăng nhập là Trần Giỏi." : "Chưa cấu hình: Jira token.", elapsedMs: 180 },
        { target: "gitlab", ok: tokens.gitlab, message: tokens.gitlab ? "Kết nối được, đăng nhập là @tgioi." : "Chưa cấu hình: GitLab token.", elapsedMs: 240 },
        { target: "github", ok: tokens.github, message: tokens.github ? "Kết nối được, đăng nhập là @tgioi." : "Chưa cấu hình: GitHub token.", elapsedMs: 220 },
        { target: "board", ok: config.sprint.boardId !== null, message: config.sprint.boardId !== null ? 'Board "BB", sprint đang chạy: Sprint 42.' : "Chưa cấu hình: ID của Jira board.", elapsedMs: 200 },
      ];
    },
    jira_boards: () => [
      { id: 34, name: "BB board", type: "scrum" },
      { id: 12, name: "Payment Kanban", type: "kanban" },
    ],
    jira_releases: async ({ project }) => {
      await sleep(delay);
      const l = fx.releaseList();
      return project && project !== "BB" ? { ...l, project, versions: [] } : l;
    },
    jira_release_issues: async ({ versionId }) => {
      await sleep(delay + 200);
      return fx.releaseIssues(versionId);
    },
    jira_transitions: async ({ key }) => {
      await sleep(delay);
      const cat = (full.jira.data?.issues[key]?.statusCategory ?? "todo") as string;
      const all: JiraTransition[] = [
        { id: "11", name: "To Do", toStatus: "To Do", toCategory: "todo", hasScreen: false },
        { id: "21", name: "Start progress", toStatus: "In Progress", toCategory: "inprogress", hasScreen: false },
        { id: "31", name: "Done", toStatus: "Done", toCategory: "done", hasScreen: true },
      ];
      return all.filter((t) => t.toCategory !== cat);
    },
    jira_issue_dates: async ({ key }) => {
      await sleep(delay);
      // Like Jira Cloud: "Start date" is a custom field, the end is the system "Due date".
      return {
        start: { id: "customfield_10015", name: "Start date", value: startDates.get(key) ?? null },
        end: { id: "duedate", name: "Due date", value: full.jira.data?.issues[key]?.dueDate ?? null },
      };
    },
    jira_transition: async ({ key, transitionId, worklog, dates }) => {
      await sleep(delay);
      const t = (await impl.jira_transitions!({ key })).find((x) => x.id === transitionId);
      if (!t) throw { kind: "conflict", message: `${key} không còn chuyển được sang trạng thái này. Tải lại rồi thử lại.` };
      for (const d of dates ?? []) {
        if (d.field === "duedate" && full.jira.data?.issues[key]) full.jira.data.issues[key] = { ...full.jira.data.issues[key]!, dueDate: d.value ?? undefined };
        else if (d.value) startDates.set(key, d.value);
        else startDates.delete(key);
      }
      // Like workflows whose Done screen asks for the time spent.
      if (t.toCategory === "done" && t.hasScreen && !worklog) throw { kind: "http", status: 400, message: "Jira trả về lỗi 400. Chi tiết: Time Spent is required." };
      const issues = full.jira.data?.issues;
      if (worklog && issues?.[key]) issues[key].timeSpentSeconds = (issues[key].timeSpentSeconds ?? 0) + worklog.seconds;
      if (issues?.[key]) issues[key] = { ...issues[key], status: t.toStatus, statusCategory: t.toCategory };
      loaded.delete("jira");
      void load(["jira"], true);
      return t;
    },
    jira_log_work: async ({ key, started, seconds, comment }) => {
      await sleep(delay);
      const issue = full.jira.data?.issues[key];
      if (!issue) throw { kind: "http", message: `Không tìm thấy ${key}` };
      issue.timeSpentSeconds = (issue.timeSpentSeconds ?? 0) + seconds;
      const day = full.sprint.data?.days.find((d) => d.date === started.slice(0, 10));
      if (day) {
        const hours = seconds / 3600;
        day.hours += hours;
        day.entries = [...day.entries, { issueKey: key, issueTitle: issue.title, hours, comment: comment ?? undefined, startedAt: started, url: issue.url }];
      }
      for (const s of ["jira", "sprint"] as const) loaded.delete(s);
      void load(["jira", "sprint"], true);
      return null;
    },
    // A top-level group the user is not a member of, and anything with "gone" in it, can't be read.
    gitlab_check_sources: async ({ groupIds, projectIds }) => {
      await sleep(delay);
      const bad = (id: string) => id === "ocb" || id.includes("gone");
      const check = (id: string, group: boolean) =>
        bad(id) ? { id, group, error: { kind: "notFound" as const, message: `GitLab không thấy ${group ? "group" : "project"} "${id}" (404): sai tên, hoặc bạn không phải thành viên.` } } : { id, group };
      return [...groupIds.map((g) => check(g, true)), ...projectIds.map((p) => check(p, false))];
    },
    gitlab_projects: () => [
      { path: "bb/payment-gateway", name: "payment-gateway" },
      { path: "bb/payment-service", name: "payment-service" },
      { path: "bb/refund-worker", name: "refund-worker" },
    ],
    deploy_detect_prefixes: async ({ projects }) => {
      await sleep(delay);
      const one = (prefix: string, latest: string, count = 12) => ({ prefix, latest, count });
      return projects.map((project) => {
        const last = project.split("/").pop() ?? project;
        if (last === "inventory") return { project, prefix: "", latest: "2.14.0", prefixes: [one("", "2.14.0")] };
        if (last.includes("worker")) return { project, prefixes: [] };
        // A repo holding several apps, each tagged with its own prefix.
        if (last === "payment-service") {
          const prefixes = [one("payment-v", "payment-v0.2.10", 30), one("refund-v", "refund-v1.4.2", 14), one("wallet-v", "wallet-v0.9.0", 6)];
          return { project, prefix: "payment-v", latest: "payment-v0.2.10", prefixes };
        }
        const name = last.replace(/[-_](service|svc|app|api)$/i, "");
        const latest = `${name}-v1.${last.length}.0`;
        return { project, prefix: `${name}-v`, latest, prefixes: [one(`${name}-v`, latest)] };
      });
    },
    config_import_file: async () => {
      await sleep(delay);
      config = { ...config, jira: { ...config.jira, baseUrl: "https://acme.atlassian.net", email: "gioi@acme.vn" } };
      return { imported: ["config.json"], files: ["~/Downloads/config.json"], errors: [] };
    },
    config_export_file: async () => {
      await sleep(delay);
      return "~/Downloads/tg-dock-config.json";
    },
    pick_folder: () => "~/code",
    repos_scan: async () => {
      await sleep(delay);
      return [
        { path: "~/code/payment-service", remote: "git@gitlab.acme.vn:bb/payment-service.git", project: "bb/payment-service", known: true },
        { path: "~/code/inventory", remote: "git@gitlab.acme.vn:bb/inventory.git", project: "bb/inventory", known: true },
        { path: "~/code/refund-worker", remote: "git@gitlab.acme.vn:bb/refund-worker.git", project: "bb/refund-worker", known: false },
        { path: "~/code/notes", remote: undefined, project: undefined, known: false },
        { path: "~/code/dotfiles", remote: "git@github.com:me/dotfiles.git", project: "me/dotfiles", known: false },
      ];
    },
    repos_status: () =>
      config.repos.map((r) => ({ path: r.path, project: r.project, state: r.path.includes("old") ? ("missing" as const) : ("ok" as const), actual: undefined })),
    repos_set: ({ list }) => {
      config = { ...config, repos: list };
      return { errors: [], fieldErrors: {} };
    },
    agent_detect: async () => {
      await sleep(delay);
      return {
        claude: { command: config.agent.claude.command, path: "/Users/me/.local/bin/claude", version: "2.1.4 (Claude Code)", error: undefined },
        kiro: { command: config.agent.kiro.command, path: undefined, version: undefined, error: "Không tìm thấy lệnh kiro-cli trong PATH hay các thư mục cài đặt thường gặp." },
      };
    },
    worktrees_usage: () => ({ root: config.review.worktreeRoot, count: 3, bytes: 412_000_000 }),
    worktrees_clean: async () => (await sleep(delay), { removed: 3, kept: 0, freedBytes: 412_000_000, errors: [] }),
    app_info: () => ({ version: "1.2.1", os: "macos", configPath: "config.json", logPath: "tg-dock.log" }),
    review_runs: () => runs,
    review_start: async ({ req }) => {
      await sleep(delay);
      if (runs.some((r) => r.projectId === req.projectId && r.mrIid === req.mrIid && !["done", "failed", "cancelled"].includes(r.status)))
        throw { kind: "conflict", message: "MR này đang có một phiên AI sửa. Duyệt hoặc hủy phiên đó trước." };
      const item = fx.linearbData().items.find((i) => i.mr.projectId === req.projectId && i.mr.iid === req.mrIid);
      const id = Math.random().toString(16).slice(2, 10);
      const run: ReviewRun = {
        id,
        status: "preparing",
        agent: req.agent,
        model: req.model,
        projectId: req.projectId,
        mrIid: req.mrIid,
        discussionIds: req.discussionIds,
        mrReference: item?.mr.reference,
        mrTitle: item?.mr.title,
        mrUrl: item?.mr.url,
        sourceBranch: item?.mr.sourceBranch,
        targetBranch: item?.mr.targetBranch,
        jiraKey: item ? (item.mr.title.match(/[A-Z][A-Z0-9]+-\d+/)?.[0] ?? undefined) : undefined,
        worktreePath: `~/.tg-dock/worktrees/bb-payment-service/lb-${req.mrIid}-${id}`,
        log: [{ at: new Date().toISOString(), message: "Đọc MR và comment…" }],
        resolvedIds: [],
        createdAt: new Date().toISOString(),
      };
      runs = [...runs.filter((r) => !(r.projectId === req.projectId && r.mrIid === req.mrIid)), run];
      pushRuns();
      later(id, 500, () => patchRun(id, {}, `Tạo worktree ${run.worktreePath} từ origin/${run.sourceBranch}`));
      later(id, 900, () => playAgent(id));
      return run;
    },
    review_approve: async ({ runId, replyAndResolve, squash }) => {
      const run = runs.find((r) => r.id === runId);
      if (!run || run.status !== "awaiting_approval") throw { kind: "conflict", message: "Phiên này không ở bước chờ duyệt." };
      patchRun(runId, { status: "pushing" });
      await sleep(900);
      patchRun(runId, { commitSha: "9f3a1c2" }, squash ? "Đã gộp 3 commit + bản sửa thành 9f3a1c2 và force push." : `Đã push 9f3a1c2 lên ${run.sourceBranch}.`);
      if (replyAndResolve) patchRun(runId, { resolvedIds: run.discussionIds }, `Đã trả lời và resolve ${run.discussionIds.length} comment.`);
      patchRun(runId, { status: "done", worktreePath: undefined });
      return true;
    },
    review_redo: async ({ runId }) => {
      await sleep(delay);
      patchRun(runId, {}, "Chạy lại với hướng dẫn thêm…");
      playAgent(runId);
      return null;
    },
    review_pause: ({ runId }) => {
      stopTimers(runId);
      patchRun(runId, { status: "paused" }, "Đã tạm dừng. Thay đổi đang làm dở vẫn giữ trong worktree.");
      return null;
    },
    review_resume: ({ runId }) => {
      patchRun(runId, {}, "Tiếp tục…");
      playAgent(runId);
      return null;
    },
    review_cancel: ({ runId }) => {
      stopTimers(runId);
      patchRun(runId, { status: "cancelled", worktreePath: undefined }, "Đã hủy và xóa worktree.");
      return null;
    },
    review_dismiss: ({ runId }) => {
      runs = runs.filter((r) => r.id !== runId);
      pushRuns();
      return null;
    },
    deploy_plan_tag: async ({ component, branch, bump }) => {
      await sleep(delay);
      const c = fx.deployComponents().find((x) => x.name === component || component.startsWith(`${x.name}-`));
      if (!c) throw { kind: "config", message: `Không có component "${component}".` };
      return { planId: `plan-${++planSeq}`, plan: tagPlanOf(c, branch, bump) };
    },
    deploy_create_tag: async ({ planId }) => {
      await sleep(delay);
      const plan = plans.get(planId) as ReturnType<typeof tagPlanOf> | undefined;
      if (!plan) throw { kind: "conflict", message: "Kế hoạch này không còn. Hãy làm lại." };
      plans.delete(planId);
      fakeWatch(plan.component, plan.project, plan.tagName);
      return { component: plan.component, tagName: plan.tagName, ok: true };
    },
    deploy_plan_batch: async ({ components, branch, bump }) => {
      await sleep(delay);
      const all = fx.deployComponents().filter((c) => components.includes(c.name));
      const items = all.filter((c) => (c.ahead.find((a) => a.branch === branch)?.commits ?? 0) > 0).map((c) => tagPlanOf(c, branch, bump));
      const skipped = all.filter((c) => !items.some((i) => i.component === c.name)).map((c) => ({ component: c.name, reason: "Không có commit mới so với tag mới nhất." }));
      const plan = { branch, bump, items, skipped };
      const planId = `plan-${++planSeq}`;
      plans.set(planId, plan);
      return { planId, plan };
    },
    deploy_create_batch: async ({ planId }) => {
      const plan = plans.get(planId) as { items: ReturnType<typeof tagPlanOf>[] } | undefined;
      if (!plan) throw { kind: "conflict", message: "Kế hoạch này không còn. Hãy làm lại." };
      plans.delete(planId);
      const out = [];
      for (const [i, item] of plan.items.entries()) {
        await sleep(delay);
        const ok = i !== 1 || plan.items.length < 3;
        if (ok) fakeWatch(item.component, item.project, item.tagName);
        out.push({ component: item.component, tagName: item.tagName, ok, error: ok ? undefined : { kind: "conflict" as const, message: `Nhánh ${item.branch} vừa có commit mới; chưa tạo ${item.tagName}.` } });
      }
      return out;
    },
    deploy_plan_job: async ({ component, jobId, action }) => {
      await sleep(delay);
      const c = fx.deployComponents().find((x) => x.name === component)!;
      const stage = c.stages?.find((st) => st.jobs.some((j) => j.id === jobId));
      const job = stage?.jobs.find((j) => j.id === jobId);
      if (!stage || !job) throw { kind: "conflict", message: "Job không còn trong pipeline mới nhất. Hãy làm mới." };
      const plan = { component, project: c.project, tag: c.latestTag ?? "", jobId, jobName: job.name, stage: stage.name, action, redeploy: false };
      const planId = `plan-${++planSeq}`;
      plans.set(planId, plan);
      return { planId, plan };
    },
    deploy_tags: async ({ component }) => {
      await sleep(delay);
      return mockTags(component);
    },
    deploy_env_tags: async ({ component }) => {
      await sleep(delay * 2);
      const tags = mockTags(component);
      if (!tags.length) return [];
      const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
      // dev runs the latest tag and is getting… nothing new; uat is two tags behind; prod one more.
      return [
        { job: "deploy-dev", stage: "deploy dev", tag: tags[0].tag, finishedAt: at(1) },
        { job: "deploy-uat", stage: "deploy UAT", tag: tags[Math.min(2, tags.length - 1)].tag, finishedAt: at(50), deploying: tags.length > 1 ? tags[1].tag : undefined },
        ...(tags.length > 3 ? [{ job: "deploy-prod", stage: "deploy prod", tag: tags[3].tag, finishedAt: at(120) }] : []),
      ];
    },
    deploy_tag_branches: async () => {
      await sleep(delay);
      return ["develop", "master", "uat", "release/1.4"];
    },
    deploy_tag_stages: async ({ component }) => {
      await sleep(delay);
      const c = fx.deployComponents().find((x) => x.name === component || component.startsWith(`${x.name}-`));
      const finished = (j: { rawStatus: string }) => (j.rawStatus === "manual" ? ("play" as const) : ["success", "failed", "canceled"].includes(j.rawStatus) ? ("retry" as const) : undefined);
      // An older tag: its pipeline finished; the last stage was never started.
      return (c?.stages ?? []).map((s, i, all) => ({
        ...s,
        status: i === all.length - 1 ? ("manual" as const) : ("success" as const),
        jobs: s.jobs.map((j) => {
          const rawStatus = i === all.length - 1 ? "manual" : "success";
          return { ...j, rawStatus, status: rawStatus as typeof j.status, action: finished({ rawStatus }) };
        }),
      }));
    },
    deploy_plan_redeploy: async ({ component, tag, jobId }) => {
      await sleep(delay);
      const c = fx.deployComponents().find((x) => x.name === component || component.startsWith(`${x.name}-`))!;
      const stage = c.stages?.find((st) => st.jobs.some((j) => j.id === jobId));
      const job = stage?.jobs.find((j) => j.id === jobId);
      if (!stage || !job) throw { kind: "conflict", message: "Job không còn trong pipeline của tag này. Hãy làm mới." };
      const plan = { component, project: c.project, tag, jobId, jobName: job.name, stage: stage.name, action: "retry" as const, redeploy: true };
      const planId = `plan-${++planSeq}`;
      plans.set(planId, plan);
      return { planId, plan };
    },
    deploy_run_job: async ({ planId }) => {
      await sleep(delay);
      if (!plans.delete(planId)) throw { kind: "conflict", message: "Kế hoạch này không còn. Hãy làm lại." };
      return true;
    },
    deploy_presets_save: ({ presets }) => {
      config = { ...config, deploy: { ...config.deploy, presets } };
      return { errors: [], fieldErrors: {} };
    },
    mr_detail: async ({ projectId, iid }) => {
      await sleep(delay);
      const lists = (state.mr.data ?? fx.mrLists()) as ReturnType<typeof fx.mrLists>;
      const mr = [...lists.review, ...lists.assigned, ...lists.created, ...fx.mrHistory()].find((m) => m.projectId === projectId && m.iid === iid);
      if (!mr) throw { kind: "notFound", message: "Không thấy MR." };
      return fx.mrDetail(mr);
    },
    mr_search: async ({ query }) => {
      await sleep(delay);
      const lists = (state.mr.data ?? fx.mrLists()) as ReturnType<typeof fx.mrLists>;
      const all = [...fx.mrHistory(), ...lists.review, ...lists.assigned, ...lists.created];
      const seen = new Set<string>();
      const text = query.search.trim().toLowerCase();
      const items = all
        .filter((m) => !seen.has(`${m.projectId}:${m.iid}`) && seen.add(`${m.projectId}:${m.iid}`))
        .filter((m) => query.state === "all" || m.state === query.state)
        .filter((m) => query.who === "everyone" || (query.who === "mine" ? m.author?.username === "tgioi" : m.reviewers.some((r) => r.username === "tgioi")))
        .filter((m) => !text || (text.startsWith("!") ? `!${m.iid}` === text : m.title.toLowerCase().includes(text)))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return { items: query.page > 1 ? [] : items, more: false, skipped: [] };
    },
    mr_approve: async ({ projectId, iid }) => {
      await sleep(delay);
      const lists = state.mr.data;
      if (lists) {
        const me = { username: lists.me, name: "Trần Giỏi" };
        const patch = (m: (typeof lists.review)[number]) =>
          m.projectId === projectId && m.iid === iid ? { ...m, approvedByMe: true, approvals: { ...m.approvals, approvedBy: [...m.approvals.approvedBy, me], left: Math.max(0, (m.approvals.left ?? 1) - 1) } } : m;
        set("mr", { ...state.mr, data: { ...lists, review: lists.review.map(patch), assigned: lists.assigned.map(patch), created: lists.created.map(patch) } });
      }
      return null;
    },
    mr_unapprove: async ({ projectId, iid }) => {
      await sleep(delay);
      const lists = state.mr.data;
      if (lists) {
        const patch = (m: (typeof lists.review)[number]) =>
          m.projectId === projectId && m.iid === iid ? { ...m, approvedByMe: false, approvals: { ...m.approvals, approvedBy: m.approvals.approvedBy.filter((u) => u.username !== lists.me), left: (m.approvals.left ?? 0) + 1 } } : m;
        set("mr", { ...state.mr, data: { ...lists, review: lists.review.map(patch), assigned: lists.assigned.map(patch), created: lists.created.map(patch) } });
      }
      return null;
    },
    mr_merge: async ({ projectId, iid }) => {
      await sleep(delay);
      const lists = state.mr.data;
      if (lists) {
        const keep = (m: (typeof lists.review)[number]) => !(m.projectId === projectId && m.iid === iid);
        set("mr", { ...state.mr, data: { ...lists, review: lists.review.filter(keep), assigned: lists.assigned.filter(keep), created: lists.created.filter(keep) } });
      }
      return null;
    },
    mr_reply: async () => (await sleep(delay), null),
    mr_comment: async () => (await sleep(delay), null),
    mr_resolve: async () => (await sleep(delay), null),
    mr_open_in_ide: async ({ iid }) => (await sleep(delay), `~/.tg-dock/worktrees/bb-payment-service/mr-${iid}`),
    open_url: ({ url }) => {
      window.open(url, "_blank", "noopener");
      return null;
    },
  };

  return async (command, args) => {
    const fn = impl[command] as ((a: typeof args) => unknown) | undefined;
    if (!fn) throw { kind: "http", message: `Lệnh ${command} chưa có trong chế độ xem thử.` };
    return (await fn(args)) as never;
  };
}
