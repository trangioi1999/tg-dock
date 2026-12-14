# HANDOFF — tg-dock (làm tiếp roadmap M8 → M10)

> Viết cho người, hoặc phiên Claude khác, sẽ làm tiếp. Đọc hết file này trước khi đụng vào code.
> Cập nhật lần cuối: sau commit M10 (đóng gói). Roadmap M0–M10 đã xong; việc còn lại ở §6b. Nhật ký chi tiết nằm ở `.superpowers/progress-all.md`.

## 1. Bối cảnh

- **Repo:** `trangioi1999/tg-dock`. **Nhánh làm việc:** `claude/modest-euler-08mlui`. Chỉ push lên nhánh này và **không tạo PR** khi chủ repo chưa yêu cầu.
- **Kế hoạch:** `docs/superpowers/plans/2026-12-07-tg-dock-roadmap.md` (45 task, từ M0 đến M10).
- **Spec:** `docs/superpowers/specs/2026-12-07-tg-dock-design.md`. Các mục cần cho phần còn lại:
  - §6.5: Review LinearB
  - §6.7: Repo trên máy
  - §9: Menu bar, khay, thông báo
  - §11–12: Phát hành
- **Design:** ảnh ở `design/screens/*.png` (08-Review, 09-ReviewRun, 10-ReviewPush, 13-System, 14-Rail, 17-ReviewRunDark) và file chi tiết `design/canvas/*.dc.html`.
- **Code gốc để dịch sang Rust/TS:** repo `trangioi1999/task-pilot`, clone ở `../task-pilot`. Các file agent nằm ở `src/agent/*.ts`:
  - agentProcess.ts, git.ts, prompt.ts, resolveCommand.ts
  - reviewFixRunner.ts, runStore.ts, slots.ts, types.ts, worktreeJanitor.ts
- **Người dùng:** viết tiếng Việt và muốn "làm hết, xong cái nào commit cái đó".

## 2. Tiến độ

Roadmap M0–M10 đã xong; còn kiểm thử tay trên macOS/Windows và chạy Release thật (§6b).

| Mốc | Trạng thái | Commit chính |
|---|---|---|
| M0–M4 | xong | (xem `git log`) |
| M5 Công việc / Sprint / Cài đặt / Onboarding | xong | 2596167, 0e6335a, 3a36563, 40ce4c2, c22ba50 |
| M6 Merge Request (lệnh + màn + mở IDE) | xong | c4da73b, 31d297b |
| M7.1 + M7.3 Deploy core: plan_id hết hạn 5', xác nhận, theo dõi pipeline | xong | 62f1fdb |
| M7.2 Màn Deploy | xong | b47a9cd |
| M8.1 git cho agent (khóa repo, worktree, staged diff, push lease, squash, xóa worktree) | xong | (xem log) |
| M8.2 agent/process.rs + prompt.rs (tham số, quote cmd, stream-json, timeout, cancel, kill cả cây) | xong | (xem log) |
| M8.3 agent/runner.rs (ReviewFixRunner + trait ReviewFixHost, model ReviewRun/RunStatus) | xong | (xem log) |
| M8.4 agent/store.rs + janitor.rs | xong | (xem log) |
| M8.5a phía Rust: `src-tauri/src/review.rs` (AppHost, setup/shutdown), lệnh `review_*`, sự kiện `runs://update` | xong | (xem log) |
| M8.5b UI — nền tảng: api `review*`, sự kiện `runs://update` → signal `reviewRuns` (store.ts, nạp ở app.tsx), mock chạy giả cả luồng, `lib/review.ts` + test, `focusItem("review")` | xong | (xem log) |
| M8.5c `screens/Review.tsx` (màn danh sách + màn chạy + hộp push) | xong | (xem log) |
| M9 Tray, poll nền, thông báo, autostart | xong (chưa thử tay trên macOS/Windows) | (xem log) |
| M10 Icon, release.yml, version, README | xong (chưa chạy workflow Release thật) | (xem log) |

## 3. Chạy và kiểm tra

Chạy đủ các bước sau trước mỗi commit, tất cả phải đạt.

```bash
cd /home/user/tg-dock && cargo fmt --all && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
```

