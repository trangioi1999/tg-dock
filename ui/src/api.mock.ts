// Mock transport for running the UI without Rust: `npm run dev:mock`, tests, screenshots.
// `?mock=empty` starts with an empty config (onboarding); `?mock=slow` delays every load.

import type { Args, CommandName, Handler, Result } from "./api";
import type { BoardState } from "./bindings/BoardState";
import type { Config } from "./bindings/Config";
import type { SourceId } from "./bindings/SourceId";
import type { SourceState } from "./bindings/SourceState";
import { emitLocal } from "./events";
import * as fx from "./mock/fixtures";

export interface MockOptions {
  empty?: boolean;
  delayMs?: number;
}

type Impl = { [C in CommandName]?: (args: Args<C>) => Result<C> | Promise<Result<C>> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setDotted(target: Record<string, unknown>, key: string, value: unknown) {
  const parts = key.split(".");
  let obj = target;
  for (const p of parts.slice(0, -1)) obj = obj[p] as Record<string, unknown>;
  obj[parts[parts.length - 1]] = value;
}

export function createMock(options: MockOptions = {}): Handler {
  const delay = options.delayMs ?? 250;
  let config: Config = fx.config();
  const tokens = { jira: !options.empty, gitlab: !options.empty };
  if (options.empty) {
    config = { ...config, jira: { ...config.jira, baseUrl: "", email: "" }, sprint: { ...config.sprint, boardId: null }, deploy: { ...config.deploy, components: [] }, repos: [] };
  }
  const full = fx.readyBoard();
  const idle = { status: "idle" as const };
  const state: BoardState = { jira: idle, gitlab: idle, mr: idle, linearb: idle, sprint: idle, deploy: idle, context: full.context };
  const loaded = new Set<SourceId>();

  const configured = (s: SourceId) => (s === "jira" || s === "sprint" ? tokens.jira && !!config.jira.baseUrl : tokens.gitlab);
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

  const impl: Impl = {
    board_get: () => state,
    board_ensure: async ({ sources }) => (await load(sources, false), state),
    board_refresh: async ({ sources }) => (await load(sources, true), state),
    settings_get: () => ({ config, hasToken: { ...tokens }, configPath: "~/Library/Application Support/dev.tgdock.app/config.json", logPath: "~/Library/Logs/dev.tgdock.app/tg-dock.log" }),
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
        { target: "jira", ok: tokens.jira && !!config.jira.baseUrl, message: tokens.jira ? "Kết nối được, đăng nhập là Trần Giới." : "Chưa cấu hình: Jira token.", elapsedMs: 180 },
        { target: "gitlab", ok: tokens.gitlab, message: tokens.gitlab ? "Kết nối được, đăng nhập là @tgioi." : "Chưa cấu hình: GitLab token.", elapsedMs: 240 },
        { target: "board", ok: config.sprint.boardId !== null, message: config.sprint.boardId !== null ? 'Board "BB", sprint đang chạy: Sprint 42.' : "Chưa cấu hình: ID của Jira board.", elapsedMs: 200 },
      ];
    },
    jira_boards: () => [
      { id: 34, name: "BB board", type: "scrum" },
      { id: 12, name: "Payment Kanban", type: "kanban" },
    ],
    gitlab_projects: () => [
      { path: "bb/payment-gateway", name: "payment-gateway" },
      { path: "bb/payment-service", name: "payment-service" },
      { path: "bb/refund-worker", name: "refund-worker" },
    ],
    import_taskpilot: async () => {
      await sleep(delay);
      config = { ...config, jira: { ...config.jira, baseUrl: "https://acme.atlassian.net", email: "gioi@acme.vn" }, gitlab: { ...config.gitlab, groupIds: ["bb"] } };
      return { imported: ["jira.baseUrl", "jira.email", "gitlab.groupIds"], files: ["~/Library/Application Support/Code/User/settings.json"], errors: [] };
    },
    pick_folder: () => "~/code",
    repos_scan: async () => {
      await sleep(delay);
      return [
        { path: "~/code/payment-service", remote: "git@gitlab.acme.vn:bb/payment-service.git", project: "bb/payment-service", known: true },
        { path: "~/code/inventory", remote: "git@gitlab.acme.vn:bb/inventory.git", project: "bb/inventory", known: true },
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
    app_info: () => ({ version: "0.1.0", os: "macos", configPath: "config.json", logPath: "tg-dock.log" }),
    mr_detail: async ({ projectId, iid }) => {
      await sleep(delay);
      const lists = (state.mr.data ?? fx.mrLists()) as ReturnType<typeof fx.mrLists>;
      const mr = [...lists.review, ...lists.assigned, ...lists.created].find((m) => m.projectId === projectId && m.iid === iid);
      if (!mr) throw { kind: "notFound", message: "Không thấy MR." };
      return fx.mrDetail(mr);
    },
    mr_approve: async ({ projectId, iid }) => {
      await sleep(delay);
      const lists = state.mr.data;
      if (lists) {
        const me = { username: lists.me, name: "Trần Giới" };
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
