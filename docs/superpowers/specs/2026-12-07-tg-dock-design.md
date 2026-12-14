# tg-dock — Spec kỹ thuật

Ngày: 2026-12-07 · Trạng thái: thiết kế UI đã chốt, spec này chờ duyệt.
Thiết kế giao diện: `design/` (mockup: `design/mockup/index.html`, ảnh: `design/screens/`).
Ghi chú phạm vi và quy ước giao diện: `docs/design-notes.md`. Spec này không lặp lại phần đó.

## 1. Ý định

tg-dock là ứng dụng desktop (macOS, Windows) thay cho extension TaskPilot của VS Code/Kiro.
Người dùng là lập trình viên trong team, làm việc với Jira, GitLab và LinearB. App giúp họ:

- xem task Jira của mình kèm nhánh, MR, pipeline;
- review và approve MR không cần mở trình duyệt;
- sửa comment của bot LinearB bằng agent (Claude Code / kiro-cli) rồi duyệt diff trước khi push;
- theo dõi giờ log và FTE của sprint;
- tạo tag deploy cho nhiều thành phần cùng lúc, chạy job tay và chạy lại job lỗi.

Lý do tách khỏi IDE: dùng được khi không mở editor, chạy nền trên menu bar / khay hệ thống,
gửi thông báo. Phần sửa comment LinearB viết thành thư viện riêng để sau này chạy dạng bot.

### Mục tiêu
- Đủ các màn hình trong bản thiết kế: Công việc, Merge Request, Review LinearB, Sprint, Deploy,
  Cài đặt, Lần mở đầu, menu bar / khay, thông báo, ⌘K, giao diện sáng / tối.
- Logic nghiệp vụ trong một crate Rust không phụ thuộc Tauri (`tg-dock-core`).
- Giữ đúng hành vi đã kiểm chứng ở TaskPilot: cách tính FTE, cách tính tag kế tiếp, kiểm tra lại
  GitLab trước khi tạo tag / chạy job / push, rào comment không tin cậy khi đưa cho agent.

### Không làm (đợt này)
- Chat với agent, giao việc tự do, lưới terminal, usage Claude, hook server, Start subtask.
- AI sửa comment của người review (chỉ comment bot LinearB).
- AI review MR.
- Bot chạy tự động (`tg-dock-bot`): chỉ để chỗ trong workspace, chưa viết.
- Linux build (Tauri làm được, nhưng chưa ai cần; không chặn nếu sau này bật).
- Tự cập nhật app (updater): đã làm, xem §12 và `docs/updater.md`.

### Phản mục tiêu (làm vậy là hỏng, dù chạy được)
- Token lọt ra ngoài keychain: vào file config, log, giao diện, hay tham số dòng lệnh.
- App tự push, tạo tag, approve, chạy job mà người dùng chưa xác nhận.
- Nội dung comment điều khiển được agent (prompt injection) hoặc lệnh shell.
- Tag tạo ra khác tag người dùng đã thấy trong hộp xác nhận.

## 2. Cách làm đã chọn

| Cách | Được | Mất |
|---|---|---|
| **Tauri v2, lõi Rust, giao diện Preact (chọn)** | App nhẹ (~10 MB), đúng hướng Rust, lõi dùng lại cho bot | Phải viết lại ~3.500 dòng logic TS sang Rust |
| Tauri + Node sidecar chạy lại code TS cũ | Dùng lại gần hết logic | Kèm thêm runtime Node (~40 MB), hai ngôn ngữ ở backend, trái mục tiêu Rust |
| Electron, dùng lại TS | Nhanh nhất | App nặng (~150 MB), không có lõi Rust cho bot |

Người dùng đã chọn Tauri v2 + Rust. Giao diện tái dùng component Preact của webview TaskPilot
và làm lại theo bản thiết kế. Logic TS được **dịch sang Rust**, test TS được **dịch thành test Rust
với cùng dữ liệu mẫu**, để chắc hành vi giữ nguyên.

## 3. Cấu trúc repo

```
tg-dock/
├── Cargo.toml                 # workspace: crates/*, src-tauri
├── crates/
│   └── core/                  # tg-dock-core: không phụ thuộc Tauri
│       ├── src/
│       │   ├── lib.rs
│       │   ├── config.rs      # Config, validate, migrate
│       │   ├── error.rs       # UiError, HttpError
│       │   ├── http.rs        # client chung: timeout, retry, Retry-After, cancel
│       │   ├── models.rs      # kiểu dữ liệu dùng chung (#[derive(TS)])
│       │   ├── semver.rs  fte.rs  dates.rs  task_tree.rs  url_policy.rs  text.rs (mentions_key)
│       │   ├── jira/          # client.rs mapper.rs adf.rs tasks.rs sprint.rs
│       │   ├── gitlab/        # client.rs mapper.rs mr.rs deploy.rs linearb.rs
│       │   ├── board.rs       # BoardService: cache theo nguồn, refresh, sự kiện
│       │   ├── git.rs         # gọi git CLI, khóa theo repo, worktree
│       │   ├── repos.rs       # repo trên máy ↔ project GitLab
│       │   └── agent/         # process.rs prompt.rs resolve.rs runner.rs store.rs janitor.rs
│       └── tests/             # test tích hợp + fixtures JSON
├── src-tauri/                 # tg-dock-app
│   ├── Cargo.toml  tauri.conf.json  capabilities/default.json  icons/
│   └── src/
│       ├── main.rs  lib.rs
│       ├── commands/          # board.rs mr.rs review.rs deploy.rs settings.rs system.rs
│       ├── secrets.rs         # keyring
│       ├── tray.rs  notify.rs  dialogs.rs  state.rs
├── ui/                        # Vite + Preact + TypeScript
│   ├── index.html  vite.config.ts  package.json  tsconfig.json
│   └── src/
│       ├── main.tsx  app.tsx  api.ts  events.ts  store.ts
│       ├── bindings/          # .ts sinh từ ts-rs (commit vào repo)
│       ├── lib/               # diff.ts markdown.ts format.ts due.ts gitLinks.ts pipeline.ts (copy từ task-pilot)
│       ├── components/        # common, icons, Markdown, DiffView, Header, SyncPill, Rail, Palette, Dialog…
│       ├── screens/           # Tasks, MergeRequests, MrDetail, Review, ReviewRun, Sprint, Deploy, Settings, Onboarding
│       └── styles/            # tokens.css (sáng/tối), base.css, screens/*.css
├── .github/workflows/         # ci.yml, release.yml
├── design/  docs/
```

Định danh app: `dev.tgdock.app` (bundle id / AppUserModelID). Tên hiển thị: `tg-dock`.

