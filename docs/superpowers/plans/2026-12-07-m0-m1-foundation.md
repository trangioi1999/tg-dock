# M0–M1: Khung dự án và lõi thuần — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dựng workspace tg-dock (Rust core + Tauri shell + UI Preact) và dịch toàn bộ logic thuần của TaskPilot
(kiểu dữ liệu, semver, ngày, FTE, cây task, chính sách URL, ADF, cấu hình) sang `tg-dock-core`, có test.

**Architecture:** Cargo workspace gồm `crates/core` (thư viện, không phụ thuộc Tauri) và `src-tauri` (app).
`ui/` là Vite + Preact + TS, nhận kiểu dữ liệu sinh từ Rust bằng ts-rs. Mỗi module Rust dịch một file TS của
task-pilot; test Rust dùng đúng dữ liệu mẫu của test TS tương ứng.

**Tech Stack:** Rust stable (edition 2021), serde/serde_json, chrono, regex, url, thiserror, ts-rs 10;
Tauri 2; Vite 6 + Preact 10 + TypeScript 5; GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-07-tg-dock-design.md` (§3 cấu trúc, §4 cấu hình, §5 mô hình, §6.9 phần dịch nguyên).
Roadmap: `docs/superpowers/plans/2026-12-07-tg-dock-roadmap.md` (task M0.1–M1.6).
Nguồn dịch: repo task-pilot (đường dẫn `task-pilot/...` dưới đây). Clone cạnh tg-dock nếu chưa có.

## Global Constraints

- Định danh app `dev.tgdock.app`, tên hiển thị `tg-dock`.
- Mọi struct ra giao diện: `#[serde(rename_all = "camelCase")]`, `#[derive(TS)]`, `#[ts(export, export_to = "../../ui/src/bindings/")]`.
  Tên trường giữ như `task-pilot/src/core/models.ts` (sau camelCase).
- Ngày dạng "YYYY-MM-DD" dùng `chrono::NaiveDate` (serde xuất chuỗi đó); thời điểm dùng `String` ISO 8601 như TaskPilot.
- Chuỗi người dùng đọc (lỗi kiểm tra, nhãn `MissingItem`) chép **nguyên văn tiếng Việt** từ `task-pilot/src/config.ts`.
- Không có trường token nào trong `Config`; khóa patch chứa token bị từ chối như khóa lạ.
- `tg-dock-core` không phụ thuộc `tauri`, `keyring`, hay bất cứ thứ gì của giao diện.
- `cargo clippy --workspace -- -D warnings` và `cargo fmt --check` phải sạch ở cuối mỗi task.

## Review Focus

1. **File cấu hình hỏng hoặc sai một phần** → app vẫn mở với mặc định cho khóa sai, giữ khóa đúng; file hỏng (không parse được)
   được đổi tên thành `config.json.bad` thay vì bị ghi đè im lặng. Test ở Task 8.
2. **Nhập settings VS Code có comment và URL** → bỏ `//…` và `/*…*/` nhưng không cắt `https://` trong chuỗi; dấu phẩy thừa được bỏ qua. Test ở Task 8.
3. **Vòng cha–con trong Jira** (A cha B, B cha A) → không đệ quy vô hạn và **mọi issue vẫn xuất hiện đúng một lần**
   (TaskPilot làm mất cả hai vì không có gốc). Test ở Task 6.
4. **Số phiên bản quá lớn** (`host-v99999999999.0.0`) → coi như không khớp, không panic do tràn số. Test ở Task 4.
5. **Khoảng ngày ngược hoặc quá dài** (`end < start`, sprint 2 năm) → danh sách rỗng / tối đa 366 ngày. Test ở Task 5.

---

### Task 1: Cargo workspace, crate core, CI (M0.1)

**Files:**
- Create: `Cargo.toml`, `rust-toolchain.toml`, `.gitignore` (thêm `target/`, `node_modules/`, `ui/dist/`), `crates/core/Cargo.toml`,
  `crates/core/src/lib.rs`, `crates/core/tests/smoke.rs`, `.github/workflows/ci.yml`