```bash
cd /home/user/tg-dock/ui && npx tsc --noEmit -p . && npx vitest run && npm run build
```

- **Bindings TS:** `cargo test` (crate core) sinh lại các file `ui/src/bindings/*.ts` bằng ts-rs. Nhớ commit các file này.
- **UI giả lập, không cần Rust:**
  1. Chạy `cd ui && npx vite --port 1420`.
  2. Mở `http://localhost:1420/?mock=1`. Dùng `?mock=empty` để thấy onboarding. Thêm `&setup=jira` hoặc `&setup=gitlab` để giả lập người chỉ setup Jira hoặc chỉ GitLab (luật ở `ui/src/lib/access.ts`).
  3. Dữ liệu giả ở `ui/src/mock/fixtures.ts`, các lệnh giả ở `ui/src/api.mock.ts`.
- **Chụp màn hình:** Playwright có sẵn, `require('playwright')` và `chromium.launch()` là đủ. Chụp cả sáng lẫn tối rồi so với `design/screens`. Muốn ép chế độ tối thì gọi `p.emulateMedia({colorScheme:'dark'})`.

## 4. Kiến trúc và quy ước

### Rust

- **`crates/core` (tg-dock-core):** logic thuần, không phụ thuộc Tauri. Các module chính:
  - `gitlab/{client,mapper,mr,deploy,watch,linearb,dashboard}.rs`
  - `jira/*`, `board.rs` (BoardService)
  - `config/*`: config, validate, import
  - `git.rs`: chạy git bằng mảng tham số, `GIT_TERMINAL_PROMPT=0`; có `ensure_branch_worktree`
  - `repos.rs`, `worktrees.rs`
  - `agent/resolve.rs`: tìm lệnh claude/kiro, probe phiên bản
  - `plans.rs`: PlanStore TTL 5'
  - `ide.rs`, `secrets.rs` (redact)
- **`src-tauri` (tg-dock-app, lib `tg_dock_app_lib`):**
  - `state.rs`: AppState gồm config, tokens, board, log, paths, plans.
  - `commands/{board,settings,mr,deploy,local,system}.rs`, đăng ký trong `lib.rs`.
  - `system.rs`: tray, poll nền, thông báo, autostart (M9).
  - Sự kiện: `board://state` (`SourceChange`), `deploy://watch` (`TagWatch`), `runs://update`, `app://navigate` (`{screen, params?:{focus}}`).
- **Model dùng chung với TS** nằm trong `crates/core/src/models.rs` với `#[derive(TS)] #[ts(export)]` và `#[serde(rename_all="camelCase")]`. Quy tắc kiểu:
  - `Option<_>` dùng `#[serde(default, skip_serializing_if="Option::is_none")] #[ts(optional)]` để TS ra `?:`.
  - `u64` dùng `#[ts(type="number")]`.
- **Lỗi trả về UI** là `UiError { kind, message, status?, retryAfterSeconds? }`, `kind` thuộc `config|auth|forbidden|notFound|rateLimit|timeout|network|http|parse|conflict`. Message viết tiếng Việt.
- **Test:** đặt ở `crates/core/tests/*.rs`. Thay vì wiremock, dùng `FakeTransport` trong tiến trình. Có tokio `test-util` để dùng `start_paused`. Test git dùng repo tạm cộng bare remote; xem `tests/repos.rs` và test `ensure_branch_worktree`.

### UI

UI viết bằng Vite, Preact và @preact/signals, ở `ui/src`.

- **`api.ts`:** map `Commands` (tên lệnh → [args, result]) và object `api`. Mỗi lệnh mới phải thêm ở đây **và** trong `api.mock.ts`.
- **`store.ts`:** các signal `board` và `settings`, cùng `refresh(sources)`, `navigate(screen)`, `toast(text, kind)`.
- **Màn hình:** `screens/*.tsx`, đăng ký trong `screens/index.ts` bằng `registerScreen(id, View)`. Đã đăng ký: tasks, sprint, settings, onboarding, mr, deploy, review.
- **Component dùng chung:**
  - `components/common.tsx`: SourceView, EmptyBox, ErrorBox, Avatar, Ago, `usePersistentState`, `useFocusRequest`, `copyText`, `openExternal`, `goSettings`
  - `components/layout.tsx`: Header, Tabs, Segmented, Dialog, SyncPill
  - `components/DiffView.tsx`: DiffView và HunkRows, dùng cho Review
  - `components/Markdown.tsx`, `components/icons.tsx`