### Thư viện Rust
- `tokio` (rt-multi-thread, process, fs, sync, time), `reqwest` (rustls, json, gzip), `serde`, `serde_json`,
  `thiserror`, `chrono` (+ `chrono-tz` không cần: dùng giờ máy), `url`, `regex`, `once_cell`,
  `tokio-util` (CancellationToken), `futures` (buffer_unordered cho giới hạn song song), `ts-rs` (sinh kiểu TS),
  `tracing` + `tracing-appender` (log ra file, có lọc token), `keyring` (chỉ ở app), `which` (tìm lệnh agent).
- Test: `wiremock` (giả GitLab/Jira), `tempfile`, `insta` không cần.
- Tauri plugin: `notification`, `dialog`, `opener`, `autostart`, `single-instance`, `window-state`, `os`.
  Tray dùng `tray-icon` có sẵn trong Tauri v2.

Git chạy qua **git CLI** (như TaskPilot), không dùng libgit2: worktree, push và credential helper
của người dùng hoạt động y như trong terminal.

### Giao diện
- Vite + Preact 10 + TypeScript, không thư viện state: một `store.ts` kiểu signal (`@preact/signals`).
- Font Inter và JetBrains Mono đóng gói trong app (không tải từ mạng).
- Gọi lõi qua `invoke` (`@tauri-apps/api/core`), nhận cập nhật qua `listen`. Không có `postMessage` kiểu VS Code.

## 4. Cấu hình và bí mật