**Interfaces:**
- Produces: crate `tg_dock_core` (package `tg-dock-core`) với `pub const VERSION: &str = env!("CARGO_PKG_VERSION");`

- [ ] **Step 1: Viết test khói**

```rust
// crates/core/tests/smoke.rs
#[test]
fn exposes_version() { assert!(!tg_dock_core::VERSION.is_empty()); }
```

- [ ] **Step 2: Chạy, thấy lỗi** — `cargo test -p tg-dock-core` → FAIL (chưa có workspace/crate).

- [ ] **Step 3: Tạo workspace**
  `Cargo.toml`: `[workspace] resolver = "2"`, `members = ["crates/core"]` (Task 2 thêm `src-tauri`),
  `[workspace.package] version = "0.1.0", edition = "2021", license = "UNLICENSED"`,
  `[workspace.dependencies]`: `serde = { version = "1", features = ["derive"] }`, `serde_json = "1"`, `thiserror = "2"`,
  `chrono = { version = "0.4", default-features = false, features = ["clock", "serde", "std"] }`, `regex = "1"`, `url = "2"`,
  `ts-rs = { version = "10", features = ["chrono-impl", "serde-json-impl"] }`, `tempfile = "3"`.
  `rust-toolchain.toml`: `channel = "stable"`, `components = ["rustfmt", "clippy"]`.
  `crates/core/Cargo.toml` dùng các dependency trên qua `workspace = true`, dev-dependency `tempfile`.

- [ ] **Step 4: Chạy lại** — `cargo test -p tg-dock-core` → PASS.

- [ ] **Step 5: CI** — `.github/workflows/ci.yml`, chạy khi push và PR, `ubuntu-latest`, job `core`:
  `dtolnay/rust-toolchain@stable` (rustfmt, clippy) → `Swatinem/rust-cache@v2` →
  `cargo fmt --all --check` → `cargo clippy -p tg-dock-core --all-targets -- -D warnings` → `cargo test -p tg-dock-core`.

- [ ] **Step 6: Commit** — `git add -A && git commit -m "chore: cargo workspace and core crate with CI"`

---

### Task 2: Tauri app và UI rỗng (M0.2)

**Files:**
- Create: `src-tauri/{Cargo.toml,build.rs,tauri.conf.json,capabilities/default.json}`, `src-tauri/src/{main.rs,lib.rs}`,
  `src-tauri/icons/*` (sinh), `ui/{package.json,index.html,vite.config.ts,tsconfig.json}`, `ui/src/{main.tsx,app.tsx}`,
  `ui/src/app.test.tsx`
- Modify: `Cargo.toml` (members thêm `"src-tauri"`), `.github/workflows/ci.yml` (job `ui`)

**Interfaces:**
- Consumes: `tg_dock_core::VERSION` (Task 1)
- Produces: lệnh Tauri `app_info() -> AppInfo { version: String, os: String }` (khai báo tạm trong `src-tauri/src/lib.rs`;
  M3 chuyển sang `commands/system.rs`). UI có `ui/src/app.tsx` export `App`.

- [ ] **Step 1: Test UI**

```tsx
// ui/src/app.test.tsx  (vitest + @testing-library/preact, môi trường jsdom)
import { render, screen } from "@testing-library/preact";
import { App } from "./app";
it("shows the app name", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "tg-dock" })).toBeTruthy();
});
```

- [ ] **Step 2: Chạy, thấy lỗi** — `npm --prefix ui test` → FAIL (chưa có `App`).

- [ ] **Step 3: Dựng UI** — `ui/package.json`: deps `preact@^10`, `@preact/signals@^1`, `@tauri-apps/api@^2`;
  devDeps `vite@^6`, `@preact/preset-vite`, `typescript@^5`, `vitest`, `jsdom`, `@testing-library/preact`.
  Scripts: `dev`, `build` (`tsc --noEmit && vite build`), `test` (`vitest run`), `lint` (`tsc --noEmit`).
  `vite.config.ts`: preset preact, `server.port = 1420`, `strictPort: true`, `build.outDir = "dist"`, `test.environment = "jsdom"`.
  `App` render `<main><h1>tg-dock</h1></main>`.