- **Logic thuần:** `lib/*.ts`, luôn có `*.test.ts` đi kèm. Đã có taskTree, taskGit, sprint, settingsDraft, mr, deploy, diff, gitLinks, format, palette, pipeline.
- **CSS:** `styles/tokens.css` (biến `--tp-*` cho sáng và tối) và `styles/app.css`, chia theo khối `/* ---------- xxx screen ---------- */`.

### Commit

- **Mỗi mục một commit:** `feat(...): ... (M8.x)`, rồi thêm một dòng vào `.superpowers/progress-all.md` (ghi "Rulings" cho các quyết định tự đưa ra).
- **Không ghi tên model** trong code hay commit.

## 5. Luật bảo mật (spec)

- **Token:** chỉ nằm trong keychain (`secrets.rs`). Không bao giờ xuất hiện trong config, log, event, lỗi hay UI. Log luôn đi qua `redact`.
- **`open_url`:** chỉ mở host Jira/GitLab đã cấu hình.
- **`agent.*.command` và `agent.*.args`:** không sửa được từ UI.
- **Git:** truyền tham số dạng mảng, không chạy qua shell.
- **Mọi thao tác ghi lên GitLab:** kiểm tra lại với GitLab ngay trước khi ghi (approve gửi kèm sha; deploy dùng plan_id rồi kiểm tra lại tag và head).

## 6. Việc còn lại, chi tiết

### M8 — Review LinearB (lớn nhất, rủi ro nhất)

Nguồn dữ liệu `linearb` đã có (`gitlab/linearb.rs` và `LinearbData { bot, items:[{ mr, threads: ReviewThread[] }] }`), và fixture `linearbData()` cũng đã có.

1. ✅ **M8.1 `git.rs` — ĐÃ XONG:** `repo_lock`/`with_repo_lock`, `create_worktree` (trả lease = sha remote), `staged_diff`, `commit_and_push(dir,msg,branch,lease)` (push bị từ chối thì `reset --soft HEAD~1`, fix vẫn staged), `count_own_commits`, `squash_and_push`, `remove_worktree`. Test: `crates/core/tests/agent_git.rs`. Ghi chú gốc:
   - Khóa theo repo: `Mutex` theo đường dẫn.
   - Tạo worktree cho nhánh nguồn của MR. Có thể dùng lại `ensure_branch_worktree`, thư mục `<worktreeRoot>/<slug>/lb-<iid>-<runId>`.
   - Lấy `git diff --staged`.
   - Commit, rồi `push --force-with-lease=<branch>:<sha gốc>`.
   - Xóa worktree.
   - Test với bare remote: lease phải bị từ chối khi remote đã đổi.
   - Nguồn: `../task-pilot/src/agent/git.ts`.
2. ✅ **M8.2 — ĐÃ XONG:** `agent::process::{build_args, command_of, quote_for_cmd, summarize_claude_event, final_output, run_agent(program,args,cwd,timeout,claude_stream,cancel,on_line) -> AgentOutcome{code,timed_out,stopped,output}}` (unix: process_group + `kill -s KILL -- -pid`; windows: `taskkill /T /F`, `.cmd` chạy qua `cmd /D /S /C`). `agent::prompt::{TASK_FILE=.tg-dock-task.md, AGENT_PROMPT, CONTINUE_NOTE, ReviewFixInput, ReviewComment, build_review_fix_task(input, extra, boundary), new_boundary}`. Test: `tests/agent_process.rs`. Ghi chú gốc:
   - Dựng tham số từ `config.agent.{claude,kiro}`. Với claude: `-p --output-format stream-json --verbose --model X`.
   - `quoteForCmd` cho Windows.
   - Đọc stream-json thành từng bước tóm tắt.
   - Timeout `agent.timeoutMinutes` và kill cả cây tiến trình.
   - Prompt gồm các thread LinearB: path, line, body.
   - Test dùng agent giả là một script shell.
   - Nguồn: agentProcess.ts, prompt.ts.
