// Sample data shaped like design/canvas (a payment team in sprint 42). Dates are relative to now.

import type { BoardState } from "../bindings/BoardState";
import type { Config } from "../bindings/Config";
import type { StatusCategory } from "../bindings/StatusCategory";
import type { CrData } from "../bindings/CrData";
import type { CrMr } from "../bindings/CrMr";
import type { DeployComponent } from "../bindings/DeployComponent";
import type { DeployStage } from "../bindings/DeployStage";
import type { JiraData } from "../bindings/JiraData";
import type { LinearbData } from "../bindings/LinearbData";
import type { MergeRequestItem } from "../bindings/MergeRequestItem";
import type { MergeRequestLists } from "../bindings/MergeRequestLists";
import type { MrDetail } from "../bindings/MrDetail";
import type { ReviewThread } from "../bindings/ReviewThread";
import type { SprintDay } from "../bindings/SprintDay";
import type { SprintReport } from "../bindings/SprintReport";
import type { TaskItem } from "../bindings/TaskItem";
import type { GitLabData } from "../bindings/GitLabData";
import type { ReleaseIssue } from "../bindings/ReleaseIssue";
import type { ReleaseIssues } from "../bindings/ReleaseIssues";
import type { ReleaseList } from "../bindings/ReleaseList";
import type { ReleaseVersion } from "../bindings/ReleaseVersion";