- [ ] **Step 4: Chạy lại** — `npm --prefix ui ci && npm --prefix ui test && npm --prefix ui run build` → PASS, có `ui/dist/index.html`.

- [ ] **Step 5: Dựng Tauri** — `src-tauri/Cargo.toml`: package `tg-dock-app`, `tauri = { version = "2" }`, `tauri-build = "2"`,
  `serde`, `tg-dock-core = { path = "../crates/core" }`. `tauri.conf.json`: `productName "tg-dock"`, `identifier "dev.tgdock.app"`,
  `build.frontendDist "../ui/dist"`, `build.devUrl "http://localhost:1420"`, `beforeDevCommand "npm --prefix ../ui run dev"`,
  `beforeBuildCommand "npm --prefix ../ui run build"`, một cửa sổ `main` 1280×820, `minWidth 1080`, `minHeight 700`, tiêu đề "tg-dock".
  `capabilities/default.json`: cửa sổ `main`, quyền `core:default` duy nhất. CSP như spec §7.
  Icon: `npx @tauri-apps/cli icon design/brand/tg-dock-icon-1024.png -o src-tauri/icons`.

- [ ] **Step 6: Kiểm tra build** — Linux cần `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev`.
  Run: `cargo check -p tg-dock-app` → không lỗi. Run (máy có màn hình): `npx @tauri-apps/cli dev` → cửa sổ "tg-dock" hiện tiêu đề.

- [ ] **Step 7: CI** — thêm job `ui` (`actions/setup-node@v4` node 22, `npm --prefix ui ci`, `lint`, `test`, `build`) và job `app`
  (cài gói webkit ở trên, `cargo check -p tg-dock-app`; cần `ui/dist` → chạy `npm --prefix ui ci && npm --prefix ui run build` trước).

- [ ] **Step 8: Commit** — `git add -A && git commit -m "chore: tauri shell and preact ui skeleton"`

---

### Task 3: Kiểu dữ liệu và xuất bindings (M1.1)

**Files:**
- Create: `crates/core/src/models.rs`, `crates/core/tests/bindings.rs`, `ui/src/bindings/*.ts` (sinh), `ui/src/bindings/README.md`
- Modify: `crates/core/src/lib.rs`, `crates/core/Cargo.toml` (`ts-rs`), `.github/workflows/ci.yml`

**Interfaces:**
- Produces (đều `pub`, trong `tg_dock_core::models`): tất cả kiểu liệt kê ở spec §5 "Giữ nguyên" và "Đổi / thêm"
  (trừ `BoardState`, `TaskRun`, `RunStatus`, `BatchTagPlan`, `BatchTagResult`, `TagPlan`, `MrDetail`, `LinearbMr` — để M2/M8 thêm
  cùng logic dùng chúng). Thêm `WeekdayId` (`mon`…`sun`, serde lowercase), `Bump` (`patch|minor|major`, lowercase),
  `Version = [u32; 3]` (type alias, ts `[number, number, number]`), `UiErrorKind` (`config|auth|forbidden|notFound|rateLimit|timeout|network|http|parse`).
- Enum chuỗi trong TS (`"epic" | "standard" | "subtask"`, `PipelineStatus`, `StatusCategory`) → enum Rust với
  `#[serde(rename_all = "camelCase")]` hoặc `lowercase` sao cho chuỗi JSON **giống hệt** TS.
- Trường tùy chọn: `Option<T>` + `#[serde(skip_serializing_if = "Option::is_none")]` + `#[ts(optional)]`.

- [ ] **Step 1: Test vòng JSON** — `crates/core/tests/bindings.rs`:

```rust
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
    assert_eq!(serde_json::to_string(&PipelineStatus::Canceled).unwrap(), "\"canceled\"");
    assert_eq!(serde_json::to_string(&UiErrorKind::RateLimit).unwrap(), "\"rateLimit\"");
}
```
  Thêm một test vòng JSON tương tự cho `SprintDay` (có `date: "2026-12-07"`, `fte: null`) và `DeployComponent`.