3. ✅ **M8.3 — ĐÃ XONG:** `agent::runner::ReviewFixRunner<H: ReviewFixHost>` (`new(host) -> Arc`, `start(StartFix)`, `approve(id, reply_and_resolve, squash) -> bool`, `redo(id, extra)`, `pause`, `resume`, `cancel`, `dismiss`, `list`, `snapshot`, `restore(Vec<SavedRun>)`, `worktrees_in_use`, `shutdown`). Host cung cấp: config, load_mr, find_repo, worktree_root, resolve_agent, confirm_push (hộp OS), reply_and_resolve, changed(snapshot) (emit + lưu), log. Model TS: `ReviewRun`, `RunStatus` (preparing/coding/awaiting_approval/pushing/paused/done/failed/cancelled), `RunLogLine`. Push bị từ chối (lease) → quay về awaiting_approval kèm `error`. Test: `tests/agent_runner.rs` (agent giả là script sh + bare remote). Ghi chú gốc:
   - Trạng thái chạy qua: preparing → coding → awaiting_approval (hiện diff để người dùng duyệt) → pushing → done | failed | cancelled.
   - Có retry, cancel, giới hạn song song `agent.maxParallel` (slots.ts), trait `ReviewFixHost` để test.
   - Nguồn: reviewFixRunner.ts, types.ts.
4. ✅ **M8.4 — ĐÃ XONG:** `agent::store::{load, write, restore_run(saved, now), RunStore::new(file).save(&runs)/flush()}` (ghi trễ 400 ms, tmp+rename); `agent::janitor::{clean_orphans(root, in_use) -> OrphanCleanup{removed, kept_with_changes}, main_repo_of, has_changes}` — chỉ dọn thư mục `lb-*` (worktree 'Mở trong IDE' `mr-*` không tự xóa); `worktrees::clean` giờ giữ worktree còn thay đổi chưa push. **Việc còn lại của M8.4 nằm trong M8.5:** gọi `restore`/`clean_orphans` lúc app khởi động và điền `held_worktrees()` = `runner.worktrees_in_use()`. Ghi chú gốc:
   - Lưu các run ra JSON trong thư mục dữ liệu app.
   - Khi app mở lại, run đang dở chuyển sang `paused`.
   - Janitor xóa worktree mồ côi.
   - Sau đó điền `held_worktrees()` trong `src-tauri/src/commands/local.rs` (hiện trả về rỗng) bằng các worktree của run còn sống.
5. ✅ **M8.5a (Rust) — ĐÃ XONG:** `src-tauri/src/review.rs`: `AppHost` (load_mr đọc MR + từng discussion, từ chối MR fork; confirm_push bằng hộp OS; reply+resolve), `setup()` (đọc `review-runs.json` trong app data dir → `restore_run` → `runner.restore`, janitor chạy nền), `shutdown()` gọi ở `RunEvent::Exit`. Lệnh: `review_runs`, `review_start(req:{projectId,mrIid,discussionIds,agent,model?})`, `review_approve(runId, replyAndResolve, squash) -> bool`, `review_redo(runId, extra)`, `review_pause/resume/cancel/dismiss(runId)`. Sự kiện `runs://update` mang `ReviewRun[]`. `worktrees_clean` giữ worktree của run. Thay đổi sau: `approve(id, reply, squash, message: Option<String>)`; host thật **không** hỏi hộp OS nữa vì hộp push trong app (theo ảnh 10-ReviewPush) là bước xác nhận.