### File cấu hình
`<app config dir>/config.json` (macOS: `~/Library/Application Support/dev.tgdock.app/`,
Windows: `%APPDATA%\dev.tgdock.app\`). Ghi nguyên tử (ghi file tạm rồi rename). Có `"version": 1`.

```jsonc
{
  "version": 1,
  "jira": { "deployment": "cloud", "baseUrl": "", "email": "", "jql": "<DEFAULT_JQL>", "maxResults": 50 },
  "gitlab": { "baseUrl": "https://gitlab.com", "projectIds": [], "groupIds": [] },
  "sprint": { "boardId": null, "hoursPerDay": 8, "workDays": ["mon","tue","wed","thu","fri"] },
  "cache": { "ttlSeconds": 300 },
  "deploy": {
    "branches": ["develop", "master"],
    "components": [ { "name": "payment", "project": "bb/payment-service", "tagPrefix": "payment-v",
                      "icon": "card", "color": "#E2621F" } ],
    "presets": [ { "name": "Thanh toán", "components": ["payment", "gateway"] } ]
  },
  "repos": [ { "path": "~/code/payment-service", "project": "bb/payment-service" } ],
  "review": { "linearbBot": "linearb-bot", "worktreeRoot": "~/.tg-dock/worktrees" },
  "agent": {
    "default": "claude", "timeoutMinutes": 20, "maxParallel": 2,
    "claude": { "command": "claude", "args": [...], "model": "sonnet", "models": ["sonnet","opus","haiku"] },
    "kiro":   { "command": "kiro-cli", "args": [...] }
  },
  "ui": { "theme": "system" },
  "system": { "tray": true, "launchAtLogin": false, "pollMinutes": 10 },
  "notify": { "linearbNew": true, "agentDone": true, "tagPipelineFailed": true, "tagPipelineSuccess": true, "tagPipelineManual": true }
}
```

- Giá trị mặc định, giới hạn và thông báo lỗi lấy từ `task-pilot/src/config.ts`
  (`readConfig`, `cleanComponents`, `deployBranches`, `VALIDATORS`). Bỏ `start.*`, `sessions.*`,
  `agent.*.interactiveArgs`, `agent.kiro.resumeArgs`, `gitlab.groupId` (cũ).
- Mới: `deploy.components[].icon/color` (tùy chọn, mặc định theo tên), `deploy.presets`, `repos`,
  `review.*`, `ui`, `system`, `notify`, `agent.claude.model`.
- `deploy.components[].group` **không lưu**: nhóm theo GitLab group = phần đầu của `project`
  (`bb/payment-service` → `bb`; nếu có nhiều tầng, lấy mọi phần trừ phần cuối).
- Cập nhật cấu hình qua `settings_patch(patch)`: chỉ nhận khóa có trong danh sách, kiểm tra từng khóa,
  trả về `{ errors[] }`; khóa hợp lệ vẫn được lưu dù khóa khác lỗi (giống TaskPilot).
- `agent.*.command/args` **không sửa được trong giao diện** (chỉ sửa file), tránh giao diện bị lợi dụng
  để chạy lệnh tùy ý. Giao diện chỉ chọn agent mặc định, model, thời gian tối đa, số chạy song song.

### Nhập từ TaskPilot
Lần mở đầu có nút "Nhập cài đặt từ TaskPilot": đọc `settings.json` của VS Code / Kiro
(`~/Library/Application Support/{Code,Kiro}/User/settings.json`, `%APPDATA%\{Code,Kiro}\User\settings.json`),
lấy các khóa `taskpilot.*` rồi cho qua cùng bộ kiểm tra. File có comment/dấu phẩy thừa (JSONC) → bỏ comment trước khi parse.
Token **không** nhập được (SecretStorage mã hóa theo IDE): người dùng nhập lại.

### Token
- Lưu bằng `keyring`: service `tg-dock`, account `jira` / `gitlab`. macOS Keychain, Windows Credential Manager.
- Lõi nhận token qua trait `TokenProvider { fn get(&self, source) -> Option<SecretString> }`; app cài bằng keyring,
  bot sau này cài bằng biến môi trường.
- Giao diện chỉ biết `hasToken: bool`. Nhập token qua ô password trong Cài đặt / Lần mở đầu, gửi một lần
  qua `token_set`, lõi `trim()` rồi lưu, không bao giờ trả lại.
- Log đi qua một lớp lọc: thay chuỗi token đang có và mọi header `Authorization` / `PRIVATE-TOKEN` bằng `***`.

## 5. Mô hình dữ liệu

Dịch `task-pilot/src/core/models.ts` sang `crates/core/src/models.rs`, `#[serde(rename_all = "camelCase")]`,
`#[derive(TS)]` để sinh `ui/src/bindings/*.ts`. Giữ nguyên tên trường để component cũ dùng được.

Giữ nguyên: `TaskItem`, `StatusCategory`, `IssueLevel`, `TaskTreeNode`, `JiraData`, `PipelineStatus`,
`PipelineRef`, `PipelineItem`, `ProjectPipelines`, `IndexedMr`, `PushInfo`, `GitLabData`, `WorklogEntry`,
`SprintDay`, `DayTask`, `SprintTotals`, `SprintInfo`, `SprintReport`, `UiError`, `MissingItem`, `SourceState<T>`,
`DeployBranch`, `DeployComponent`, `DeployStage`, `DeployJob`, `ReviewThread`.

Đổi / thêm:

```rust
pub enum MrRole { Author, Assignee, Reviewer }

pub struct MergeRequestItem {           // thêm so với TaskPilot:
    // ...các trường cũ...
    pub roles: Vec<MrRole>,             // + Reviewer
    pub approved_by_me: bool,
    pub approvals: Approvals,           // { approved_by: Vec<UserRef>, required: Option<u32>, left: Option<u32> }
    pub reviewers: Vec<UserRef>,
    pub unresolved_threads: u32,
    pub linearb_open: u32,              // số thread LinearB chưa resolve (0 nếu không phải MR của tôi)
    pub head_sha: String,
    pub changes: Option<DiffStat>,      // { files, additions, deletions } — có khi đã tải chi tiết
}

pub struct MrDetail {
    pub mr: MergeRequestItem,
    pub description_md: String,
    pub files: Vec<MrFileDiff>,         // { old_path, new_path, status, diff (unified), too_large, binary }
    pub discussions: Vec<Discussion>,   // mọi thread (kể cả đã resolve), note đầu + trả lời
    pub pipeline: Option<PipelineRef>,
    pub local_repo: Option<String>,     // đường dẫn repo trên máy nếu khớp `repos`
}

pub struct LinearbMr {                  // một dòng ở màn Review LinearB
    pub mr: MergeRequestItem,
    pub threads: Vec<ReviewThread>,     // chỉ thread của bot, chưa resolve
    pub run: Option<RunSummary>,        // lần chạy agent đang có cho MR này
}

pub struct DeployComponent {           // thêm so với TaskPilot:
    // ...các trường cũ...
    pub group: String,
    pub icon: String, pub color: String,
    pub ahead: Vec<BranchAhead>,        // { branch, commits: u32 } so với commit của tag mới nhất
}

pub struct TagPlan { component, branch, sha, short_sha, commit_title, previous_tag: Option<String>, tag_name }
pub struct BatchTagPlan { id: String, bump: Bump, branch: String, items: Vec<TagPlanItem> }
// TagPlanItem = Ok(TagPlan) | Skipped { component, reason }  (vd. không có commit mới, nhánh không có)
pub struct BatchTagResult { items: Vec<{ component, tag_name, outcome: Created | Stopped(reason) | Failed(UiError) }> }

pub struct TaskRun {                    // gọn hơn TaskPilot: chỉ kind reviewFix
    pub id: String, pub status: RunStatus, pub project_id: u64, pub mr_iid: u64, pub mr_reference: String,
    pub source_branch: String, pub discussion_ids: Vec<String>, pub agent: AgentKind, pub model: Option<String>,
    pub worktree_path: Option<String>, pub log: Vec<LogLine>, pub summary: Option<String>,
    pub diff: Option<String>, pub diff_stat: Option<String>, pub error: Option<UiError>,
    pub started_at: String, pub finished_at: Option<String>,
}
pub enum RunStatus { Preparing, Coding, AwaitingApproval, Pushing, Done, Failed, Cancelled, Paused }
```

`BoardState` = `{ jira, gitlab, mr, linearb, sprint, deploy: SourceState<_>, runs: Vec<TaskRun>, me: Me }`.
`SourceId` = `jira | gitlab | mr | linearb | sprint | deploy`.

## 6. Lõi: từng mảng

Cột "Nguồn" chỉ file TaskPilot cần dịch; test TS tương ứng dịch thành test Rust với cùng dữ liệu.

### 6.1 HTTP — nguồn `src/sources/http.ts`
- Một `reqwest::Client` dùng chung, timeout mặc định 20 s, header `User-Agent: tg-dock/<version>`.
- Jira Cloud: Basic (email:token). Jira Server/DC: `Bearer <PAT>`. GitLab: `PRIVATE-TOKEN`.
- Phân loại lỗi như `toUiError`: 401 → auth, 403 → forbidden, 404 → notFound, 429 → rateLimit
  (đọc `Retry-After`, `parseRetryAfter`), timeout, network, http, parse. `extractErrorDetail` lấy thông điệp từ body.
- Thử lại một lần cho GET khi 429/502/503/504 hoặc lỗi mạng (đợi Retry-After, tối đa 10 s). Không thử lại POST/PUT.
- Hủy bằng `CancellationToken`: làm mới nguồn A khi nguồn A đang tải thì hủy lần tải cũ.
- Phân trang GitLab theo header `X-Next-Page`, giới hạn số trang như `getAll(…, maxPages)`.

### 6.2 Jira — nguồn `src/sources/jira/*`
- Tìm issue: Cloud `GET /rest/api/3/search/jql` (nextPageToken), Server `GET /rest/api/2/search` (startAt).
  Trường như `jiraClient.ts`. `mapIssue`, `issueLevel`, `mapStatusCategory`, `adfToText` dịch nguyên.
- `loadJiraData` (`jiraTasks.ts`) và `buildTaskTree` (`core/taskTree.ts`): cây Epic → US → Subtask, kéo cha còn thiếu.
- Sprint: `/rest/agile/1.0/board/{id}/sprint?state=active`, issue của sprint, worklog từng issue,
  `myself`. `buildSprintReport` dịch nguyên (giờ theo ngày máy, trạng thái ngày full/short/off/today/future).
- FTE (`core/fte.ts`): FTE ngày = task đạt ÷ task có log trong ngày; task đạt = thuộc sprint (subtask tính theo cha)
  **và** có push nhắc mã Jira trong cùng ngày; ngày làm việc không log = 0; FTE sprint = trung bình các ngày làm việc đã qua.
  Không có dữ liệu push (GitLab chưa cấu hình) → FTE = null, giao diện ghi "cần GitLab".
- Danh sách board cho Cài đặt: `/rest/agile/1.0/board` (`listBoards`).
- Bỏ: transitions, issue detail cho Start.

### 6.3 GitLab: dashboard — nguồn `src/sources/gitlab/*`, `shared/gitLinks.ts`
- `loadDashboard`: MR của tôi, pipeline của các project, chỉ mục MR theo mã Jira trong group,
  push events (`GET /events?action=pushed&after=`). Dịch nguyên `mapIndexedMr`, `mapPushEvent`,
  `mapPipelineStatus`, `mapPipeline`, `projectPipelinesUrl`. `gitForKey`, `taskGitSummary`, `epicFlow`, `pushesForKeyOn`
  chạy ở giao diện (copy `gitLinks.ts` sang `ui/src/lib/`); lõi chỉ cần `mentionsKey` cho FTE.
- Màn Công việc dùng `GitLabData` y như TaskPilot (nhánh, MR, pipeline theo mã Jira).

### 6.4 Merge Request (mới) — mở rộng `gitlabClient.ts`
| Việc | Endpoint |
|---|---|
| Cần tôi review | `GET /merge_requests?scope=all&state=opened&reviewer_username=<me>` |
| Giao cho tôi | `GET /merge_requests?scope=assigned_to_me&state=opened` |
| Tôi tạo | `GET /merge_requests?scope=created_by_me&state=opened` |
| Approvals | `GET /projects/:id/merge_requests/:iid/approvals` (gọi song song, tối đa 4) |
| Chi tiết | `GET /projects/:id/merge_requests/:iid` |
| File thay đổi | `GET /projects/:id/merge_requests/:iid/diffs?per_page=50` (≥ 15.7); 404 → `…/changes` |
| Thảo luận | `GET /projects/:id/merge_requests/:iid/discussions` |
| Trả lời | `POST …/discussions/:did/notes` |
| Comment mới | `POST …/discussions` (body) |
| Approve | `POST …/approve` với `sha=<head_sha đang hiển thị>` |
| Bỏ approve | `POST …/unapprove` |
| Resolve thread | `PUT …/discussions/:did?resolved=true` |

- Gộp ba danh sách theo `(project_id, iid)`, một MR có thể nhiều vai trò (`mergeMergeRequestLists` mở rộng).
- Tab và số đếm: **Cần tôi review / Giao cho tôi / Tôi tạo**. Mỗi MR chỉ nằm ở một tab, ưu tiên theo thứ tự đó
  (là reviewer → tab đầu dù cũng được assign). "Cần tôi review": MR chưa merge mà tôi là reviewer, sắp **chưa approve trước**,
  rồi theo `updated_at` giảm dần; hai tab kia theo `updated_at` giảm dần.
- Mỗi dòng: avatar tác giả, !iid, tiêu đề, repo, mã Jira, vai trò ("Bạn là reviewer", "Bạn tạo · reviewer: …"),
  nhãn (LinearB N, x/y approve, Draft, Bạn đã approve), trạng thái chờ ("Chờ Quang Huy review").
- Approve: hộp xác nhận trong app có ô "Kèm comment (không bắt buộc)"; có comment thì gửi comment trước rồi approve.
  GitLab trả 409 khi `sha` đổi →
  báo "MR vừa có commit mới, hãy xem lại" và tải lại chi tiết. 401/403 → báo không có quyền approve.
- Diff lớn: file có `too_large`/`collapsed` hiện "Mở trên GitLab". Giới hạn 200 file / MR, 300 KB diff / file.
- Không có MR draft filter riêng: hiện nhãn Draft.

**Mở trong IDE**: tìm repo trên máy theo project (§6.7). Có repo → tạo worktree
`<worktreeRoot>/<project-slug>/mr-<iid>` từ `origin/<source_branch>` (fetch trước), rồi mở thư mục bằng
lệnh IDE đã chọn trong Cài đặt (`code`, `kiro`, `cursor`, hoặc ứng dụng mặc định). Đã có worktree → `git pull --ff-only` rồi mở.
Không có repo → nút đưa sang Cài đặt → Repo trên máy.

### 6.5 Review LinearB (mới)
- Nguồn MR: MR tôi tạo + MR giao cho tôi (đang mở). Với mỗi MR: discussions → lọc thread có
  note đầu do `review.linearbBot` viết, `resolvable && !resolved` (`mapReviewThreads` + lọc tác giả).
  Tải song song tối đa 4 MR; lỗi một MR không chặn MR khác.
- Màn hình: danh sách MR có thread LinearB, mỗi MR liệt kê comment (file:dòng, nội dung markdown),
  ô chọn từng comment, chọn agent + model, nút "AI sửa N comment".
- Luồng chạy — dịch `agent/reviewFixRunner.ts`, bỏ phần Start:
  1. **preparing**: tìm repo trên máy (§6.7); `git fetch origin <source>`; tạo worktree ngoài repo
     `<worktreeRoot>/<slug>/fix-<iid>-<rand>` trên nhánh local `tg-dock/fix-<iid>-<rand>` theo `origin/<source>`;
     ghi lại `lease` = sha của `origin/<source>`; ghi file nhiệm vụ `.tg-dock-task.md` (`buildReviewFixTask`, rào comment bằng
     ranh giới ngẫu nhiên). Thêm file nhiệm vụ vào `.git/info/exclude` của worktree.
  2. **coding**: chạy agent trong worktree, lệnh và tham số từ config, prompt cố định `AGENT_PROMPT`
     (không chứa nội dung comment). Claude: `--output-format stream-json`, tóm tắt từng sự kiện (`summarizeClaudeEvent`).
     Giữ 300 dòng log cuối. Hết `timeoutMinutes` → kill cây tiến trình → failed.
  3. **awaiting_approval**: xóa file nhiệm vụ, `git add -A`, lấy `stagedDiff` (tối đa 200.000 ký tự) và stat.
     Không có thay đổi → failed "agent không sửa gì". Giao diện: DiffView, tóm tắt của agent, nút
     Bỏ / Thử lại với hướng dẫn thêm / Commit & push.
  4. **pushing** (sau hộp xác nhận của hệ điều hành): commit message `fix: address LinearB review on !<iid>` (sửa được),
     `git push origin HEAD:<source> --force-with-lease=<source>:<lease>`; bị từ chối → failed "nhánh MR vừa có commit mới".
     Tùy chọn (mặc định bật): trả lời từng thread "Đã sửa trong <short_sha>" rồi resolve (`PUT …/discussions/:did?resolved=true`).
  5. **done**: xóa worktree và nhánh local; thông báo hệ thống nếu cửa sổ không ở trước.
- Thử lại: giữ worktree, ghi thêm "## Extra instructions" (tin cậy, của người dùng) vào file nhiệm vụ, chạy lại bước 2.
- Hủy: kill agent, xóa worktree. Đóng app khi đang coding → lần sau mở thấy **paused** (giữ worktree), có nút tiếp tục / bỏ
  (`runStore.ts`, `restoreRun`, `CONTINUE_NOTE`).
- Song song: tối đa `agent.maxParallel` agent; một MR một lần chạy; các bước git trên cùng repo xếp hàng (`withRepoLock`).
- Dọn rác: khi mở app, xóa worktree trong `worktreeRoot` không thuộc lần chạy nào còn giữ (`worktreeJanitor.ts`);
  Cài đặt hiện dung lượng và nút dọn.
- Tìm lệnh agent: `resolveCommand.ts` (PATH của app GUI trên macOS rất ngắn → thêm `~/.local/bin`, `/opt/homebrew/bin`,
  `~/.claude/local`, `~/.npm-global/bin`, `~/.bun/bin`, `~/.volta/bin`; Windows thêm `%APPDATA%\npm`). Cài đặt hiện
  "Tìm thấy: <đường dẫn> · <version>" (`<cmd> --version`, timeout 5 s) hoặc "Không tìm thấy trên PATH".
- Windows: chạy `.cmd` qua `cmd /C` với `quoteForCmd`; kill bằng `taskkill /T /F`.
- Thiết kế cho bot: `ReviewFixRunner` nhận trait `ReviewFixHost { confirm_push, ask_extra, notify, emit }`;
  app cài bằng hộp thoại/sự kiện Tauri, bot sau này cài bằng chính sách tự động.

### 6.6 Deploy — nguồn `src/sources/gitlab/deploy.ts`, `shared/semver.ts`, `shared/pipeline.ts`
- Tải: như `loadDeploy` (tối đa 3 thành phần song song): tag theo tiền tố, tag mới nhất **theo số phiên bản**
  (`latestTag`), head của từng nhánh cho phép, pipeline mới nhất của tag và stage/job (`mapStages`, `jobAction`).
- Mới: `ahead` = số commit nhánh hơn tag: nếu head == commit của tag → 0, khác thì
  `GET /projects/:id/repository/compare?from=<tag>&to=<branch>&straight=true` → `commits.len()` (giới hạn hiển thị "99+").
  Không có tag → coi như có commit mới.
- Lọc trong giao diện: Tất cả / Có commit mới / Đang chọn / Pipeline lỗi; tìm theo tên/project; nhóm theo group, gập/mở,
  chọn cả nhóm. Thành phần `ahead == 0` trên nhánh đang chọn không chọn được.
- Tag kế tiếp: `nextTag(prefix, latest, bump)`; chưa có tag → 0.0.1 / 0.1.0 / 1.0.0.
- **Tạo một tag**: `deploy_plan(component, branch, bump)` → `TagPlan` tính từ GitLab lúc đó (không tin dữ liệu từ giao diện)
  → hộp xác nhận hệ điều hành → `deploy_create(plan_id)`: đọc lại tag, nếu tag mới nhất khác `previous_tag` thì dừng;
  đọc lại head nhánh, nếu khác `sha` thì dừng → `POST /projects/:id/repository/tags` (`tag_name`, `ref=<sha>`,
  `message="Deploy <tag> from <branch>"`).
- **Tạo nhiều tag**: `deploy_plan_batch(components, branch, bump)` → `BatchTagPlan` (bỏ qua có lý do) → hộp xác nhận
  trong app (bảng: thành phần, tag cũ → tag mới, commit) → `deploy_create_batch(plan_id)`: làm tuần tự từng thành phần
  với cùng phép kiểm tra lại; một thành phần dừng/lỗi không chặn thành phần khác; trả kết quả từng dòng.
  Kế hoạch lưu trong bộ nhớ lõi theo `plan_id`, hết hạn sau 5 phút; giao diện chỉ gửi `plan_id`.
- **Copy**: tag cũ / tag mới / cả danh sách (`<tên>: <tag>` mỗi dòng). Copy làm ở giao diện, không cần lõi.
- **Job**: `deploy_plan_job(component, job_id, action)` = `planJob` (job phải thuộc pipeline mới nhất của tag mới nhất
  và còn cho phép action) → xác nhận → `POST /projects/:id/jobs/:jid/play|retry`.
- Bộ đã lưu ("Chọn nhanh"): `deploy.presets` + bộ tự động "Mọi thứ có commit mới". Tạo/sửa/xóa bộ trong Deploy và Cài đặt.
- Sau khi tạo tag: làm mới Deploy sau 3 s, rồi theo dõi pipeline của tag mới mỗi 20 s trong 15 phút (nếu app mở);
  pipeline lỗi → thông báo (nếu bật).

### 6.7 Repo trên máy (mới) — dựa trên `agent/git.ts`
- `repos` trong config là danh sách `{path, project}`. Cài đặt có "Chọn thư mục…" (hộp chọn thư mục),
  "Quét một thư mục…" (tìm thư mục con có `.git` sâu tối đa 3 cấp, đọc `git remote get-url origin`,
  `parseRemotePath`, ghép với project GitLab có trong `gitlab.projectIds` hoặc các group), và trạng thái
  "khớp origin" / "chưa có thư mục trên máy".
- `find_repo(project)`: lấy từ `repos`; kiểm tra lại origin khớp trước khi tạo worktree.

### 6.8 BoardService và cache — nguồn `core/boardService.ts`, `core/cache.ts`
- Mỗi nguồn có `TtlCache`, `SourceState`, một tác vụ tải có thể hủy. `ensure(sources)` chỉ tải nguồn hết hạn;
  `refresh(sources)` ép tải; `invalidate` khi config/token đổi.
- Nguồn nào cần gì: `jira` (Jira), `gitlab` (GitLab), `mr` (GitLab), `linearb` (GitLab + `review.linearbBot`),
  `sprint` (Jira + boardId; GitLab để có FTE), `deploy` (GitLab + components). Thiếu cấu hình → `status: "missing"`
  với danh sách `MissingItem` (`jiraMissing`, `gitlabMissing`, `sprintMissing`, `deployMissing`).
- Phát sự kiện `board://state` với phần thay đổi `{ source, state }`; giao diện gộp vào store.
- Chạy nền: mỗi `system.pollMinutes` (mặc định 10) làm mới `mr` và `linearb` khi app đang chạy (kể cả cửa sổ ẩn),
  so với lần trước để bắn thông báo (§9). Máy ngủ/thức → làm mới ngay khi thức.
- `testConnection` như TaskPilot: Jira `myself`, GitLab `user` + scope của token (`/personal_access_tokens/self`),
  đo thời gian ("kết nối được · 182 ms").

### 6.9 Thứ dịch nguyên không đổi
`semver.ts`, `fte.ts`, `dates.ts`, `taskTree.ts`, `gitLinks.ts` (chỉ `keyPattern`/`mentionsKey`), `urlPolicy.ts`,
`async.ts` (mapLimit → `buffer_unordered`), `adf.ts`, `agent/prompt.ts`, `agent/agentProcess.ts`, `agent/resolveCommand.ts`,
`agent/worktreeJanitor.ts`, `agent/runStore.ts`.

## 7. Lệnh Tauri và sự kiện

Mọi lệnh trả `Result<T, UiError>`. Tên lệnh snake_case; `ui/src/api.ts` bọc lại có kiểu.

| Lệnh | Việc |
|---|---|
| `board_get()` | `BoardState` hiện có |
| `board_ensure(sources)` / `board_refresh(sources)` | tải nếu hết hạn / ép tải |
| `mr_detail(project_id, iid)` | `MrDetail` |
| `mr_approve(project_id, iid, sha)` / `mr_unapprove(…)` | sau xác nhận ở giao diện |
| `mr_reply(project_id, iid, discussion_id, body)` / `mr_comment(…)` | |
| `mr_resolve(project_id, iid, discussion_id)` | "Resolve, không sửa" ở Review LinearB (có xác nhận) |
| `mr_open_in_ide(project_id, iid)` | tạo/cập nhật worktree rồi mở |
| `review_start(project_id, iid, discussion_ids, agent, model?)` | → `run_id` |
| `review_retry(run_id, extra)` / `review_cancel(run_id)` / `review_discard(run_id)` | |
| `review_push(run_id, message, resolve_threads)` | hộp xác nhận hệ điều hành nằm trong lệnh |
| `review_resume(run_id)` | tiếp tục lần chạy paused |
| `deploy_plan` / `deploy_create` / `deploy_plan_batch` / `deploy_create_batch` | §6.6 |
| `deploy_plan_job` / `deploy_run_job` | §6.6 |
| `deploy_presets_save(presets)` | |
| `settings_get()` → `SettingsView` / `settings_patch(patch)` → `{errors}` | không có token |
| `token_set(source, token)` / `token_clear(source)` | |
| `connection_test()` → `ConnectionCheck[]` | |
| `jira_boards()` / `gitlab_projects(group_ids)` | cho ô chọn trong Cài đặt |
| `repos_scan(dir)` / `repos_set(list)` | |
| `agent_detect()` → `{ claude, kiro }` (đường dẫn + version hoặc lỗi) | |
| `worktrees_usage()` / `worktrees_clean()` | |
| `import_taskpilot()` → `{ imported, errors }` | |
| `open_url(url)` | chỉ mở URL qua `isAllowedExternalUrl` (host Jira/GitLab đã cấu hình) |
| `app_info()` | version, OS, đường dẫn config/log |

Sự kiện: `board://state`, `runs://update` (một `TaskRun`), `runs://log` (`{run_id, line}`),
`app://navigate` (từ tray/thông báo: `{screen, params}`), `app://theme` (khi hệ điều hành đổi).

Quyền Tauri (`capabilities/default.json`): chỉ `core:default`, `event`, `notification`, `dialog` (open folder, message/confirm),
`opener` **không cấp cho giao diện** (mở URL đi qua `open_url` để kiểm host), `autostart`, `window-state`.
CSP: `default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; connect-src ipc: http://ipc.localhost`.
Ảnh avatar GitLab tải qua `https:`; markdown không cho HTML thô (renderer của TaskPilot đã thoát HTML).

## 8. Giao diện

### 8.1 Khung
- Cửa sổ chính 1280×820, tối thiểu 1080×700, nhớ kích thước/vị trí (`window-state`).
  macOS: thanh tiêu đề trong suốt (`titleBarStyle: Overlay`), chừa chỗ đèn giao thông. Windows: khung hệ thống.
- Rail trái (theo `design/canvas/Rail.dc.html`): logo nhỏ, 5 mục có màu riêng (Công việc #2F6BFF, Merge Request #E2621F,
  Sprint #0E8F86, Deploy #12A06A, Review LinearB #6D4FD0; màu tối ở `design-notes`), số đếm, Cài đặt dưới cùng.
- Header theo quy ước trong `design-notes.md` (64 px + tab 42 px). Component `Header`, `SyncPill`, `Tabs` dùng chung.
- ⌘K / Ctrl K: bảng lệnh tìm task (mã/tiêu đề), MR (!iid/tiêu đề), thành phần deploy, màn hình, lệnh
  (Làm mới, Cài đặt, Đổi giao diện). ⌘R làm mới màn hiện tại; ⌘1…5 chuyển màn; Esc đóng hộp thoại.
- Màn mở đầu: Công việc. Nhớ màn cuối cùng giữa các lần mở.

### 8.2 Theme và chuyển động
- `styles/tokens.css`: biến CSS cho sáng / tối lấy từ bản thiết kế (accent #2F55D4 sáng; bảng màu tối theo
  `design/canvas/*Dark.dc.html`). `data-theme="light|dark"` trên `<html>`; "Theo hệ thống" nghe `prefers-color-scheme`.
- Chuyển động theo `design/canvas/Motion.dc.html`: 120–200 ms, ease-out; tắt hết khi `prefers-reduced-motion: reduce`.

### 8.3 Dùng lại code giao diện TaskPilot
| TaskPilot `webview/` | tg-dock `ui/src/` | Cách dùng |
|---|---|---|
| `components/common.tsx` | `components/common.tsx` | copy, bỏ phần phụ thuộc VS Code |
| `components/icons.tsx` | `components/icons.tsx` | copy, thêm icon trong `Brand.dc.html` (rail, stage, thành phần, logo nguồn) |
| `components/Markdown.tsx`, `shared/markdown.ts` | giữ nguyên | copy |
| `components/DiffView.tsx`, `shared/diff.ts` | giữ nguyên + tô màu theo token | copy |
| `components/TasksView.tsx` | `screens/Tasks.tsx` | dùng lại cây, dòng task, git/MR/pipeline; làm lại header + bố cục |
| `components/GitLabSection.tsx` | `screens/Tasks/GitPanel.tsx` | dùng lại |
| `components/SprintView.tsx` | `screens/Sprint.tsx` | dùng lại biểu đồ ngày, bảng task đạt/không đạt; làm lại header |
| `components/DeployView.tsx` | `screens/Deploy.tsx` | dùng lại dòng pipeline/stage/job; viết mới danh sách nhóm, bộ lọc, thanh thao tác, hộp xác nhận lô |
| `components/ReviewView.tsx` | `screens/Review.tsx`, `ReviewRun.tsx` | dùng lại danh sách comment, log, diff, nút; bỏ phần comment người review |
| `components/SettingsView.tsx` | `screens/Settings/*` | tách theo tab (Jira, GitLab, Sprint, Deploy, LinearB & agent, Hệ thống, Giao diện) |
| `shared/format.ts`, `due.ts`, `gitLinks.ts`, `pipeline.ts` | `lib/` | copy |
| `webview/vscode.ts`, `main.tsx` (router postMessage) | `api.ts`, `events.ts`, `store.ts` | viết mới |
| `styles.css` (2.544 dòng) | `styles/` | lấy các khối còn dùng, thay biến `--vscode-*` bằng token |
| `StartView.tsx`, phần session | — | bỏ |

`ui/src/bindings/` sinh từ Rust thay cho `src/shared/messages.ts` và `core/models.ts`.

### 8.4 Màn hình (đối chiếu bản thiết kế)
- **Công việc** (`Tasks.dc.html`, `TasksDark`): tab Task của tôi / Cả sprint; Hiển thị Cây / Danh sách; dòng task có
  trạng thái, hạn (`due.ts`: "Hạn hôm nay", "Quá hạn 1 ngày"), giờ log/ước tính, nhánh/MR/pipeline; bảng chi tiết bên phải
  (Đã log / ước tính, Bạn log theo ngày, Git theo mã Jira, MR đang mở, pipeline gần nhất, comment LinearB chưa resolve
  → "Xem & AI sửa"); "Mở trên Jira". Header có FTE hôm nay.
- **Merge Request** (`MergeRequests.dc.html`): §6.4; chi tiết gồm pipeline, số file thay đổi (+/−), thread chưa resolve,
  danh sách file, thảo luận; Approve… (có xác nhận); Mở trong IDE; Mở trên GitLab.
- **Review LinearB** (`Review.dc.html`, `ReviewRun.dc.html`, `ReviewPush.dc.html`): §6.5. Danh sách MR bên trái
  (repo chưa khai báo trên máy thì ghi rõ, không cho AI sửa); bên phải comment của bot, "Sắp theo file", "Chọn tất cả",
  từng comment có "AI sửa comment này", "Trả lời…", "Resolve, không sửa". Màn chạy: các bước Chọn comment → Agent đang sửa
  → Duyệt & push, log "Đang làm: …", "Dừng agent", "Hủy & xóa worktree", "Yêu cầu sửa lại…", "Duyệt & push…".
- **Sprint** (`Sprint.dc.html`): tổng giờ, FTE, biểu đồ ngày, bảng task theo ngày, lý do đạt/không đạt, công thức FTE.
- **Deploy** (`Deploy.dc.html`): §6.6.
- **Cài đặt** (`Settings.dc.html`): tab như trên, "Kiểm tra kết nối", trạng thái token.
- **Lần mở đầu** (`Onboarding.dc.html`): 4 bước Kết nối Jira → Kết nối GitLab (ghi rõ scope: `read_api` để xem,
  `api` để tạo tag, chạy job, resolve comment) → Repo trên máy (chọn thư mục để quét) → LinearB và agent (username bot,
  agent tìm thấy) → "Mở tg-dock". Mỗi bước "Kiểm tra & tiếp tục" gọi `connection_test`. Thêm (ngoài bản thiết kế):
  nút "Nhập cài đặt từ TaskPilot" ở bước đầu; mở lại được từ Cài đặt.
- **Hệ thống** (`System.dc.html`): tray, thông báo, hộp thoại hệ điều hành — §9.

### 8.5 Trạng thái chung
Mỗi màn có: đang tải (khung xương), thiếu cấu hình (danh sách `MissingItem` + nút tới Cài đặt / nhập token),
lỗi theo loại `UiError` (thông điệp tiếng Việt + Thử lại), rỗng (câu ngắn).
Chuỗi giao diện tiếng Việt, viết thẳng trong component (chưa cần i18n).

## 9. Menu bar / khay, thông báo, hộp thoại

- Tray (bật/tắt trong Cài đặt): icon một màu `design/brand/tg-dock-mark.svg` (macOS template image; Windows icon nhỏ màu).
  Menu (theo `System.dc.html`): Hôm nay (giờ log / chuẩn), MR cần bạn review (N), LinearB (N comment),
  Diff chờ duyệt (lần chạy awaiting_approval), Quá hạn (N task), Làm mới ⌘R, Mở tg-dock ⌘O, Cài đặt, Thoát tg-dock.
  Bấm mục → hiện cửa sổ + `app://navigate`. Tooltip/tiêu đề: "đồng bộ N phút trước".
- Đóng cửa sổ khi tray bật → ẩn cửa sổ (app chạy tiếp); tray tắt → thoát. macOS: ẩn icon Dock khi cửa sổ ẩn
  (`ActivationPolicy::Accessory`), hiện lại khi mở cửa sổ.
- Một phiên bản duy nhất (`single-instance`): mở lần hai → đưa cửa sổ cũ lên.
- Thông báo (bật/tắt từng loại): comment LinearB mới (so với lần làm mới trước), agent sửa xong / lỗi,
  pipeline của tag vừa tạo bị lỗi, MR mới cần tôi review. Bấm thông báo → mở đúng màn.
  Không bắn thông báo trong lần tải đầu tiên sau khi mở app.
- Hộp xác nhận của hệ điều hành (`dialog::confirm`): tạo một tag, chạy job prod, push bản sửa. Job dev/uat và chạy lại job lỗi thì chạy ngay khi bấm.
  Hộp trong app: tạo nhiều tag, approve MR.
- Mở khi đăng nhập máy: `autostart`, mở ẩn (`--hidden`) nếu tray bật.

## 10. Bảo mật

- Token chỉ ở keychain; không vào config, log, sự kiện, lỗi trả về giao diện, biến môi trường của agent.
  Agent chạy với môi trường của người dùng **trừ** các biến tên chứa `GITLAB`/`JIRA`/`TOKEN` do app đặt (app không đặt gì).
- Comment GitLab là dữ liệu không tin cậy: chỉ vào file nhiệm vụ trong vùng rào; dòng lệnh agent cố định.
- Tham số git luôn truyền dạng mảng, không qua shell. Tên nhánh kiểm bằng `git check-ref-format --branch`.
- Mọi thao tác ghi lên GitLab đều được lõi **tính lại từ GitLab** ngay trước khi làm (tag, job, push lease, approve sha).
- `open_url` chỉ mở host Jira/GitLab đã cấu hình (`isAllowedExternalUrl`); link khác trong markdown → hỏi trước khi mở.
- Log: `<app log dir>/tg-dock.log`, xoay vòng 5 × 2 MB, có lọc token (§4).

## 11. Kiểm thử

- **Rust lõi**: dịch test TS sang Rust, giữ dữ liệu mẫu: `jira`, `gitlab`, `deploy`, `sprint`, `taskTree`, `boardService`,
  `diff`, `gitLinks`, `adf`, `http`, `cache`, `config`, `agent`, `janitor`, `resolveCommand`, `urlPolicy`, `format`.
  `fakeFetch.ts` → `wiremock`. Git: test với repo thật trong `tempfile` (bare remote + clone) cho worktree, commit,
  push lease bị từ chối, dọn rác. Agent: lệnh giả (script ghi file) thay cho Claude.
- **Giao diện**: `vitest` cho `lib/*` (copy luôn test cũ của `format`, `markdown`, `diff`); Playwright chụp từng màn với
  `api.ts` giả (dữ liệu giống mockup) ở sáng và tối, so bằng mắt với `design/screens/`.
- **Thủ công trước mỗi bản phát hành**: danh sách kiểm tra trong `docs/release-checklist.md` (đăng nhập Jira Cloud + Server,
  GitLab, tạo tag trên project thử, chạy agent thật trên MR thử, tray/thông báo trên macOS và Windows).
- CI (`ci.yml`): `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, `npm run lint`, `npm test`, `npm run build`,
  `cargo check -p tg-dock-app` trên ubuntu (cần webkit2gtk) — build đầy đủ chạy ở release.

## 12. Đóng gói và phát hành

- `release.yml` chạy khi push tag `v*`, dùng `tauri-apps/tauri-action`:
  macOS universal (`aarch64` + `x86_64`) `.dmg`; Windows x64 `.msi` (WiX) và `-setup.exe` (NSIS). Đưa lên GitHub Release (nháp).
- Ký và notarize macOS: secret `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`,
  `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`. Chưa có → build không ký (người dùng phải bỏ chặn Gatekeeper).
- Ký Windows: tùy chọn (`WINDOWS_CERTIFICATE`); không ký → SmartScreen cảnh báo.
- Icon: sinh bằng `tauri icon design/brand/tg-dock-icon-1024.png`; icon tray từ `tg-dock-mark.svg`.
- Phiên bản: một nguồn ở `src-tauri/Cargo.toml`, script đồng bộ sang `tauri.conf.json` và `ui/package.json`.
- Tự cập nhật: `tauri-plugin-updater`, endpoint `releases/latest/download/latest.json`. Gói cập nhật ký bằng khóa
  minisign (secret `TAURI_SIGNING_PRIVATE_KEY`, khóa công khai ở variable `TAURI_UPDATER_PUBKEY`, CI ghi vào
  `tauri.updater.conf.json`). Ghi chú lấy từ `CHANGELOG.md`. App kiểm tra 20 s sau khi mở và mỗi 6 giờ
  (`system.autoUpdate`); có bản mới thì hiện banner và một thông báo; chỉ tải về khi user bấm. Chi tiết ở `docs/updater.md`.

## 13. Để sau
- `tg-dock-bot`: chạy `ReviewFixRunner` theo lịch, tự push vào nhánh riêng và mở MR thay vì push thẳng.
- Thay logo Jira/GitLab trong icon app nếu phát hành công khai.
- Linux.

## 14. Bản đồ dùng lại task-pilot

| task-pilot | tg-dock | Cách |
|---|---|---|
| `src/core/models.ts` | `crates/core/src/models.rs` | dịch + mở rộng (§5) |
| `src/config.ts` | `crates/core/src/config.rs` | dịch, bỏ start/sessions, thêm khóa mới |
| `src/secrets.ts` | `src-tauri/src/secrets.rs` | viết lại bằng keyring |
| `src/sources/http.ts` | `crates/core/src/http.rs` | dịch |
| `src/sources/jira/{jiraClient,jiraMapper,jiraTasks,sprintReport,adf}.ts` | `crates/core/src/jira/*` | dịch (bỏ transitions) |
| `src/sources/gitlab/{gitlabClient,gitlabMapper,deploy}.ts` | `crates/core/src/gitlab/*` | dịch + thêm MR/approve/diffs/compare |
| `src/core/{boardService,cache,fte,taskTree,dates,async,urlPolicy}.ts` | `crates/core/src/*` | dịch |
| `src/shared/{semver,gitLinks}.ts` | `crates/core/src/*` **và** `ui/src/lib/` | dịch phần lõi cần + copy |
| `src/shared/{pipeline,diff}.ts` | `ui/src/lib/` | copy |
| `src/shared/{format,due,markdown}.ts` | `ui/src/lib/` | copy |
| `src/shared/messages.ts` | `ui/src/bindings/` (sinh) + `api.ts` | thay |
| `src/agent/{reviewFixRunner,git,agentProcess,prompt,resolveCommand,worktreeJanitor,runStore,types,slots}.ts` | `crates/core/src/{git.rs,agent/*}` | dịch, bỏ phần Start |
| `src/agent/{startRunner,startPrompt}.ts`, `src/sessions/*` | — | bỏ |
| `src/panel/*`, `src/extension.ts` | `src-tauri/src/*` | viết lại (lệnh Tauri, tray, hộp thoại) |
| `webview/**` | `ui/src/**` | §8.3 |
| `test/*.test.ts` + `fakeFetch.ts` | `crates/core/tests/*` + `ui/src/**/*.test.ts` | dịch dữ liệu mẫu |

## 15. Quyết định đã tự chọn (người duyệt kiểm tra)

1. Kiểu TS sinh bằng `ts-rs`, không dùng `tauri-specta` (đang RC) — lệnh bọc tay trong `api.ts`.
2. Git qua CLI, không libgit2.
3. File config JSON (không TOML) để nhập từ VS Code dễ và giao diện đọc thẳng.
4. Lệnh và tham số agent chỉ sửa trong file, không qua giao diện.
5. Nhóm thành phần Deploy suy từ đường dẫn project, không lưu riêng.
6. "Có commit mới" dùng compare API, chỉ gọi khi head khác commit của tag.
7. Approve gửi kèm `sha` để GitLab từ chối nếu MR vừa đổi.
8. Bản sửa của agent push thẳng lên nhánh MR với `--force-with-lease` (giống TaskPilot); bỏ tùy chọn squash của TaskPilot.
9. Mặc định trả lời + resolve thread LinearB sau khi push.
10. Poll nền 10 phút cho MR và LinearB; Jira/Sprint/Deploy chỉ tải khi mở màn.
11. Danh sách IDE cho "Mở trong IDE": VS Code (`code`), Kiro (`kiro`), Cursor (`cursor`), hoặc mở thư mục bằng ứng dụng mặc định.

## 16. Còn chờ người dùng xác nhận

Giữ nguyên các mục trong `docs/design-notes.md` → "Quyết định còn chờ xác nhận", thêm:

- Có tài khoản Apple Developer để ký/notarize không? Không có thì bản macOS phải bỏ chặn tay.
- Bản GitLab công ty có từ 15.7 trở lên không (endpoint `…/diffs`)? Spec có đường lùi `…/changes`.
- Approve trên GitLab Free: endpoint có, nhưng `approvals_left`/`required` chỉ có ở Premium — giao diện ẩn "còn N approve" khi thiếu.