- [ ] **Step 2: Chạy, thấy lỗi** — `cargo test -p tg-dock-core --test bindings` → FAIL (chưa có module).

- [ ] **Step 3: Viết `models.rs`** — dịch từng interface của `task-pilot/src/core/models.ts` (bỏ `TaskRun` cũ, `context`
  của BoardState); thêm trường mới của `MergeRequestItem` và `DeployComponent` theo spec §5 (`MrRole`, `Approvals`, `UserRef`,
  `DiffStat`, `BranchAhead`).

- [ ] **Step 4: Chạy lại** — `cargo test -p tg-dock-core` → PASS; ts-rs ghi file vào `ui/src/bindings/`.

- [ ] **Step 5: Chặn lệch bindings trong CI** — job `core` thêm sau test: `git diff --exit-code ui/src/bindings`.
  `ui/src/bindings/README.md`: "Sinh bởi `cargo test -p tg-dock-core`. Không sửa tay."

- [ ] **Step 6: Commit** — `git add -A && git commit -m "feat(core): shared models with generated TS bindings"`

---

### Task 4: Semver tag (M1.2)

**Files:** Create `crates/core/src/semver.rs`, `crates/core/tests/semver.rs` · Modify `lib.rs`

**Interfaces:**
- Consumes: `Version`, `Bump` (Task 3)
- Produces: `parse_tag_version(tag: &str, prefix: &str) -> Option<Version>`, `compare_versions(a: &Version, b: &Version) -> Ordering`,
  `bump_version(v: Version, bump: Bump) -> Version`, `format_version(v: &Version) -> String`,
  `latest_tag<'a, I: IntoIterator<Item = &'a str>>(tags: I, prefix: &str) -> Option<LatestTag>` với
  `pub struct LatestTag { pub tag: String, pub version: Version }`,
  `next_tag(prefix: &str, latest: Option<Version>, bump: Bump) -> String`.

- [ ] **Step 1: Test** — dịch ba `it` của `task-pilot/test/deploy.test.ts:11-31` nguyên giá trị, ví dụ:

```rust
assert_eq!(parse_tag_version("host-v0.2.2-rc1", "host-v"), None);
assert_eq!(latest_tag(["host-v0.2.10","host-v0.2.9","host-v0.10.0-rc","host-v0.2.2"], "host-v").unwrap().tag, "host-v0.2.10");
assert_eq!(next_tag("entitlement-v", Some([0,1,29]), Bump::Patch), "entitlement-v0.1.30");
assert_eq!(next_tag("new-v", None, Bump::Patch), "new-v0.0.1");
```
  Thêm `rejects_overflowing_numbers`: `parse_tag_version("host-v99999999999.0.0", "host-v") == None`; và
  `ignores_leading_plus_or_spaces`: `"host-v+1.0.0"`, `"host-v 1.0.0"` → `None`.

- [ ] **Step 2: Chạy, thấy lỗi** — `cargo test -p tg-dock-core --test semver` → FAIL.
- [ ] **Step 3: Cài đặt** — regex `^(\d+)\.(\d+)\.(\d+)$` trên phần sau prefix; `u32::from_str` lỗi → `None`.
- [ ] **Step 4: Chạy lại** → PASS.
- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat(core): semver tag helpers"`

---

### Task 5: Ngày, FTE, mã Jira trong văn bản (M1.3)

**Files:** Create `crates/core/src/{dates.rs,fte.rs,text.rs}`, `crates/core/tests/{dates_fte.rs,text.rs}` · Modify `lib.rs`