6. ✅ **M8.5c — ĐÃ XONG:** `ui/src/screens/Review.tsx` đã đăng ký `registerScreen("review", Review)`. Màn danh sách (MR theo project, cảnh báo chưa có repo → `goSettings("repos")`, thread có checkbox, nhãn loại comment từ `threadKind`, AI sửa / Trả lời… / Resolve, banner phiên đang chạy, thanh đáy Agent/Model), màn chạy (stepper, log `logSteps`, tóm tắt, ghi chú giới hạn, `DiffView` có comment theo dòng, nút theo trạng thái), hộp push (message sửa được, reply+resolve, squash nhớ ở `tg-dock.review.squash`), hộp "Yêu cầu sửa lại…" / "Thử lại…". CSS ở khối `review screen`. Đã chụp sáng/tối với mock.

   Ghi chú gốc:
   - Lệnh `review_start(mrRef, threadIds, agent, model)`, `review_runs`, `review_approve_push(runId)`, `review_cancel`, `review_retry`, `review_discard`. Sự kiện `runs://update`.
   - Màn `screens/Review.tsx`: danh sách MR có thread LinearB, chọn thread, chọn agent, chạy.
   - Màn chạy: log từng bước cùng `DiffView` của staged diff.
   - Hộp push: xác nhận force-with-lease.
   - Đăng ký `registerScreen("review", Review)` và so với ảnh 08, 09, 10, 17.
   - Trong Tasks, nút "Xem & AI sửa" đã `navigate("review")` + `focusItem`; nhớ đọc `useFocusRequest("review"…)`. Kiểu `focus kind` hiện chỉ có `task|mr|deploy`, cần thêm "review".

### M9 — Hệ thống — ✅ ĐÃ XONG

- **Core `notify.rs`** (thuần, test ở `tests/notify.rs`): `Notifier` (`on_mr`, `on_linearb`, `on_runs`; lần đầu chỉ lập mốc, tắt loại nào vẫn cập nhật mốc), `tag_notice`, `poll_tick` (phát hiện máy ngủ dậy khi khoảng cách giữa hai tick > 4×), `tray_summary`/`tray_entries`/`tray_tooltip`/`synced_label`. `NavTarget {screen, params.focus}` là payload của `app://navigate`.
- **Config mới:** `notify.mrReviewNew` (mặc định bật, có toggle trong Cài đặt > Hệ thống).
- **App `src-tauri/src/system.rs`:** tray (feature `tray-icon`, icon template `icons/tray-template.png` trên macOS, icon app ở nơi khác; menu: tiêu đề "tg-dock · đồng bộ N phút trước", Diff chờ duyệt, MR cần review, LinearB, Hôm nay, Quá hạn, Mở ⌘O, Làm mới ⌘R, Cài đặt, Thoát), đóng cửa sổ = ẩn khi `system.tray` bật (macOS chuyển `Accessory`, mở lại `Regular`, `RunEvent::Reopen` hiện cửa sổ), poll nền tick 30 s (lần đầu `ensure([mr, linearb])` sau 5 s; đến hạn `pollMinutes` thì refresh; thức dậy thì refresh cả nguồn đang mở), thông báo bằng `tauri-plugin-notification`, autostart `tauri-plugin-autostart` với `--hidden` (chỉ bản release). Cửa sổ khởi tạo `visible:false`, `setup` quyết định hiện hay ẩn; window-state không khôi phục cờ VISIBLE.
- **Bấm thông báo:** plugin desktop không có callback click, nên app nhớ đích của thông báo cuối và phát `app://navigate` khi cửa sổ được focus trong 15 phút sau đó.
- **UI:** `lib/nav.ts` (`resolveNavigate`) + app.tsx gọi `focusItem`; màn Review nhận focus `run:<id>` để mở thẳng lần chạy.
- **Chưa thử tay:** tray/thông báo/autostart trên macOS và Windows (container chỉ chạy được Linux dưới Xvfb, không có D-Bus).

### M10 — Đóng gói — ✅ ĐÃ XONG

- **Icon:** `npx tauri icon design/brand/tg-dock-icon-1024.png -o src-tauri/icons` (đã có từ M0, chỉ `icon.icns` đổi; bỏ android/ios). Icon tray đơn sắc: `src-tauri/icons/tray-template.png` (44×44, vẽ từ `design/brand/tg-dock-mark.svg`).
- **`package.json` ở gốc:** chỉ chứa `@tauri-apps/cli` (lệnh `npx tauri …`) và script `version:set`.
- **`tauri.conf.json`:** `beforeDevCommand`/`beforeBuildCommand` sửa thành `npm --prefix ui …` (lệnh chạy ở gốc repo; bản cũ `../ui` làm `tauri build` hỏng). Đã thử `npx tauri build --debug --bundles deb` thành công trên Linux.
- **Version:** `node scripts/set-version.mjs <x.y.z>` đặt version cho Cargo.toml (workspace), tauri.conf.json, ui/package.json, package.json; `--check [vX.Y.Z]` chạy trong CI và đầu workflow Release.
- **`.github/workflows/release.yml`:** tag `v*` (hoặc chạy tay với tag có sẵn) → kiểm version → tauri-action trên macos-latest (`--target universal-apple-darwin`) và windows-latest (msi + nsis) → GitHub Release nháp. Secret Apple chỉ được export khi có (thiếu thì build không ký).
- **Tài liệu:** `docs/release-checklist.md`, README có phần Cài đặt và Phát triển.