const DAY = 86_400_000;
export const now = () => Date.now();
const iso = (msAgo: number) => new Date(now() - msAgo).toISOString();
const dateKey = (offsetDays: number) => {
  const d = new Date(now() + offsetDays * DAY);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export const JIRA = "https://acme.atlassian.net";
export const GITLAB = "https://gitlab.acme.vn";

function task(key: string, title: string, extra: Partial<TaskItem>): TaskItem {
  return {
    source: "jira",
    key,
    title,
    status: "To Do",
    statusCategory: "todo",
    level: "standard",
    updatedAt: iso(3_600_000),
    url: `${JIRA}/browse/${key}`,
    ...extra,
  };
}

const h = (hours: number) => hours * 3600;

export function jiraData(): JiraData {
  const issues: TaskItem[] = [
    task("PAY-400", "Hoàn tiền cho đơn hàng", { level: "epic", type: "Epic", status: "In Progress", statusCategory: "inprogress", timeSpentSeconds: h(18.5), originalEstimateSeconds: h(40) }),
    task("PAY-410", "Khách hủy đơn sau khi đã giao", { type: "Story", parentKey: "PAY-400", status: "In Progress", statusCategory: "inprogress", timeSpentSeconds: h(12), originalEstimateSeconds: h(24) }),
    task("PAY-415", "API hoàn tiền một phần", { level: "subtask", type: "Sub-task", parentKey: "PAY-410", status: "In Progress", statusCategory: "inprogress", dueDate: dateKey(-1), timeSpentSeconds: h(6), originalEstimateSeconds: h(8), assignee: "Trần Giỏi" }),
    task("PAY-416", "Ghi log giao dịch hoàn tiền", { level: "subtask", type: "Sub-task", parentKey: "PAY-410", dueDate: dateKey(0), timeSpentSeconds: 0, originalEstimateSeconds: h(4), assignee: "Trần Giỏi" }),
    task("PAY-414", "Kiểm tra số tiền hoàn tối đa", { level: "subtask", type: "Sub-task", parentKey: "PAY-410", status: "In Review", statusCategory: "inprogress", timeSpentSeconds: h(6), originalEstimateSeconds: h(6), assignee: "Trần Giỏi" }),
    task("PAY-411", "Hoàn tiền qua ví điện tử", { type: "Story", parentKey: "PAY-400", timeSpentSeconds: h(6.5), originalEstimateSeconds: h(16) }),
    task("PAY-418", "Thông báo hoàn tiền qua email", { level: "subtask", type: "Sub-task", parentKey: "PAY-411", timeSpentSeconds: h(1), originalEstimateSeconds: h(4), assignee: "Trần Giỏi" }),
    task("BB-120", "Đồng bộ tồn kho giữa các kho", { level: "epic", type: "Epic", timeSpentSeconds: h(9), originalEstimateSeconds: h(32) }),
    task("BB-131", "Job đối soát tồn kho mỗi đêm", { type: "Task", parentKey: "BB-120", status: "Done", statusCategory: "done", timeSpentSeconds: h(9), originalEstimateSeconds: h(8), assignee: "Trần Giỏi" }),
  ];
  return {
    issues: Object.fromEntries(issues.map((t) => [t.key, t])),
    mine: ["PAY-415", "PAY-416", "PAY-414", "PAY-418", "BB-131"],
    tree: [
      { key: "PAY-400", children: [{ key: "PAY-410", children: [{ key: "PAY-415", children: [] }, { key: "PAY-416", children: [] }, { key: "PAY-414", children: [] }] }, { key: "PAY-411", children: [{ key: "PAY-418", children: [] }] }] },
      { key: "BB-120", children: [{ key: "BB-131", children: [] }] },
    ],
  };
}

const user = (username: string, name: string) => ({ username, name });

function mr(iid: number, title: string, extra: Partial<MergeRequestItem>): MergeRequestItem {
  return {
    source: "gitlab",
    id: 9000 + iid,
    iid,
    projectId: 12,
    reference: `bb/payment-service!${iid}`,
    title,
    draft: false,
    sourceBranch: `feature/${title.split(" ")[0]}`,
    targetBranch: "develop",
    roles: ["author"],
    updatedAt: iso(20 * 60_000),
    url: `${GITLAB}/bb/payment-service/-/merge_requests/${iid}`,
    approvedByMe: false,
    approvals: { approvedBy: [], required: 2, left: 2 },
    reviewers: [user("quanghuy", "Quang Huy")],
    unresolvedThreads: 0,
    linearbOpen: 0,
    headSha: `a1c9e2f${iid}`,
    author: user("tgioi", "Trần Giỏi"),
    userNotesCount: 0,
    recentComments: [],
    state: "opened",
    squash: false,
    removeSourceBranch: true,
    ...extra,
  };
}

/** MRs for the "All MRs" tab: merged, closed and other people's. */
export function mrHistory(): MergeRequestItem[] {
  const lan = user("lanpt", "Phạm Lan");
  const huy = user("quanghuy", "Quang Huy");
  return [
    mr(18, "BB-1860 Payment retry on timeout", { roles: [], author: huy, state: "opened", reviewers: [lan], updatedAt: iso(3 * 3_600_000) }),
    mr(17, "BB-1855 Round shipping fee after surcharge", { state: "merged", mergedAt: iso(26 * 3_600_000), mergedBy: huy, updatedAt: iso(26 * 3_600_000) }),
    mr(16, "BB-1830 Refund partial amount", { roles: [], author: lan, state: "merged", mergedAt: iso(50 * 3_600_000), mergedBy: user("tgioi", "Trần Giỏi"), updatedAt: iso(50 * 3_600_000) }),
    mr(15, "BB-1821 Old checkout flow", { roles: [], author: huy, state: "closed", updatedAt: iso(80 * 3_600_000) }),
    mr(14, "BB-1800 Fee rules table", { state: "merged", mergedAt: iso(120 * 3_600_000), mergedBy: lan, updatedAt: iso(120 * 3_600_000) }),
  ];
}

export function mrLists(): MergeRequestLists {
  return {
    me: "tgioi",
    meUser: { username: "tgioi", name: "Trần Giỏi" },
    review: [
      mr(491, "BB-140 Đồng bộ tồn kho theo lô", { roles: ["reviewer"], author: user("lanpt", "Phạm Lan"), reviewers: [user("tgioi", "Trần Giỏi")], pipeline: { status: "success", rawStatus: "success" }, approvals: { approvedBy: [user("minhnv", "Nguyễn Minh")], required: 2, left: 1 }, unresolvedThreads: 2, projectId: 14, reference: "bb/inventory!491", sourceBranch: "feature/BB-140-batch-sync" }),
      mr(488, "PAY-402 Đổi tên bảng refund_log", { roles: ["reviewer", "assignee"], author: user("quanghuy", "Quang Huy"), reviewers: [user("tgioi", "Trần Giỏi")], pipeline: { status: "running", rawStatus: "running" }, updatedAt: iso(2 * 3_600_000) }),
      mr(470, "PAY-400 Gộp nhánh CR hoàn tiền", { roles: ["reviewer"], author: user("quanghuy", "Quang Huy"), reviewers: [user("tgioi", "Trần Giỏi")], approvedByMe: true, approvals: { approvedBy: [user("tgioi", "Trần Giỏi")], required: 2, left: 1 }, pipeline: { status: "failed", rawStatus: "failed" }, sourceBranch: "cr/PAY-400", updatedAt: iso(DAY) }),
    ],
    assigned: [mr(479, "PAY-414 Kiểm tra số tiền hoàn tối đa", { roles: ["assignee"], pipeline: { status: "running", rawStatus: "running" }, sourceBranch: "feature/PAY-414-max-refund", targetBranch: "cr/PAY-400" })],
    // ?nomr in the mock URL shows Home with no MRs of your own.
    created: typeof location !== "undefined" && location.search.includes("nomr") ? [] : [
      mr(482, "PAY-415 API hoàn tiền một phần", { pipeline: { status: "success", rawStatus: "success" }, linearbOpen: 3, sourceBranch: "feature/PAY-415-partial-refund", targetBranch: "cr/PAY-400", approvals: { approvedBy: [user("quanghuy", "Quang Huy")], required: 2, left: 1 } }),
      mr(476, "BB-131 Job đối soát tồn kho", { draft: true, projectId: 14, reference: "bb/inventory!476", pipeline: { status: "manual", rawStatus: "manual" }, updatedAt: iso(3 * DAY) }),
    ],
  };
}

export function gitlabData(): GitLabData {
  const lists = mrLists();
  return {
    mergeRequests: [...lists.created, ...lists.assigned],
    projects: [
      {
        project: "bb/payment-service",
        url: `${GITLAB}/bb/payment-service/-/pipelines`,
        pipelines: [
          { source: "gitlab", id: 88213, status: "success", rawStatus: "success", ref: "feature/PAY-415-partial-refund", sha: "a1c9e2f", updatedAt: iso(15 * 60_000), url: `${GITLAB}/bb/payment-service/-/pipelines/88213` },
          { source: "gitlab", id: 88190, status: "failed", rawStatus: "failed", ref: "cr/PAY-400", sha: "77b1c0d", updatedAt: iso(2 * 3_600_000), url: `${GITLAB}/bb/payment-service/-/pipelines/88190` },
        ],
      },
    ],
    mrIndex: [
      { iid: 482, projectId: 12, reference: "bb/payment-service!482", title: "PAY-415 API hoàn tiền một phần", sourceBranch: "feature/PAY-415-partial-refund", targetBranch: "cr/PAY-400", state: "opened", draft: false, hasConflicts: false, unresolvedThreads: true, updatedAt: iso(20 * 60_000), url: `${GITLAB}/bb/payment-service/-/merge_requests/482` },
      { iid: 479, projectId: 12, reference: "bb/payment-service!479", title: "PAY-414 Kiểm tra số tiền hoàn tối đa", sourceBranch: "feature/PAY-414-max-refund", targetBranch: "cr/PAY-400", state: "opened", draft: false, hasConflicts: false, unresolvedThreads: false, updatedAt: iso(3_600_000), url: `${GITLAB}/bb/payment-service/-/merge_requests/479` },
      { iid: 470, projectId: 12, reference: "bb/payment-service!470", title: "PAY-400 Gộp nhánh CR hoàn tiền", sourceBranch: "cr/PAY-400", targetBranch: "develop", state: "opened", draft: false, hasConflicts: true, unresolvedThreads: false, updatedAt: iso(DAY), url: `${GITLAB}/bb/payment-service/-/merge_requests/470` },
      { iid: 465, projectId: 14, reference: "bb/inventory!465", title: "BB-131 Job đối soát", sourceBranch: "feature/BB-131-reconcile", targetBranch: "develop", state: "merged", draft: false, hasConflicts: false, unresolvedThreads: false, updatedAt: iso(4 * DAY), mergedAt: iso(4 * DAY), url: `${GITLAB}/bb/inventory/-/merge_requests/465` },
    ],
    pushes: [
      { projectId: 12, branch: "feature/PAY-415-partial-refund", commitTitle: "PAY-415 validate partial amount", commitCount: 4, at: iso(40 * 60_000) },
      { projectId: 12, branch: "resolve/PAY-400-conflict", commitTitle: "Resolve conflict with develop", commitCount: 1, at: iso(DAY) },
    ],
    linkScope: "group",
  };
}

function day(offset: number, logged: number, extra: Partial<SprintDay> = {}): SprintDay {
  const d = new Date(now() + offset * DAY);
  const weekday = ((d.getDay() + 6) % 7) + 1;
  const isWorkDay = weekday <= 5;
  const isFuture = offset > 0;
  const hours = isWorkDay && !isFuture ? logged : 0;
  // A short day has a second task logged without a push that day.
  const split = hours > 0 && hours < 7;
  const at = new Date(now() + offset * DAY).toISOString();
  const tasks = hours
    ? [
        { issueKey: "PAY-414", issueTitle: "Kiểm tra số tiền hoàn tối đa", hours: split ? hours / 2 : hours, inSprint: true, pushed: true, branches: ["feature/PAY-414-max-refund"], counted: true, url: `${JIRA}/browse/PAY-414` },
        ...(split ? [{ issueKey: "PAY-415", issueTitle: "API hoàn tiền một phần", hours: hours / 2, inSprint: true, pushed: offset === 0, branches: offset === 0 ? ["feature/PAY-415-partial-refund"] : [], counted: offset === 0, url: `${JIRA}/browse/PAY-415` }] : []),
      ]
    : [];
  const fte = isFuture || !isWorkDay ? null : tasks.length ? tasks.filter((t) => t.counted).length / tasks.length : 0;
  return {
    date: dateKey(offset),
    weekday,
    isWorkDay,
    isToday: offset === 0,
    isFuture,
    hours,
    fte,
    status: isFuture ? "future" : !isWorkDay ? "off" : offset === 0 ? "today" : hours >= 8 ? "full" : "short",
    shortBy: !isFuture && isWorkDay && offset < 0 ? Math.max(0, 8 - hours) : 0,
    entries: tasks.map((t) => ({ issueKey: t.issueKey, issueTitle: t.issueTitle, hours: t.hours, startedAt: at, url: t.url })),
    tasks,
    ...extra,
  };
}

export function sprintReport(): SprintReport {
  const days = [-8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map((o, i) => day(o, o > 0 ? 0 : [8, 7.5, 8, 6, 7, 8, 6, 8, 5.5][i] ?? 0));
  const work = days.filter((d) => d.isWorkDay);
  const past = work.filter((d) => !d.isFuture && !d.isToday);
  const logged = days.filter((d) => !d.isFuture).reduce((n, d) => n + d.hours, 0);
  return {
    sprint: { id: 42, name: "Sprint 42", goal: "Hoàn tiền một phần và đối soát tồn kho", startDate: days[0].date, endDate: days[days.length - 1].date, boardId: 34 },
    hoursPerDay: 8,
    days,
    totals: {
      loggedHours: logged,
      todayHours: 5.5,
      pastWorkDays: past.length,
      remainingWorkDays: work.filter((d) => d.isFuture || d.isToday).length,
      totalWorkDays: work.length,
      expectedHoursToDate: past.length * 8,
      expectedHoursSprint: work.length * 8,
      fteToDate: 0.78,
      fteToday: 1,
      zeroFteDays: past.filter((d) => d.fte === 0).length,
      shortDays: past.filter((d) => d.shortBy > 0).length,
      shortHours: past.reduce((n, d) => n + d.shortBy, 0),
    },
    burndown: burndownIssues(),
    issues: sprintIssues(),
    pointsField: "Story Points",
    fteFormula: "Day FTE = tasks met ÷ tasks logged that day. A task is met when it is in the sprint and code mentioning its Jira key was pushed the same day. A work day with no logs counts as 0.",
    fteAvailable: true,
  };
}

/** 18 issues of Sprint 42: done spread over the past days, two added mid-sprint, four of them mine. */
/** Every issue of the sprint, for "Ready for test" (statuses match config().jira.readyForTestStatuses). */
function sprintIssues(): SprintReport["issues"] {
  // [key, summary, type, status, category, assignee, mine]
  const rows: [string, string, string, string, StatusCategory, string | undefined, boolean][] = [
    ["PAY-412", "Webhook kết quả hoàn", "Story", "Ready for test", "inprogress", "Lê Minh", false],
    ["PAY-414", "Kiểm tra số tiền hoàn tối đa", "Story", "UAT testing", "inprogress", "Trần Giỏi", true],
    ["PAY-419", "Viết test cho webhook", "Sub-task", "Ready for test", "inprogress", "Phạm An", false],
    ["BB-131", "Job đối soát tồn kho", "Story", "Ready for Test", "inprogress", "Ngô Hà", false],
    ["PAY-415", "API hoàn tiền một phần", "Story", "In Progress", "inprogress", "Trần Giỏi", true],
    ["PAY-417", "Retry khi cổng thanh toán lỗi", "Bug", "In Review", "inprogress", "Lê Minh", false],
    ["BB-145", "Cảnh báo lệch tồn > 5%", "Task", "To Do", "todo", undefined, false],
    ["PAY-401", "Thiết kế API hoàn tiền", "Story", "Done", "done", "Phạm An", false],
  ];
  return rows.map(([key, summary, issueType, status, statusCategory, assignee, mine]) => ({
    key,
    summary,
    issueType,
    subtask: issueType === "Sub-task",
    status,
    statusCategory,
    assignee,
    mine,
    url: `${JIRA}/browse/${key}`,
  }));
}

function burndownIssues(): SprintReport["burndown"] {
  // [key, summary, done offset (days from today) or null, added offset or null, estimate h, mine]
  const rows: [string, string, number | null, number | null, number, boolean][] = [
    ["PAY-401", "Thiết kế API hoàn tiền", -8, null, 6, false],
    ["PAY-402", "Đổi tên bảng refund_log", -7, null, 2, false],
    ["PAY-405", "Validate số tiền hoàn", -6, null, 4, false],
    ["PAY-406", "Màn hình lịch sử hoàn tiền", -6, null, 8, false],
    ["PAY-408", "Log audit thao tác hoàn", -5, null, 3, false],
    ["PAY-410", "Chặn hoàn trùng", -2, null, 5, false],
    ["PAY-411", "Báo cáo hoàn tiền theo ngày", -1, null, 6, false],
    ["PAY-414", "Kiểm tra số tiền hoàn tối đa", -1, null, 6, true],
    ["PAY-412", "Webhook kết quả hoàn", 0, null, 4, false],
    ["PAY-415", "API hoàn tiền một phần", null, null, 8, true],
    ["PAY-416", "Ghi log giao dịch hoàn tiền", null, null, 4, true],
    ["PAY-417", "Retry khi cổng thanh toán lỗi", null, null, 6, false],
    ["PAY-418", "Thông báo email khi hoàn xong", null, null, 3, false],
    ["BB-131", "Job đối soát tồn kho", null, null, 10, false],
    ["BB-140", "Đồng bộ tồn kho theo lô", null, null, 8, false],
    ["BB-142", "Màn hình chênh lệch tồn", null, null, 5, false],
    ["PAY-420", "Hotfix làm tròn số tiền", -3, -4, 2, true],
    ["BB-145", "Cảnh báo lệch tồn > 5%", null, -2, 4, false],
  ];
  const SP = [1, 2, 3, 5, 8];
  return rows.map(([key, summary, done, added, est, mine], n) => ({
    key,
    summary,
    status: done === null ? "In Progress" : "Done",
    doneOn: done === null ? undefined : dateKey(done),
    addedOn: added === null ? undefined : dateKey(added),
    estimateHours: est,
    points: n === 15 ? undefined : SP[(est + n) % SP.length],
    mine,
    url: `${JIRA}/browse/${key}`,
  }));
}

type JobSpec = [name: string, raw: string, secs?: number, agoSecs?: number];

let jobId = 700;
/** One job as GitLab reports it: `raw` is GitLab's status, `secs` how long it ran, `agoSecs` how long ago it started. */
function job([name, raw, secs, agoSecs]: JobSpec): DeployStage["jobs"][number] {
  const status = (raw === "created" ? "pending" : raw) as DeployStage["status"];
  const started = agoSecs !== undefined ? Date.now() - agoSecs * 1000 : undefined;
  return {
    id: jobId++,
    name,
    status,
    rawStatus: raw,
    allowFailure: false,
    url: `${GITLAB}/-/jobs/${jobId}`,
    startedAt: started ? new Date(started).toISOString() : undefined,
    finishedAt: started && secs !== undefined && raw !== "running" ? new Date(started + secs * 1000).toISOString() : undefined,
    action: raw === "manual" ? "play" : raw === "failed" ? "retry" : undefined,
  };
}

const WORST = ["failed", "running", "pending", "manual", "skipped", "success"];
const stage = (name: string, jobs: JobSpec[]): DeployStage => {
  const js = jobs.map(job);
  const status = WORST.find((w) => js.some((j) => j.status === w)) ?? "success";
  return { name, status: status as DeployStage["status"], jobs: js };
};

/** A tag pipeline like the real ones: build (three jobs), deploy dev, smoke test, deploy UAT, deploy prod. */
function pipeline(dev: string, smoke: string, uat: string, prod: string, startedAgo = 2 * 86_400): DeployStage[] {
  const t = startedAgo;
  return [
    stage("build", [
      ["compile", "success", 72, t],
      ["unit-test", "success", 160, t],
      ["docker-image", "success", 65, t],
    ]),
    stage("deploy dev", [["deploy-dev", dev, dev === "running" ? undefined : 95, dev === "created" ? undefined : t - 170]]),
    stage("smoke test", [["smoke-dev", smoke, 40, smoke === "success" ? t - 280 : undefined]]),
    stage("deploy UAT", [["deploy-uat", uat, 88, uat === "success" ? t - 330 : undefined]]),
    stage("deploy prod", [["deploy-prod", prod, 91, prod === "success" ? t - 430 : undefined]]),
  ];
}

function component(name: string, project: string, tag: [number, number, number] | null, extra: Partial<DeployComponent> = {}): DeployComponent {
  const prefix = `${name}-v`;
  return {
    name,
    project,
    tagPrefix: prefix,
    group: project.split("/").slice(0, -1).join("/"),
    icon: "box",
    color: "#2F6BFF",
    latestTag: tag ? `${prefix}${tag.join(".")}` : undefined,
    latestVersion: tag ?? undefined,
    latestAt: iso(2 * DAY),
    pipeline: tag ? { status: "success", rawStatus: "success" } : undefined,
    stages: tag ? pipeline("success", "success", "manual", "created") : undefined,
    branches: [
      { name: "develop", sha: "a1c9e2f0000", shortSha: "a1c9e2f", title: "Merge cr/PAY-400 into develop", committedAt: iso(3 * 3_600_000) },
      { name: "master", sha: "77b1c0d0000", shortSha: "77b1c0d", title: "Release 0.2", committedAt: iso(5 * DAY) },
    ],
    ahead: [
      { branch: "develop", commits: 3 },
      { branch: "master", commits: 0 },
    ],
    ...extra,
  };
}

export function deployComponents(): DeployComponent[] {
  const none = [{ branch: "develop", commits: 0 }, { branch: "master", commits: 0 }];
  return [
    component("payment", "bb/payment/payment-service", [0, 2, 10], { icon: "card", color: "#E2621F", ahead: [{ branch: "develop", commits: 5 }, { branch: "master", commits: 0 }], stages: pipeline("running", "created", "created", "created", 250), pipeline: { status: "running", rawStatus: "running" } }),
    component("gateway", "bb/payment/api-gateway", [1, 4, 2], { icon: "shield", color: "#0E8F86", pipeline: { status: "failed", rawStatus: "failed", url: "https://gitlab.example.com/bb/payment/api-gateway/-/pipelines/18311" }, stages: pipeline("failed", "skipped", "created", "manual", 2100) }),
    component("refund-worker", "bb/payment/refund-worker", [0, 1, 29], { icon: "bolt", color: "#C2410C", ahead: none, stages: pipeline("success", "success", "success", "manual", 86_400) }),
    component("inventory", "bb/core/inventory-service", [0, 9, 3], { icon: "database", color: "#12A06A", ahead: [{ branch: "develop", commits: 4 }, { branch: "master", commits: 1 }], stages: pipeline("success", "success", "success", "success") }),
    component("host", "bb/core/host-service", [0, 2, 2], { icon: "server", color: "#2F6BFF", ahead: [{ branch: "develop", commits: 7 }, { branch: "master", commits: 0 }] }),
    component("auth", "bb/core/auth-service", [4, 0, 3], { icon: "lock", color: "#6D4FD0", ahead: none, stages: pipeline("success", "success", "success", "success") }),
    component("admin-web", "bb/web/admin-web", [2, 0, 9], { icon: "globe", color: "#0369A1", ahead: [{ branch: "develop", commits: 6 }, { branch: "master", commits: 0 }], stages: pipeline("success", "success", "success", "success") }),
    component("stock-sync", "bb/ops/stock-sync", null, { icon: "cloud", color: "#BE185D", ahead: [{ branch: "develop", commits: 1 }] }),
  ];
}

export function threads(): ReviewThread[] {
  return [
    { id: "d1", author: "linearb-bot", body: "**Possible bug:** `amount` can be negative here. Validate it before calling `refund()`.", path: "src/refund/partial.ts", line: 42, createdAt: iso(3_600_000), replies: 0, resolved: false },
    { id: "d2", author: "linearb-bot", body: "Consider renaming `tmp` to `remaining` for clarity.\n\n```suggestion\nconst remaining = order.total - refunded;\n```", path: "src/refund/partial.ts", line: 57, createdAt: iso(3_600_000), replies: 0, resolved: false },
    { id: "d3", author: "linearb-bot", body: "Missing error handling when the gateway times out.", path: "src/refund/gateway.ts", line: 18, createdAt: iso(3_600_000), replies: 1, resolved: false },
  ];
}

export function linearbData(): LinearbData {
  const lists = mrLists();
  return {
    bot: "linearb-bot",
    items: [
      { mr: { ...lists.created[0], linearbOpen: 3 }, threads: threads() },
      { mr: { ...lists.assigned[0], linearbOpen: 1 }, threads: [{ id: "d9", author: "linearb-bot", body: "This loop runs a query per item (N+1).", path: "src/refund/limits.ts", line: 23, createdAt: iso(2 * 3_600_000), replies: 0, resolved: false }] },
    ],
  };
}

export function config(): Config {
  return {
    version: 1,
    jira: { deployment: "cloud", baseUrl: JIRA, email: "gioi@acme.vn", jql: "assignee = currentUser() AND sprint IN openSprints() ORDER BY status DESC, updated DESC", maxResults: 50, readyForTestStatuses: ["Ready for test", "UAT testing"] },
    gitlab: { baseUrl: GITLAB, projectIds: ["bb/payment-service"], groupIds: ["bb"], crHistoryDays: 90 },
    gitHost: "gitlab",
    github: { baseUrl: "https://github.com", repos: [], includeDrafts: false },
    sprint: { boardId: 34, hoursPerDay: 8, workDays: ["mon", "tue", "wed", "thu", "fri"] },
    cache: { ttlSeconds: 300 },
    deploy: {
      branches: ["develop", "master"],
      components: deployComponents().map((c) => ({ name: c.name, project: c.project, tagPrefix: c.tagPrefix, icon: c.icon, color: c.color })),
      presets: [{ name: "Thanh toán", components: ["payment", "gateway", "refund-worker"] }],
      autoRetry: 1,
      autoRunStages: ["uat"],
    },
    repos: [{ path: "~/code/payment-service", project: "bb/payment-service" }],
    review: { linearbBot: "linearb-bot", worktreeRoot: "~/.tg-dock/worktrees", ide: "code" },
    agent: {
      default: "claude",
      timeoutMinutes: 20,
      maxParallel: 2,
      claude: { command: "claude", args: ["-p", "--output-format", "stream-json", "--verbose"], model: "sonnet", models: ["sonnet", "opus", "haiku"] },
      kiro: { command: "kiro-cli", args: ["chat", "--no-interactive"] },
    },
    ui: { theme: "system" },
    system: { tray: true, launchAtLogin: false, pollMinutes: 10, autoUpdate: true },
    notify: { linearbNew: true, agentDone: true, tagPipelineFailed: true, tagPipelineSuccess: true, tagPipelineManual: true, mrReviewNew: true, mrActivity: true },
  };
}

export function readyBoard(): BoardState {
  const updatedAt = iso(2 * 60_000);
  const ready = <T,>(data: T) => ({ status: "ready" as const, data, updatedAt });
  return {
    jira: ready(jiraData()),
    gitlab: ready(gitlabData()),
    mr: ready(mrLists()),
    linearb: ready(linearbData()),
    sprint: ready(sprintReport()),
    deploy: ready({ components: deployComponents() }),
    cr: ready(crData()),
    context: { jql: config().jira.jql, jiraHost: "acme.atlassian.net", gitlabHost: "gitlab.acme.vn" },
  };
}

const hunk = (start: number, removed: string[], added: string[], ctx: string[] = []) =>
  `@@ -${start},${removed.length + ctx.length} +${start},${added.length + ctx.length} @@\n${ctx.map((l) => ` ${l}`).join("\n")}${ctx.length ? "\n" : ""}${removed.map((l) => `-${l}`).join("\n")}${removed.length ? "\n" : ""}${added.map((l) => `+${l}`).join("\n")}\n`;

export function mrDetail(mr: MergeRequestItem): MrDetail {
  const files = [
    { path: "src/fee/calculator.ts", diff: hunk(10, ["  return round(base) + surcharge;"], ["  const total = base + surcharge;", "  return round(total);"], ["export function shippingFee(base: number, surcharge: number) {"]), additions: 148, deletions: 12 },
    { path: "src/fee/rules.ts", diff: hunk(1, [], ["export const FREE_SHIPPING_FROM = 500_000;", "export const SURCHARGE_REMOTE = 15_000;"]), additions: 64, deletions: 0, newFile: true },
    { path: "src/order/checkout.ts", diff: hunk(38, ["  const fee = calculateFee(order);", "  const again = calculateFee(order);"], ["  const fee = shippingFee(order.base, order.surcharge);"], ["async function checkout(order: Order) {"]), additions: 18, deletions: 54 },
    { path: "test/fee/calculator.test.ts", diff: hunk(1, ["it.skip('rounds', () => {});"], ["it('rounds after surcharge', () => {", "  expect(shippingFee(10.4, 0.4)).toBe(11);", "});"]), additions: 82, deletions: 22 },
  ];
  return {
    mr: { ...mr, unresolvedThreads: 2, changes: { files: 9, additions: 312, deletions: 88 } },
    description: "Tách phần tính phí ship ra khỏi `checkout.ts`.\n\n- Làm tròn **sau** khi cộng phụ phí\n- Thêm test cho miễn phí ship",
    files: files.map((f) => ({ oldPath: f.path, newPath: f.path, newFile: !!f.newFile, renamedFile: false, deletedFile: false, diff: f.diff, additions: f.additions, deletions: f.deletions, tooLarge: false, collapsed: false })),
    filesTruncated: false,
    commits: [
      { id: "9f2c1a7e00", shortId: "9f2c1a7e", title: "test: free shipping from 500k", authorName: mr.author?.name ?? "Trần Giỏi", authoredAt: iso(4 * 3_600_000), url: `${mr.url}/diffs?commit_id=9f2c1a7e00` },
      { id: "5b81d0c300", shortId: "5b81d0c3", title: "fix: round shipping fee after the surcharge", authorName: mr.author?.name ?? "Trần Giỏi", authoredAt: iso(26 * 3_600_000), url: `${mr.url}/diffs?commit_id=5b81d0c300` },
      { id: "e04a77b100", shortId: "e04a77b1", title: "refactor: move fee rules out of checkout.ts", authorName: mr.author?.name ?? "Trần Giỏi", authoredAt: iso(50 * 3_600_000), url: `${mr.url}/diffs?commit_id=e04a77b100` },
    ],
    discussions: [
      { id: "q1", resolvable: true, resolved: false, path: "src/fee/calculator.ts", line: 88, notes: [{ id: 1, author: user("quanghuy", "Quang Huy"), body: "Phí ship nội thành đang làm tròn trước khi cộng phụ phí, nên làm tròn sau cùng.", createdAt: iso(3_600_000), system: false }] },
      { id: "l1", resolvable: true, resolved: false, path: "src/order/checkout.ts", line: 40, notes: [{ id: 2, author: user("linearb-bot", "LinearB"), body: "Hàm `calculateFee` được gọi hai lần trong cùng request; có thể lưu kết quả lần đầu.", createdAt: iso(2 * 3_600_000), system: false }] },
      { id: "c1", resolvable: false, resolved: false, notes: [{ id: 3, author: user("lanpt", "Phạm Lan"), body: "Nhớ cập nhật tài liệu phí ship nhé.", createdAt: iso(5 * 3_600_000), system: false }] },
    ],
  };
}

/** The diff a fake agent run produces. */
export function agentDiff(): string {
  return [
    "diff --git a/src/refund/partial.ts b/src/refund/partial.ts",
    "--- a/src/refund/partial.ts",
    "+++ b/src/refund/partial.ts",
    "@@ -40,9 +40,11 @@ export async function partialRefund(orderId: string, amount: number) {",
    " export async function partialRefund(orderId: string, amount: number) {",
    "-  const order = await orders.get(orderId);",
    "+  return db.transaction(async (tx) => {",
    "+    const order = await tx.orders.getForUpdate(orderId);",
    "     const remaining = order.paid - order.refunded;",
    "     if (amount > remaining) throw new RefundTooLarge(remaining);",
    "     const refund = await gateway.refund(order.paymentId, amount);",
    "@@ -55,6 +57,10 @@",
    "     try {",
    "       await gateway.confirm(refund.id);",
    "-    } catch (e) {",
    "-      // ignore",
    "+    } catch (err) {",
    "+      log.error({ orderId, refundId: refund.id, err }, \"refund confirm failed\");",
    "+      await tx.refunds.markFailed(refund.id, String(err));",
    "+      throw new RefundGatewayError(err);",
    "     }",
    "diff --git a/test/refund/partial.test.ts b/test/refund/partial.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/test/refund/partial.test.ts",
    "@@ -0,0 +1,4 @@",
    "+import { partialRefund } from \"../../src/refund/partial\";",
    "+it(\"locks the order\", async () => {",
    "+  await expect(partialRefund(\"o1\", 10)).resolves.toBeDefined();",
    "+});",
    "",
  ].join("\n");
}

/** CRs over four sprints: one released two sprints after it was built, others still waiting. */
export function crData(): CrData {
  const base = baseCrData();
  return { ...base, items: [...base.items, ...releaseCrItems()] };
}

/** The CR screen sample, without the extra CRs the Releases sample needs. */
export function baseCrData(): CrData {
  const sprints = [
    { id: 41, name: "Sprint 41", state: "closed", startAt: iso(42 * DAY), endAt: iso(28 * DAY) },
    { id: 42, name: "Sprint 42", state: "closed", startAt: iso(28 * DAY), endAt: iso(14 * DAY) },
    { id: 43, name: "Sprint 43", state: "active", startAt: iso(14 * DAY), endAt: iso(-1 * DAY) },
    { id: 44, name: "Sprint 44", state: "future", startAt: iso(-1 * DAY), endAt: iso(-15 * DAY) },
  ];
  const m = (iid: number, project: string, src: string, dst: string, state: CrMr["state"], days: number, sprint: string, merged = state === "merged"): CrMr => ({
    reference: `${project}!${iid}`,
    title: `${src} → ${dst}`,
    url: `${GITLAB}/${project}/-/merge_requests/${iid}`,
    sourceBranch: src,
    targetBranch: dst,
    state,
    createdAt: iso((days + 1) * DAY),
    mergedAt: merged ? iso(days * DAY) : undefined,
    sprint,
  });
  return {
    historyDays: 90,
    gitlabErrors: [],
    sprints,
    items: [
      {
        key: "PAY-400",
        summary: "Hoàn tiền một phần",
        jiraStatus: "In Progress",
        jiraUrl: "https://acme.atlassian.net/browse/PAY-400",
        stage: "developOpen",
        repos: [
          { project: "bb/payment-service", crBranch: "cr/PAY-400", stage: "developOpen", mergedFeatures: 3, openFeatures: 2, develop: m(470, "bb/payment-service", "cr/PAY-400", "develop", "opened", 1, "Sprint 43", false) },
          { project: "bb/api-gateway", crBranch: "cr/PAY-400", stage: "inProgress", mergedFeatures: 1, openFeatures: 0 },
        ],
        startedAt: iso(20 * DAY),
        startedSprint: "Sprint 42",
        workSprints: ["Sprint 42", "Sprint 43"],
        updatedAt: iso(3_600_000),
        authors: ["tgioi", "quanghuy"],
      },
      {
        key: "BB-120",
        summary: "Đối soát tồn kho hằng đêm",
        jiraStatus: "Ready for release",
        jiraUrl: "https://acme.atlassian.net/browse/BB-120",
        stage: "inDevelop",
        repos: [{ project: "bb/inventory", crBranch: "cr/BB-120", stage: "inDevelop", mergedFeatures: 4, openFeatures: 0, develop: m(455, "bb/inventory", "cr/BB-120", "develop", "merged", 30, "Sprint 41") }],
        startedAt: iso(40 * DAY),
        startedSprint: "Sprint 41",
        workSprints: ["Sprint 41"],
        developAt: iso(30 * DAY),
        developSprint: "Sprint 41",
        updatedAt: iso(30 * DAY),
        authors: ["lan"],
      },
      {
        key: "BB-131",
        summary: "Job đối soát thanh toán",
        jiraStatus: "Ready for release",
        jiraUrl: "https://acme.atlassian.net/browse/BB-131",
        stage: "releaseOpen",
        repos: [
          {
            project: "bb/inventory",
            crBranch: "cr/BB-131",
            stage: "releaseOpen",
            mergedFeatures: 2,
            openFeatures: 0,
            develop: m(465, "bb/inventory", "cr/BB-131", "develop", "merged", 18, "Sprint 42"),
            release: m(480, "bb/inventory", "cr/BB-131", "release/2.4", "opened", 1, "Sprint 43", false),
          },
        ],
        startedAt: iso(26 * DAY),
        startedSprint: "Sprint 42",
        workSprints: ["Sprint 42"],
        developAt: iso(18 * DAY),
        developSprint: "Sprint 42",
        updatedAt: iso(DAY),
        authors: ["lan"],
      },
      {
        key: "PAY-350",
        summary: "Phí ship theo vùng",
        jiraStatus: "Done",
        jiraUrl: "https://acme.atlassian.net/browse/PAY-350",
        stage: "released",
        repos: [
          {
            project: "bb/payment-service",
            crBranch: "cr/PAY-350",
            stage: "released",
            mergedFeatures: 5,
            openFeatures: 0,
            develop: m(430, "bb/payment-service", "cr/PAY-350", "develop", "merged", 33, "Sprint 41"),
            release: m(460, "bb/payment-service", "resolve/PAY-350-conflict", "release/2.3", "merged", 5, "Sprint 43"),
          },
        ],
        startedAt: iso(41 * DAY),
        startedSprint: "Sprint 41",
        workSprints: ["Sprint 41"],
        developAt: iso(33 * DAY),
        developSprint: "Sprint 41",
        releasedAt: iso(5 * DAY),
        releaseBranch: "release/2.3",
        releasedSprint: "Sprint 43",
        updatedAt: iso(5 * DAY),
        authors: ["tgioi"],
      },
    ],
  };
}

// ---------- Releases (Jira versions of BB, from the spec of 10/12/2026) ----------

export function releaseList(): ReleaseList {
  const v = (id: string, name: string, released: boolean, releaseDate: string, startDate?: string, description?: string, overdue = false): ReleaseVersion => ({
    id, name, released, archived: false, overdue, releaseDate, startDate, description, url: `https://wowocb.atlassian.net/projects/BB/versions/${id}`,
  });
  return {
    project: "BB",
    projects: ["BB", "PAY"],
    me: { id: "acc-tgioi", name: "Trần Giỏi" },
    url: "https://wowocb.atlassian.net/projects/BB?selectedItem=com.atlassian.jira.jira-projects-plugin%3Arelease-page",
    versions: [
      v("10238", "Tháng 01/2027", false, "2027-01-08", "2027-01-08"),
      v("10215", "Tháng 12/2026", false, "2026-12-04", "2026-11-05", "Các Epic golive trong đợt cập nhật ngày 04/12/2026", true),
      v("10179", "Tháng 11/2026", true, "2026-11-06", "2026-11-06", "Các Epic golive trong đợt cập nhật ngày 06/11/2026"),
      v("10216", "Tháng 09/2026", true, "2026-09-28", "2026-08-28", "Các Epic đã golive trong kỳ tháng 09"),
    ],
  };
}

const REL_PEOPLE = ["Trần Phong Phú", "Nguyễn Thu Hà", "Lê Minh Quân", "Phạm Anh Tuấn", "Đỗ Thị Lan", "", "Vũ Hoàng Nam", "Bùi Khánh Linh"];
const REL_TOPICS = ["[Phê duyệt]", "[Hồ sơ]", "[Báo cáo]", "[Hạn mức]", "[Thông báo]", "[Tích hợp]", "[Danh mục]", "[Phân quyền]"];
const REL_ACTS = ["Bổ sung trường thông tin khi tạo mới", "Tối ưu màn hình tra cứu", "Xuất file theo mẫu mới", "Cập nhật luồng xử lý trả về", "Hiển thị lịch sử thay đổi", "Kiểm tra dữ liệu đầu vào", "Đồng bộ trạng thái với hệ thống lõi", "Cho phép cấu hình theo đơn vị"];

function relIssue(n: number, status: string, cat: ReleaseIssue["statusCategory"], who?: string): ReleaseIssue {
  const name = who ?? REL_PEOPLE[n % 8];
  return {
    key: `BB-${n}`,
    summary: n === 1202 ? "[Phê duyệt] Phát triển tính năng cho phần nhập điều kiện phê duyệt" : `${REL_TOPICS[n % 8]} ${REL_ACTS[(n >> 3) % 8]}`,
    issueType: "Epic",
    status,
    statusCategory: cat,
    assignee: name ? { id: name === "Trần Giỏi" ? "acc-tgioi" : `acc-${n % 8}`, name } : undefined,
    url: `https://wowocb.atlassian.net/browse/BB-${n}`,
  };
}

export function releaseIssues(versionId: string): ReleaseIssues {
  const jql = `project = "BB" AND fixVersion = ${versionId} ORDER BY issuetype ASC, key ASC`;
  const uat = [801, 945, 956, 990, 1001, 1225, 1236, 1254, 1267, 1422, 1493, 1542, 1588, 1630, 1633, 1639, 1645];
  const byId: Record<string, ReleaseIssue[]> = {
    "10215": [
      relIssue(1604, "New", "todo"),
      relIssue(1202, "Developing", "inprogress", "Trần Phong Phú"),
      relIssue(1489, "SIT testing", "inprogress"),
      relIssue(1445, "Production Ready", "done"),
      relIssue(1541, "Production Ready", "done"),
      relIssue(855, "Pilot Testing", "done"),
      ...uat.map((n) => relIssue(n, "UAT testing", "done", n === 801 || n === 1254 ? "Trần Giỏi" : undefined)),
    ],
    "10179": [702, 731, 744, 768, 790, 812, 833, 860, 871].map((n, i) => relIssue(n, i === 4 ? "Pilot Testing" : "Production Ready", "done", i === 2 ? "Trần Giỏi" : undefined)),
    "10216": [601, 615, 640, 652, 677, 689].map((n) => relIssue(n, "Production Ready", "done")),
    "10238": [],
  };
  return { issues: byId[versionId] ?? [], truncated: false, jql };
}

/** CRs for the BB release issues above, so the Code column has every stage. */
function releaseCrItems(): CrData["items"] {
  const at = (d: string) => new Date(`2026-${d}T09:00:00Z`).toISOString();
  const mr = (project: string, key: string, dst: string, state: CrMr["state"], merged?: string, iid = 500): CrMr => ({
    reference: `${project}!${iid}`, title: `cr/${key} → ${dst}`, url: `${GITLAB}/${project}/-/merge_requests/${iid}`, sourceBranch: `cr/${key}`, targetBranch: dst, state, createdAt: at("11-20"), mergedAt: merged ? at(merged) : undefined,
  });
  const PROJ = ["bb/bpa-web", "bb/bpa-api", "bb/approval-service"];
  const item = (n: number, stage: CrData["items"][number]["stage"], repos = 1, behind = 0, authors: string[] = ["phu"], date = "12-02", branch = "release/1.24"): CrData["items"][number] => {
    const key = `BB-${n}`;
    const rs = Array.from({ length: repos }, (_, i) => {
      const st = i < repos - behind ? stage : stage === "released" ? "releaseOpen" : "inDevelop";
      const p = PROJ[(n + i) % 3];
      return {
        project: p, crBranch: `cr/${key}`, stage: st, mergedFeatures: 3, openFeatures: st === "inProgress" ? 2 : 0,
        develop: st === "inProgress" ? undefined : mr(p, key, "develop", st === "developOpen" ? "opened" : "merged", st === "developOpen" ? undefined : "11-28", 400 + n % 300 + i),
        release: st === "released" || st === "releaseOpen" ? mr(p, key, branch, st === "released" ? "merged" : "opened", st === "released" ? date : undefined, 700 + n % 300 + i) : undefined,
      };
    });
    return {
      key, summary: undefined, stage, repos: rs, workSprints: [], updatedAt: at(date), authors,
      releasedAt: stage === "released" ? at(date) : undefined, releaseBranch: stage === "released" ? branch : undefined,
    };
  };
  const days = ["11-26", "11-28", "12-01", "12-02", "12-03"];
  return [
    item(1202, "inProgress", 2, 0, ["tgioi", "phu"]),
    item(1489, "inDevelop"),
    item(1445, "released", 2, 0, ["lan"], "12-03"),
    item(1541, "releaseOpen"),
    item(855, "released", 1, 0, ["lan"], "11-28"),
    ...[801, 956, 990, 1001, 1225, 1236, 1267, 1422, 1493, 1542, 1630, 1639, 1645].map((n) => item(n, "released", 1 + (n % 2), 0, ["ha"], days[n % 5])),
    item(945, "releaseOpen", 3, 1),
    item(1254, "inDevelop", 1, 0, ["tgioi"]),
    item(1588, "inDevelop", 2),
    // 11/2026: all merged into release/1.23 except BB-871, which never had a cr/ branch.
    ...[702, 731, 744, 768, 790, 812, 833, 860].map((n) => item(n, "released", 1 + (n % 2), 0, n === 744 ? ["tgioi"] : ["ha"], "11-04", "release/1.23")),
  ];
}