**Interfaces:**
- Consumes: `WeekdayId` (Task 3)
- Produces:
  - `dates`: `local_date(at: &chrono::DateTime<chrono::Local>) -> NaiveDate`, `iso_weekday(d: NaiveDate) -> u32` (1=Th 2…7=CN),
    `weekday_id(d: NaiveDate) -> WeekdayId`, `each_day(start: NaiveDate, end: NaiveDate, max_days: usize) -> Vec<NaiveDate>`,
    `pub const MAX_DAYS: usize = 366`.
  - `fte`: `pub const FTE_FORMULA_DESCRIPTION: &str` (chép nguyên văn từ `task-pilot/src/core/fte.ts:9-10`),
    `day_fte(counted: &[bool]) -> f64`, `sprint_fte(daily: &[f64]) -> Option<f64>`.
  - `text`: `mentions_key(text: Option<&str>, key: &str) -> bool` (khớp cả từ, không phân biệt hoa thường; `BB-1` không khớp `BB-10`).

- [ ] **Step 1: Test**

```rust
// dates_fte.rs
let d = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
assert_eq!(each_day(d("2026-12-05"), d("2026-12-07"), MAX_DAYS).len(), 3);
assert!(each_day(d("2026-12-07"), d("2026-12-01"), MAX_DAYS).is_empty());
assert_eq!(each_day(d("2026-01-01"), d("2027-12-31"), MAX_DAYS).len(), 366);
assert_eq!(weekday_id(d("2026-12-07")), WeekdayId::Mon);
assert_eq!(day_fte(&[]), 0.0);
assert_eq!(day_fte(&[true, false, true, true]), 0.75);
assert_eq!(sprint_fte(&[]), None);
assert_eq!(sprint_fte(&[1.0, 0.5, 0.0]), Some(0.5));
// text.rs — dịch `it("matches whole keys only")` của task-pilot/test/gitLinks.test.ts:16-26 nguyên giá trị
assert!(mentions_key(Some("feature/BB-1-x"), "BB-1"));
assert!(!mentions_key(Some("feature/BB-10-x"), "BB-1"));
assert!(!mentions_key(None, "BB-1"));
```

- [ ] **Step 2: Chạy, thấy lỗi** → FAIL. **Step 3: Cài đặt** (regex của `keyPattern`: `(^|[^A-Za-z0-9])<escaped>(?![0-9])` — crate
  `regex` không có lookahead, dùng `(^|[^A-Za-z0-9])<escaped>([^0-9]|$)` với `(?i)`). **Step 4: Chạy lại** → PASS.
- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat(core): dates, FTE and Jira key matching"`

---

### Task 6: Cây task (M1.4)

**Files:** Create `crates/core/src/task_tree.rs`, `crates/core/tests/task_tree.rs` · Modify `lib.rs`

**Interfaces:**
- Consumes: `TaskItem`, `TaskTreeNode`, `StatusCategory`, `IssueLevel` (Task 3)
- Produces: `compare_keys(a: &str, b: &str) -> Ordering`, `build_task_tree(issues: &HashMap<String, TaskItem>) -> Vec<TaskTreeNode>`,
  `progress_of(node: &TaskTreeNode, issues: &HashMap<String, TaskItem>) -> Progress` (`pub struct Progress { pub done: u32, pub total: u32 }`),
  `descendant_keys(node: &TaskTreeNode) -> Vec<String>`.

- [ ] **Step 1: Test** — dịch `describe("buildTaskTree")` của `task-pilot/test/taskTree.test.ts:34-62` (cùng 8 issue):
  gốc `["BB-9","BB-10","BB-151","BB-200"]`; con của `BB-12` là `["BB-142","BB-143","BB-145"]`; `progress_of(tree[1]) == {done:1,total:3}`;
  `["BB-10","BB-9","AA-100"]` sắp thành `["AA-100","BB-9","BB-10"]`. Thêm `parent_cycle_keeps_every_issue`:
  `A(parent B)`, `B(parent A)`, `C` → tổng số nút trong cây (đệ quy) là 3, mỗi key một lần.
- [ ] **Step 2: Chạy, thấy lỗi** → FAIL.
- [ ] **Step 3: Cài đặt** — như `task-pilot/src/core/taskTree.ts`; sau khi dựng từ các gốc, issue nào chưa thấy (do vòng)
  thì lấy làm gốc thêm, theo `compare_keys`, rồi dựng tiếp với cùng tập `seen`.
