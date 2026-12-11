# Hiện theo những gì đã setup + "Ready for test" — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** App tự ẩn/hiện màn hình theo việc Jira và GitLab đã setup chưa, và có danh sách "Ready for test" theo trạng thái Jira.

**Architecture:** Rust tính hai cờ `setup.jira` / `setup.gitlab` (URL hợp lệ + có token) và gửi trong `SettingsView`; báo cáo sprint gửi thêm toàn bộ issue của sprint. UI có một module `lib/access.ts` quyết định màn hình và nguồn nào được dùng; store, sidebar, dock, palette, phím tắt, điều hướng đều đi qua nó. "Ready for test" lọc ở UI từ issue của sprint theo `jira.readyForTestStatuses`.

**Tech Stack:** Rust (tg-dock-core, ts-rs), Tauri v2, Preact + signals, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-setup-based-access-design.md`

## Global Constraints

- "Đã setup" = Base URL hợp lệ (`is_valid_base_url`) **và** có token. Không dựa vào kết nối thành công.
- Khi **chưa setup gì** (cả hai cờ false): giữ hành vi hiện tại, mọi màn hình hiện (để màn hình "chưa cấu hình" dẫn người dùng đi setup).
- Bản dev (cả hai cờ true): không đổi gì ngoài tab "Ready for test" mới trong Tasks.
- Chữ trên UI bằng tiếng Anh, theo `tg-dock-ui-style`. Thông báo lỗi từ Rust giữ tiếng Việt như code hiện có.
- So khớp tên trạng thái không phân biệt hoa thường, bỏ khoảng trắng đầu/cuối.
- Trước mỗi commit: `cargo fmt --all && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace` và `cd ui && npx tsc --noEmit -p . && npx vitest run && npm run build`. Commit cả `ui/src/bindings/*.ts` do ts-rs sinh.
- Không sửa các chỗ cuộn (`scrollIntoView`) trong Releases/MR/Deploy/FileTree: phần cuộn đang làm ở nhánh khác.

## Review Focus

1. Người dùng xóa token GitLab khi đang ở màn MR → phải về Home, menu cập nhật ngay, không lỗi.
2. Import cấu hình của team dev (có GitLab URL, không token) → vẫn là "chỉ Jira".
3. `?mock=1` với từng chế độ (`&setup=jira`, `&setup=gitlab`) không có màn hình trống hay lỗ trong lưới Home.
4. Phím tắt ⌘1…6 và palette không mở được màn hình bị ẩn; số thứ tự phím tắt theo danh sách đang hiện.
5. Sprint chưa bắt đầu (start > today) → `issues` rỗng, tab "Ready for test" hiện trạng thái rỗng chứ không lỗi.

Mỗi dòng trên có test ở task sở hữu nó (Task 3: 1, 4; Task 1: 2; Task 2: 5; Task 7: 3 kiểm tra bằng ảnh chụp).

---

### Task 1: Cờ setup và khóa cấu hình `jira.readyForTestStatuses` (Rust)

**Files:**
- Modify: `crates/core/src/config/mod.rs` (struct `JiraConfig`, `from_value`, thêm `SetupFlags` + `setup_flags`)
- Modify: `crates/core/src/config/validate.rs` (`PATCH_KEYS`, `check`)
- Modify: `src-tauri/src/state.rs` (`SettingsView`, `settings_view`, `sources_for_key`)
- Test: `crates/core/tests/config.rs`

**Interfaces:**
- Produces:
  - `pub struct SetupFlags { pub jira: bool, pub gitlab: bool }` (serde camelCase, `#[ts(export)]`, trong `config/mod.rs`) → `ui/src/bindings/SetupFlags.ts`
  - `pub fn setup_flags(config: &Config, has_jira_token: bool, has_gitlab_token: bool) -> SetupFlags`
  - `JiraConfig.ready_for_test_statuses: Vec<String>` (`#[serde(default)]`) → TS `readyForTestStatuses: Array<string>`
  - `SettingsView.setup: SetupFlags` → TS `setup: SetupFlags`

- [ ] **Step 1: Write the failing tests** trong `crates/core/tests/config.rs`:

```rust
#[test]
fn setup_needs_a_valid_url_and_a_token() {
    let mut c = Config::default(); // dùng cách tạo config mặc định mà file test này đang dùng
    c.jira.base_url = "https://x.atlassian.net".into();
    assert_eq!(setup_flags(&c, true, false), SetupFlags { jira: true, gitlab: false });
    assert_eq!(setup_flags(&c, false, false).jira, false);
    c.jira.base_url = String::new();
    assert_eq!(setup_flags(&c, true, false).jira, false);
    // GitLab URL luôn có giá trị mặc định: chỉ token quyết định (file import của team không có token).
    assert_eq!(setup_flags(&c, false, true).gitlab, true);
    assert_eq!(setup_flags(&c, false, false).gitlab, false);
}

#[test]
fn ready_for_test_statuses_are_cleaned() {
    let r = validate_patch(&json!({"jira.readyForTestStatuses": [" Ready for test ", "UAT testing", "", "ready for test"]}));
    assert!(r.errors.is_empty());
    assert_eq!(r.values["jira.readyForTestStatuses"], json!(["Ready for test", "UAT testing"]));
    assert!(!validate_patch(&json!({"jira.readyForTestStatuses": "x"})).errors.is_empty());
    // Đọc lại từ file: thiếu khóa → rỗng.
    assert!(Config::from_value(&json!({})).jira.ready_for_test_statuses.is_empty());
}
```

- [ ] **Step 2: Chạy** `cargo test -p tg-dock-core --test config` → FAIL (chưa có `setup_flags`).
- [ ] **Step 3: Implement.** `check("jira.readyForTestStatuses")`: mảng chuỗi, trim, bỏ rỗng, bỏ trùng không phân biệt hoa thường (giữ bản đầu), tối đa 20; sai kiểu → `"Danh sách trạng thái không hợp lệ."`. `from_value` đọc bằng cùng quy tắc làm sạch. Thêm key vào `PATCH_KEYS` sau `"jira.maxResults"`. `setup_flags`: `jira = is_valid_base_url(&c.jira.base_url) && has_jira_token`, `gitlab = is_valid_base_url(&c.gitlab.base_url) && has_gitlab_token`. Trong `src-tauri/src/state.rs`: thêm `setup` vào `SettingsView`; `sources_for_key("jira.readyForTestStatuses")` trả `&[]` (UI tự lọc, không cần tải lại).
- [ ] **Step 4: Chạy** `cargo test --workspace` → PASS; kiểm tra `ui/src/bindings/SetupFlags.ts`, `JiraConfig.ts`, `SettingsView.ts` đã sinh lại.
- [ ] **Step 5: Commit** `git commit -m "Setup flags in SettingsView and the jira.readyForTestStatuses setting"`.

### Task 2: Mọi issue của sprint trong báo cáo sprint (Rust)

**Files:**
- Modify: `crates/core/src/models.rs` (`SprintReport`, thêm `SprintIssue`)
- Modify: `crates/core/src/jira/burndown.rs` (thêm `map_sprint_issues` + unit test cạnh `maps_done_added_and_mine`)
- Modify: `crates/core/src/jira/sprint.rs` (`load_sprint_report` gán `report.issues`; `build_sprint_report` khởi tạo `issues: Vec::new()`)
- Test: `crates/core/src/jira/burndown.rs` (mod tests), `crates/core/tests/sprint.rs`

**Interfaces:**
- Produces:
  - `pub struct SprintIssue { key: String, summary: String, issue_type: String, subtask: bool, status: String, status_category: StatusCategory, assignee: Option<String>, mine: bool, url: String }` (camelCase, ts export; `assignee` optional)
  - `SprintReport.issues: Vec<SprintIssue>` (`#[serde(default)]`) — tất cả issue của sprint, **có** sub-task
  - `pub fn map_sprint_issues(issues: &[Value], me: &Value, base_url: &str) -> Vec<SprintIssue>`

- [ ] **Step 1: Write the failing test** `maps_every_sprint_issue` trong mod tests của `burndown.rs`: 3 issue thô (một story của tôi ở "Ready for Test" category `indeterminate`, một sub-task `issuetype.subtask=true` giao cho người khác có `assignee.displayName = "An"`, một issue không assignee). Assert: đủ 3 (sub-task không bị bỏ), `issues[1].subtask == true`, `issues[1].assignee.as_deref() == Some("An")`, `issues[0].mine`, `issues[0].status == "Ready for Test"`, `issues[0].status_category == StatusCategory::Inprogress`, `issues[2].assignee.is_none()`, `url == "https://j/browse/<key>"`, `issue_type` lấy từ `issuetype.name`.
- [ ] **Step 2: Chạy** `cargo test -p tg-dock-core map` → FAIL.
- [ ] **Step 3: Implement** `map_sprint_issues` (dùng `map_status_category` của `jira/mapper.rs`, `is_same_user` của `jira/sprint.rs` cho `mine`). `BURNDOWN_FIELDS` đã có đủ field cần. Trong `load_sprint_report`, sau `map_burndown`, giữ `map_sprint_issues(&in_sprint, &me, client.base_url())` và gán `report.issues`. Sprint chưa bắt đầu → để rỗng.
- [ ] **Step 4:** Trong test tích hợp hiện có của `crates/core/tests/sprint.rs` dùng `load_sprint_report` (dòng ~358), thêm assert `report.issues.len()` bằng số issue fixture trả cho `sprint = {id}`; trong test sprint chưa bắt đầu (nếu có, nếu không thì bỏ qua) assert `issues.is_empty()`. Chạy `cargo test --workspace` → PASS.
- [ ] **Step 5: Commit** `"Sprint report carries every sprint issue (sub-tasks included)"`.

### Task 3: `lib/access.ts` và nối vào store, menu, phím tắt, palette, điều hướng

**Files:**
- Create: `ui/src/lib/access.ts`, `ui/src/lib/access.test.ts`
- Modify: `ui/src/store.ts` (`setup`, `visibleNav`, `sourcesOf`), `ui/src/components/layout.tsx` (`Side`, `Dock`, `syncState`), `ui/src/components/Palette.tsx` (dòng 29), `ui/src/shortcuts.ts`, `ui/src/lib/nav.ts`, `ui/src/app.tsx` (về Home khi màn hình hiện tại bị ẩn), `ui/src/api.mock.ts` (`setup` trong `settings_get`)

**Interfaces:**
- Consumes: `SettingsView.setup: SetupFlags` (Task 1).
- Produces (trong `lib/access.ts`):
  - `export type Setup = { jira: boolean; gitlab: boolean }`
  - `export function screenAllowed(screen: Screen, setup: Setup): boolean` — `home`, `settings`, `onboarding` luôn true; `tasks`, `sprint`, `releases` cần `jira`; `mr`, `deploy`, `crs`, `review` cần `gitlab`; chưa setup gì → true.
  - `export function sourceAllowed(source: SourceId, setup: Setup): boolean` — `jira`, `sprint` cần `jira`; `gitlab`, `mr`, `linearb`, `deploy`, `cr` cần `gitlab`; chưa setup gì → true.
  - `export function only(setup: Setup): "jira" | "gitlab" | null` — chỉ một trong hai thì trả cái đó, ngược lại null.
- Produces (trong `store.ts`): `export const setup = computed<Setup>(...)` (từ `settings.value?.setup`, mặc định `{jira:false,gitlab:false}`); `export const visibleNav = computed(() => NAV ids lọc theo screenAllowed)` — đặt danh sách NAV ở `store.ts` hoặc giữ ở `layout.tsx` và lọc tại chỗ, miễn Side/Dock/Palette/shortcuts dùng chung một hàm; `sourcesOf(s)` lọc thêm bằng `sourceAllowed`.

- [ ] **Step 1: Write the failing tests** `ui/src/lib/access.test.ts`:

```ts
const J = { jira: true, gitlab: false }, G = { jira: false, gitlab: true }, B = { jira: true, gitlab: true }, N = { jira: false, gitlab: false };
it("jira only hides gitlab screens", () => {
  expect(["home", "tasks", "sprint", "releases", "settings"].every((s) => screenAllowed(s as Screen, J))).toBe(true);
  expect(["mr", "deploy", "crs", "review"].some((s) => screenAllowed(s as Screen, J))).toBe(false);
});
it("gitlab only hides jira screens", () => {
  expect(["tasks", "sprint", "releases"].some((s) => screenAllowed(s as Screen, G))).toBe(false);
  expect(screenAllowed("mr", G) && screenAllowed("home", G)).toBe(true);
});
it("nothing set up or both: everything shows", () => {
  for (const s of ["tasks", "mr", "deploy", "review"] as Screen[]) expect(screenAllowed(s, N) && screenAllowed(s, B)).toBe(true);
});
it("sources follow setup", () => {
  expect(sourceAllowed("sprint", J) && !sourceAllowed("mr", J) && !sourceAllowed("cr", J)).toBe(true);
  expect(only(J)).toBe("jira"); expect(only(B)).toBe(null); expect(only(N)).toBe(null);
});
```

Thêm vào `ui/src/lib/nav.test.ts`: `resolveNavigate({screen:"mr"}, J)` → `{ screen: "home" }` (đổi chữ ký thành `resolveNavigate(payload, setup?: Setup)`; thiếu `setup` thì như cũ).
Thêm vào `ui/src/app.test.tsx` (theo cách file này đang render App với mock): settings có `setup: {jira:true,gitlab:false}` → sidebar không có nút "Merge requests"; đổi setup sang `{jira:true,gitlab:false}` khi `screen.value === "mr"` → `screen.value` thành `"home"`.

- [ ] **Step 2: Chạy** `cd ui && npx vitest run src/lib/access.test.ts src/lib/nav.test.ts src/app.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** `Side`, `Dock`: lặp `visibleNav`. `Palette.tsx:29`: chỉ thêm màn hình được phép, gợi ý phím tắt theo vị trí trong danh sách đang hiện; lệnh "Create deploy tag" và "Fix LinearB comments" chỉ khi `screenAllowed`. `shortcuts.ts`: ⌘1…6 lấy phần tử thứ n của danh sách màn hình được phép (bỏ qua nếu không có). `syncState`: chỉ xét nguồn `sourceAllowed`. `app.tsx`: `useEffect` theo `setup.value` — nếu `!screenAllowed(screen.value, setup.value)` thì `navigate("home")`; truyền `setup.value` vào `resolveNavigate`. Mock: `settings_get` thêm `setup` tính từ `tokens` + URL; tham số URL `?setup=jira|gitlab` ép token tương ứng về rỗng.
- [ ] **Step 4: Chạy** `npx vitest run && npx tsc --noEmit -p .` → PASS.
- [ ] **Step 5: Commit** `"Show screens by what is set up: access rules, nav, palette, shortcuts"`.

### Task 4: "Ready for test": lọc, tab Tasks, Settings, ô trên Home (chỉ Jira)

**Files:**
- Create: `ui/src/lib/readyForTest.ts`, `ui/src/lib/readyForTest.test.ts`
- Modify: `ui/src/lib/taskTree.ts` (`TaskTab` thêm `"ready"`), `ui/src/screens/Tasks.tsx` (tab + danh sách), `ui/src/lib/settingsDraft.ts` (`DRAFT_KEYS` thêm `"jira.readyForTestStatuses"` sau `"jira.maxResults"`), `ui/src/screens/Settings.tsx` (`JiraPanel`, card mới), `ui/src/mock/fixtures.ts` (issues của sprint + trạng thái mẫu)

**Interfaces:**
- Consumes: `SprintReport.issues: SprintIssue[]` (Task 2), `Config.jira.readyForTestStatuses` (Task 1).
- Produces:
  - `export function readyForTest(issues: SprintIssue[], statuses: string[]): SprintIssue[]` — giữ issue có `status` khớp (trim, không phân biệt hoa thường); sắp xếp theo `assignee` (không có assignee xếp cuối) rồi theo key tự nhiên (`PAY-9` trước `PAY-10`).
  - `export function seenStatuses(issues: SprintIssue[]): string[]` — tên trạng thái khác nhau, giữ thứ tự xuất hiện đầu tiên; dùng làm gợi ý trong Settings.

- [ ] **Step 1: Write the failing tests** `readyForTest.test.ts`: với issues `[{key:"A-10",status:"UAT testing",assignee:"Bình"},{key:"A-9",status:"ready for test ",assignee:"Bình"},{key:"A-2",status:"In Progress",assignee:"An"},{key:"A-3",status:"Ready for Test"}]` và statuses `["Ready for test","UAT Testing"]` → keys `["A-9","A-10","A-3"]`; statuses `[]` → `[]`; `seenStatuses` → `["UAT testing","ready for test ","In Progress","Ready for Test"]` đã trim và bỏ trùng không phân biệt hoa thường → `["UAT testing","ready for test","In Progress"]`.
- [ ] **Step 2: Chạy** → FAIL.
- [ ] **Step 3: Implement.**
  - Tasks: thêm tab `{ id: "ready", label: "Ready for test", count }` (đếm = `readyForTest(...).length`, chỉ khi có báo cáo sprint). Tab này không dùng cây task: hiển thị danh sách riêng (card như các list khác): key mono, tiêu đề, `issueType` (+ "Sub-task" nếu `subtask`), pill trạng thái, avatar chữ cái đầu + tên người được giao, bấm dòng → `openExternal(url)`. Trạng thái rỗng: chưa chọn trạng thái → `EmptyBox` "Choose which statuses mean ready for test" + nút "Open Settings" (`navigate("settings")` với tab jira theo cách Settings đang nhận tab); chưa có board → "Pick a Jira board in Settings › Sprint"; không có issue nào → "Nothing is ready for test in this sprint". Nguồn dữ liệu: `board.value.sprint.data`.
  - Settings › Jira: card mới "Ready for test" dưới card "Which tasks": `Chips k="jira.readyForTestStatuses"` placeholder "Add status…", hint "Tasks of the active sprint in these statuses show in Tasks › Ready for test"; dưới ô là các nút gợi ý từ `seenStatuses(board.value?.sprint.data?.issues ?? [])` chưa được chọn (bấm để thêm).
  - Home: chỉ khi `only(setup) === "jira"`, ô thứ ba "MRs to review" được thay bằng ô "Ready for test" (số đếm, phụ đề "in this sprint", bấm → Tasks tab ready). Bản dev giữ nguyên 4 ô (xem Task 7 cập nhật spec).
- [ ] **Step 4: Chạy** `npx vitest run && npx tsc --noEmit -p .` → PASS.
- [ ] **Step 5: Commit** `"Ready for test: Tasks tab, Settings statuses, Home count for Jira-only"`.

### Task 5: Bản chỉ Jira / chỉ GitLab: bỏ phần của nguồn còn lại trong Tasks, Sprint, Releases, Home

**Files:**
- Modify: `ui/src/screens/Tasks.tsx`, `ui/src/screens/Sprint.tsx`, `ui/src/screens/Releases.tsx`, `ui/src/screens/Home.tsx`, `ui/src/styles/proto.css`
- Test: `ui/src/screens/home.test.ts`

**Interfaces:**
- Consumes: `setup`, `only` (Task 3).

- [ ] **Step 1: Write the failing tests** trong `home.test.ts`: tách hàm thuần `export function homeStats(mode: "jira" | "gitlab" | null): StatId[]` trong `Home.tsx` với `type StatId = "due" | "logged" | "reviews" | "fte" | "ready" | "deploys" | "linearb" | "myMrs"`; assert `homeStats(null)` = `["due","logged","reviews","fte"]`, `homeStats("jira")` = `["due","logged","ready","sprintHours"]` (thêm `"sprintHours"` vào `StatId`: "Logged this sprint", `totals.loggedHours` / `totals.expectedHoursToDate`), `homeStats("gitlab")` = `["reviews","deploys","linearb","myMrs"]`.
- [ ] **Step 2: Chạy** → FAIL.
- [ ] **Step 3: Implement.**
  - Tasks (khi `!setup.gitlab` và có Jira): không truyền `gitlab`/`gitlabStatus` vào `TasksBody`; trong `TaskDetail` không hiện `FteToday`, không hiện đoạn "Connect GitLab…/Waiting for GitLab…", không có nút "Open in IDE"; `sub` của Page bỏ chữ "branches and MRs" ("Jira tasks"); `SOURCES` của Tasks chỉ `["jira","sprint"]` qua `sourcesOf` (đã lọc ở Task 3).
  - Sprint (khi `!setup.gitlab`): ẩn khối cảnh báo `!report.fteAvailable`, ẩn các tile FTE (dòng ~89–110) và chữ FTE trong cột ngày/aria-label; giữ giờ log.
  - Releases (khi `!setup.gitlab`): trong `useCtx` đặt `crs = undefined`, `crError = false`, thêm `git: boolean` vào `Ctx`; ẩn tile "Code in release", hàng "Code in release" trong `rel-prog`, legend `rel-legend`, nút mở `RepoRow`, và lý do "mine" dựa trên GitLab. Bộ lọc "My CRs" chỉ dựa vào assignee Jira.
  - Home: hero — nút "Review MR" chỉ khi `setup.gitlab`, nút "Open my tasks" chỉ khi `setup.jira` (chỉ GitLab: nút chính "Review MR"); câu `facts` chỉ gồm phần của nguồn có. Các ô theo `homeStats(only(setup))`. Lưới giữa: chỉ Jira → BurndownCard, "Waiting on you", "Today's work" (không AgentCard, RecentDeploys, MyMrs); chỉ GitLab → "Waiting on you", AgentCard, RecentDeploys, MyMrs (không Burndown, Today's work). Gắn class `home jira-only` / `home git-only` lên `.home` và thêm CSS trong `proto.css` để lưới không thủng ở cả chế độ thường lẫn `.fit` (xem các luật `.grid-mid > ...` dòng ~1168–1174 và ~1560–1564).
- [ ] **Step 4: Chạy** `npx vitest run && npx tsc --noEmit -p . && npm run build` → PASS.
- [ ] **Step 5: Commit** `"Jira-only and GitLab-only views of Tasks, Sprint, Releases and Home"`.

### Task 6: Hướng dẫn lần đầu theo lựa chọn "Bạn dùng gì?"

**Files:**
- Modify: `ui/src/lib/setup.ts` (thêm hàm luồng), `ui/src/lib/setup.test.ts`, `ui/src/screens/Onboarding.tsx`

**Interfaces:**
- Produces (trong `lib/setup.ts`):
  - `export type StepId = "uses" | "repos" | "gitlab" | "jira" | "deploy" | "agent" | "ready"`
  - `export type Uses = "jira" | "gitlab" | "both"`
  - `export function flowFor(uses: Uses): StepId[]` — `both`: `["uses","repos","gitlab","jira","deploy","agent","ready"]`; `jira`: `["uses","jira","ready"]`; `gitlab`: `["uses","repos","gitlab","deploy","agent","ready"]`.
  - `export function afterImport(uses: Uses, hasToken: { jira: boolean; gitlab: boolean }): StepId` — bước token (`gitlab`/`jira`) đầu tiên trong `flowFor(uses)` còn thiếu token; nếu không còn thì bước ngay sau bước token cuối cùng của luồng.

- [ ] **Step 1: Write the failing tests** trong `setup.test.ts`: ba giá trị `flowFor` như trên; `afterImport("both", {jira:false,gitlab:false})` = `"gitlab"`; `afterImport("jira", {jira:false,gitlab:false})` = `"jira"`; `afterImport("both", {jira:false,gitlab:true})` = `"jira"`; `afterImport("gitlab", {jira:false,gitlab:true})` = `"deploy"`; `afterImport("jira", {jira:true,gitlab:false})` = `"ready"`.
- [ ] **Step 2: Chạy** → FAIL.
- [ ] **Step 3: Implement** trong `Onboarding.tsx`: state `step` đổi từ số sang `StepId`; `STEPS` giữ nhãn/icon theo `StepId` (thêm `uses`: nhãn "Your tools", icon `Glyph` "gear"); thanh bước và "Step x of y" chỉ theo `flowFor(uses)`; `go(next)`/Back/Skip đi theo vị trí trong luồng. Bước `uses`: ba thẻ chọn ("Jira and GitLab" — "Developers: tasks, MRs, deploys"; "Jira only" — "BA, BU, PM: tasks, sprint, releases"; "GitLab only"), mặc định `both`; mở lại hướng dẫn khi đã setup thì chọn sẵn theo `setup` hiện có. Bước Jira: sau khi kiểm tra kết nối thành công lần đầu, tải `api.jiraBoards()` và hiện `<select>` "Board" (bắt buộc nếu có board; chọn sẵn `sprint.boardId` nếu đã có) và ô "Ready for test statuses" (nhập cách nhau dấu phẩy, placeholder "Ready for test, UAT testing", có thể để trống); nút chính lúc đó lưu `sprint.boardId` + `jira.readyForTestStatuses` rồi đi tiếp. Import cấu hình: nhảy tới `afterImport(uses, view.hasToken)`. Trang Ready chỉ liệt kê các dòng thuộc luồng đã chọn.
- [ ] **Step 4: Chạy** `npx vitest run && npx tsc --noEmit -p .` → PASS.
- [ ] **Step 5: Commit** `"First-run guide asks which tools you use and only walks those steps"`.

### Task 7: Kiểm tra cuối, ảnh chụp, cập nhật spec và tài liệu

**Files:**
- Modify: `docs/superpowers/specs/2026-12-11-setup-based-access-design.md` (§6: ô Home chỉ ở bản chỉ Jira; bản dev giữ 4 ô — lý do: lưới 4 ô và mục "dev không thấy thay đổi"), `README.md` (đoạn Cài đặt bước 2: nói BA/BU chỉ cần Jira), `docs/HANDOFF.md` (mock `?setup=jira|gitlab`)

- [ ] **Step 1:** Chạy đủ lệnh ở Global Constraints → tất cả PASS.
- [ ] **Step 2:** `cd ui && npx vite --port 1420`, chụp bằng Playwright (deviceScaleFactor 1) Home, Tasks (tab Ready for test), Sprint, Releases ở `?mock=1`, `?mock=1&setup=jira`, `?mock=1&setup=gitlab`, sáng và tối; xem lưới Home không thủng, sidebar đúng danh sách. Tắt server.
- [ ] **Step 3:** Cập nhật spec/README/HANDOFF như trên.
- [ ] **Step 4: Commit** `"Docs: setup-based screens and the Ready for test list"`.