### Tự cập nhật và thông báo mới — ✅ ĐÃ XONG (1.3.0)

- **Updater** (`src-tauri/src/updater.rs`, `docs/updater.md`): `tauri-plugin-updater`, endpoint `releases/latest/download/latest.json`. Khóa công khai nằm ở `plugins.updater.pubkey` trong `tauri.conf.json`: để trống (bản local không tự cập nhật), CI điền từ variable `TAURI_UPDATER_PUBKEY` vào `tauri.updater.conf.json` (`--config`, kèm `createUpdaterArtifacts`). Kiểm tra 20 s sau khi mở rồi mỗi 6 giờ khi `system.autoUpdate` bật. Lệnh `update_status`/`update_check`/`update_install`, sự kiện `update://state` (`UpdateStatus`). Thông báo hệ thống một lần cho mỗi version. Trước khi khởi động lại gọi `review::shutdown` (Windows qua `on_before_exit`).
- **UI:** `components/Update.tsx` (banner trên mọi màn hình, xác nhận khi AI đang chạy, dòng trạng thái trong Settings › System), `lib/update.ts` + test. Mock: `?update=1`.
- **Release:** job `release` kiểm version và khóa, lấy ghi chú từ `CHANGELOG.md` (`scripts/release-notes.mjs`), tạo **một** Release nháp. Job `build` upload vào nháp đó qua `releaseId`, `updaterJsonPreferNsis: true`.
- **Thông báo:** `Notice` có thêm `kind` (`NoticeKind`: icon + nhãn nút), `meta` (dòng phụ `!iid · project`) và `url`. Windows dùng toast WinRT (`tauri-winrt-notification`): icon tròn `icons/notify/<slug>.png` được ghi vào cache, 2 nút (mở trong app / Mở GitLab), `on_activated` mở đúng màn hình. Các nền tảng khác vẫn dùng plugin (body + meta), bấm vào thì mở màn hình khi cửa sổ được focus.
- **Chưa thử tay:** cập nhật thật giữa hai bản trên macOS và Windows; toast WinRT trên Windows (chỉ đã kiểm tra kiểu với target Windows).

## 6b. Việc còn lại sau roadmap

- Chạy thật workflow Release (push tag `v0.1.0`) và đi hết `docs/release-checklist.md` trên macOS + Windows.
- Thử tay: tray/menu bar, thông báo, autostart, `--hidden`, ngủ/thức trên macOS và Windows; một lần AI sửa thật trên MR thử.
- Ký Windows (chưa cấu hình `certificateThumbprint`/`signCommand`).
- Đã có (sau v0.1.0): Cài đặt › Kết nối có khối "Thiết lập nhanh" — Nhập từ TaskPilot, Nhập từ file… (`config_import_file`: config.json của TG Dock thay toàn bộ, settings.json VS Code/Kiro chỉ lấy key `taskpilot.*`), Mở hướng dẫn lần đầu. Bộ cài NSIS cài theo user (`installMode: currentUser`), không cần admin.

## 7. Bẫy đã gặp

- Struct không derive TS mà vẫn gắn `#[ts(optional)]` thì sẽ lỗi biên dịch.
- Khởi tạo `ValidatedPatch` / `PatchResult` cần `..Default::default()`, vì có trường `field_errors`.
- Phần tử `<span>` rỗng trong flex bị cao 0: set `height:100%` (xem `.change-bar`).
- Trong `Segmented`, tránh để nút bị kéo giãn: đã có `align-self`.
- Worker có thể khởi động lại giữa chừng làm dev server vite chết: chạy lại `npx vite --port 1420`.
- Push đôi khi lỗi TLS: thử lại 2–4 lần.