- [ ] **Step 4: Chạy lại** → PASS. **Step 5: Commit** — `git add -A && git commit -m "feat(core): Jira task tree"`

---

### Task 7: Chính sách URL và ADF (M1.5)

**Files:** Create `crates/core/src/{url_policy.rs,jira/mod.rs,jira/adf.rs}`, `crates/core/tests/{url_policy.rs,adf.rs}` · Modify `lib.rs`

**Interfaces:**
- Produces: `is_allowed_external_url(url: &str, allowed_base_urls: &[String]) -> bool`;
  `jira::adf::adf_to_text(input: &serde_json::Value) -> String` (`Value::Null` → `""`, `Value::String` → trim).

- [ ] **Step 1: Test** — dịch toàn bộ `task-pilot/test/urlPolicy.test.ts` (2 `it`, cùng `bases` và 10 URL) và
  `task-pilot/test/adf.test.ts` (5 `it`, cùng tài liệu ADF và chuỗi kỳ vọng, vd. `"Hello **bold** and `code`\n\n[docs](https://x.test)\nnext line"`).
- [ ] **Step 2: Chạy, thấy lỗi** → FAIL.
- [ ] **Step 3: Cài đặt** — URL dùng crate `url` (`Url::parse`, so `host_str()` không phân biệt hoa thường, `port_or_known_default()`
  không dùng: so `port()` như TS); ADF dịch nguyên `task-pilot/src/sources/jira/adf.ts`.
- [ ] **Step 4: Chạy lại** → PASS. **Step 5: Commit** — `git add -A && git commit -m "feat(core): external URL policy and ADF to text"`

---

### Task 8: Cấu hình (M1.6)

**Files:** Create `crates/core/src/config/{mod.rs,validate.rs,store.rs,import.rs}`, `crates/core/tests/config.rs`,
`crates/core/tests/fixtures/vscode-settings.jsonc` · Modify `lib.rs`

**Interfaces:**
- Consumes: `WeekdayId`, `MissingItem` (Task 3)
- Produces:
  - `pub struct Config { version: u32, jira: JiraConfig, gitlab: GitLabConfig, sprint: SprintConfig, cache: CacheConfig,
    deploy: DeployConfig, repos: Vec<RepoLink>, review: ReviewConfig, agent: AgentConfig, ui: UiConfig, system: SystemConfig,
    notify: NotifyConfig }` — trường và mặc định đúng như JSON ở spec §4; `DeployComponentConfig { name, project, tag_prefix,
    icon: Option<String>, color: Option<String> }`, `DeployPreset { name, components: Vec<String> }`, `RepoLink { path, project }`,
    `JiraDeployment { Cloud, Server }`, `AgentKind { Claude, Kiro }`, `Theme { System, Light, Dark }`.
    `DEFAULT_JQL` và tham số `agent.claude.args` / `agent.kiro.args` chép từ `task-pilot/src/config.ts` (`DEFAULT_AGENT`).
  - `Config::from_value(v: &serde_json::Value) -> Config` — đọc khoan dung như `readConfig`: khóa sai kiểu/giá trị → mặc định, kẹp số.
  - `validate_patch(patch: &serde_json::Value) -> ValidatedPatch` với `pub struct ValidatedPatch { pub values: serde_json::Map<String, Value>, pub errors: Vec<String> }`;
    khóa cho phép (dạng chấm): các khóa của `VALIDATORS` trong task-pilot **trừ** `start.*`, `sessions.*`; **cộng** `deploy.presets`,
    `repos`, `review.linearbBot`, `review.worktreeRoot`, `agent.timeoutMinutes`, `agent.claude.model`, `ui.theme`, `system.tray`,
    `system.launchAtLogin`, `system.pollMinutes` (1–120), `notify.linearbNew`, `notify.agentDone`, `notify.tagPipelineFailed`.
  - `Config::apply(&mut self, values: &serde_json::Map<String, Value>)`.
  - `jira_missing(&Config, has_token: bool) -> Vec<MissingItem>`, `gitlab_missing`, `sprint_missing`, `deploy_missing` — nhãn và `action` chép nguyên văn.
  - `ConfigStore::new(path: PathBuf)`, `ConfigStore::load(&self) -> Config` (không có file → mặc định; không parse được → đổi tên
    thành `config.json.bad`, trả mặc định), `ConfigStore::save(&self, cfg: &Config) -> std::io::Result<()>` (ghi `config.json.tmp` rồi `rename`).
  - `import::from_vscode_settings(text: &str) -> ValidatedPatch` — bỏ comment JSONC và dấu phẩy thừa, lấy khóa `taskpilot.*`,
    bỏ tiền tố, cho qua `validate_patch`; khóa task-pilot không còn dùng (`start.*`, `sessions.*`, `agent.claude.args`…) bị lặng lẽ bỏ qua, không tính lỗi.

- [ ] **Step 1: Test** — dịch 9 `it` của `task-pilot/test/config.test.ts` nguyên giá trị (đầu vào dạng JSON lồng nhau thay cho khóa chấm
  khi đi qua `from_value`; dạng khóa chấm khi đi qua `validate_patch`). Ví dụ phải có:

```rust
let c = Config::from_value(&json!({}));
assert_eq!(c.gitlab.base_url, "https://gitlab.com");
assert_eq!(c.sprint.work_days, vec![Mon, Tue, Wed, Thu, Fri]);
let ids: Vec<_> = jira_missing(&c, false).into_iter().map(|m| m.id).collect();
assert_eq!(ids, ["jira.baseUrl", "jira.email", "jira.token"]);
let r = validate_patch(&json!({"jira.baseUrl":"ftp://x","jira.jql":"  ","jira.maxResults":2.5,
    "sprint.workDays":[],"cache.ttlSeconds":"300","jira.token":"nope"}));
assert!(r.values.is_empty()); assert_eq!(r.errors.len(), 6);
```
  Thêm:
  - `corrupt_file_is_kept_aside`: ghi `{oops` vào `config.json` trong `tempfile::tempdir()`, `load()` trả mặc định và có `config.json.bad`.
  - `save_then_load_round_trips`: đổi `jira.baseUrl`, `deploy.presets`, `save`, `load` → bằng nhau.
  - `import_keeps_urls_inside_strings`: fixture `vscode-settings.jsonc` có comment `//`, `/* */`, dấu phẩy cuối, `"taskpilot.jira.baseUrl": "https://acme.atlassian.net/"`,
    `"taskpilot.sessions.gridSize": 4`, `"editor.fontSize": 13` → `values["jira.baseUrl"] == "https://acme.atlassian.net"`, `errors` rỗng, không có khóa `editor.*`/`sessions.*`.
  - `unknown_patch_key_is_rejected`: `{"gitlab.token":"x"}` → 1 lỗi `Không cho phép thay đổi "gitlab.token".`
  - `poll_minutes_range`: `system.pollMinutes` 0 và 121 bị từ chối, 10 nhận.

- [ ] **Step 2: Chạy, thấy lỗi** — `cargo test -p tg-dock-core --test config` → FAIL.
- [ ] **Step 3: Cài đặt** theo `task-pilot/src/config.ts`. Bỏ comment JSONC bằng máy trạng thái một lượt (trong chuỗi / ngoài chuỗi / thoát `\`),
  rồi bỏ dấu phẩy đứng trước `}` hoặc `]` (ngoài chuỗi). Lỗi kiểm tra cho khóa mới viết cùng giọng, ví dụ
  `"Chu kỳ kiểm tra phải từ 1 đến 120 phút."`.
- [ ] **Step 4: Chạy lại** → PASS; `cargo clippy --workspace --all-targets -- -D warnings` sạch.
- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat(core): config read, validate, store and TaskPilot import"`

---

## Hết M0–M1

Kiểm tra cuối: `cargo test --workspace`, `npm --prefix ui test`, `git diff --exit-code ui/src/bindings`, CI xanh.
Tiếp theo: viết plan chi tiết M2 (nguồn dữ liệu) theo roadmap.
