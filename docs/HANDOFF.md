# HANDOFF — tg-dock (làm tiếp roadmap M8 → M10)

> Viết cho người, hoặc phiên Claude khác, sẽ làm tiếp. Đọc hết file này trước khi đụng vào code.
> Cập nhật lần cuối: sau commit M7.2 (màn Deploy). Nhật ký chi tiết từng mục nằm ở `.superpowers/progress-all.md`.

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

Khoảng 75% khối lượng đã xong (tính theo cỡ S/M/L).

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
| **M8.5c `screens/Review.tsx` (màn danh sách + màn chạy + hộp push)** | **CHƯA — làm tiếp ở đây** | — |
| **M9 Tray, poll nền, thông báo, autostart** | **chưa** | — |
| **M10 Icon, release.yml, version, README** | **chưa** | — |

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
  2. Mở `http://localhost:1420/?mock=1`. Dùng `?mock=empty` để thấy onboarding.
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
  - Sự kiện: `board://state` (`SourceChange`), `deploy://watch` (`TagWatch`), `app://navigate`.
- **Model dùng chung với TS** nằm trong `crates/core/src/models.rs` với `#[derive(TS)] #[ts(export)]` và `#[serde(rename_all="camelCase")]`. Quy tắc kiểu:
  - `Option<_>` dùng `#[serde(default, skip_serializing_if="Option::is_none")] #[ts(optional)]` để TS ra `?:`.
  - `u64` dùng `#[ts(type="number")]`.
- **Lỗi trả về UI** là `UiError { kind, message, status?, retryAfterSeconds? }`, `kind` thuộc `config|auth|forbidden|notFound|rateLimit|timeout|network|http|parse|conflict`. Message viết tiếng Việt.
- **Test:** đặt ở `crates/core/tests/*.rs`. Thay vì wiremock, dùng `FakeTransport` trong tiến trình. Có tokio `test-util` để dùng `start_paused`. Test git dùng repo tạm cộng bare remote; xem `tests/repos.rs` và test `ensure_branch_worktree`.

### UI

UI viết bằng Vite, Preact và @preact/signals, ở `ui/src`.

- **`api.ts`:** map `Commands` (tên lệnh → [args, result]) và object `api`. Mỗi lệnh mới phải thêm ở đây **và** trong `api.mock.ts`.
- **`store.ts`:** các signal `board` và `settings`, cùng `refresh(sources)`, `navigate(screen)`, `toast(text, kind)`.
- **Màn hình:** `screens/*.tsx`, đăng ký trong `screens/index.ts` bằng `registerScreen(id, View)`. Đã đăng ký: tasks, sprint, settings, onboarding, mr, deploy. **Còn thiếu "review"** (hiện là Placeholder).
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

   **ĐANG DỞ — M8.5c, việc tiếp theo cụ thể:** viết `ui/src/screens/Review.tsx` rồi `registerScreen("review", Review)` trong `screens/index.ts`. Đã có sẵn: `api.reviewStart({projectId, mrIid, discussionIds, agent, model?})`, `api.reviewApprove(runId, replyAndResolve, squash, message|null)`, `reviewRedo/Pause/Resume/Cancel/Dismiss(runId)`, signal `reviewRuns` (store), `lib/review.ts` (`groupByProject`, `hasRepo`, `activeRunOf`, `latestRunOf`, `sortThreads`, `stepOf`, `STATUS_LABEL/TONE`, `defaultMessage`, `statTotals`), mock (`?mock=1`: start → coding → awaiting_approval sau ~4 s với `fx.agentDiff()`). Bố cục cần làm:
   - **Màn danh sách (ảnh 08):** Header "Review LinearB" với phụ đề "N comment chưa resolve · M MR · chọn comment để AI sửa", bên phải chip tên bot và `SyncPill(["linearb"])`. Cột trái liệt kê MR theo project (`board.linearb.data`); MR chưa khai báo repo thì hiện cảnh báo và link `goSettings("repos")`. Cột phải: tiêu đề MR, nhánh, pipeline, "Repo trên máy", ô "Chọn tất cả", từng thread có checkbox và các nút "AI sửa comment này", "Trả lời…" (`api.mrReply`), "Resolve, không sửa" (`api.mrResolve` rồi `refresh(["linearb"])`). Thanh đáy: chọn Agent (claude/kiro), Model (`settings.config.agent.claude.models`), nút "AI sửa N comment" → `reviewStart` rồi mở màn chạy. MR đang có run thì hiện banner "Phiên AI sửa: <trạng thái> — Mở".
   - **Màn chạy (ảnh 09, tối là 17):** nút quay lại, tiêu đề "AI sửa N comment LinearB", stepper "Chọn comment — AI đã sửa — Duyệt & push". Cột trái "Lần chạy" gồm `run.log`, "Agent tóm tắt" (`run.summary`), ghi chú "Agent không được commit, push hay đọc .env. Thời gian tối đa X phút", và lỗi nếu có. Cột phải `DiffView diff={run.diff} notesFor={path => threads của run theo path}`. Thanh đáy đổi theo trạng thái: coding → Tạm dừng/Hủy; awaiting_approval → "Hủy & xóa worktree", "Yêu cầu sửa lại…" (hộp nhập → `reviewRedo`), "Duyệt & push…"; paused → Tiếp tục/Hủy; failed → Thử lại (`reviewRedo`)/Đóng (`reviewDismiss`); done → Đóng.
   - **Hộp push (ảnh 10):** Repo, Nhánh, Thay đổi (`statTotals(run.diffStat)`); textarea message (mặc định `defaultMessage(run)`); checkbox "Trả lời và resolve N comment" (mặc định bật); checkbox "Gộp nhánh thành 1 commit · force push" (nhớ trong localStorage). Nút "Commit & push" → `reviewApprove`; lỗi lease thì toast, run quay về awaiting_approval kèm `error`.
   - Đọc `useFocusRequest("review", "projectId:iid")` để chọn MR (nút "Xem & AI sửa" ở màn Công việc đã gửi đúng kind này).
   - Chụp sáng/tối và so với ảnh 08, 09, 10, 17. CSS đặt ở khối `/* ---------- review screen ---------- */` trong app.css.

   Ghi chú gốc:
   - Lệnh `review_start(mrRef, threadIds, agent, model)`, `review_runs`, `review_approve_push(runId)`, `review_cancel`, `review_retry`, `review_discard`. Sự kiện `runs://update`.
   - Màn `screens/Review.tsx`: danh sách MR có thread LinearB, chọn thread, chọn agent, chạy.
   - Màn chạy: log từng bước cùng `DiffView` của staged diff.
   - Hộp push: xác nhận force-with-lease.
   - Đăng ký `registerScreen("review", Review)` và so với ảnh 08, 09, 10, 17.
   - Trong Tasks, nút "Xem & AI sửa" đã `navigate("review")` + `focusItem`; nhớ đọc `useFocusRequest("review"…)`. Kiểu `focus kind` hiện chỉ có `task|mr|deploy`, cần thêm "review".

### M9 — Hệ thống

- **M9.1 Tray/menu bar:**
  - Bật feature `tray-icon` của tauri.
  - Menu theo `design/canvas/System.dc.html` / `design/screens/13-System.png`.
  - Đóng cửa sổ thì chỉ ẩn khi `config.system.tray` bật.
  - Trên macOS dùng `ActivationPolicy::Accessory`.
- **M9.2 Poll nền mỗi `system.pollMinutes`:**
  - Refresh MR và LinearB.
  - So sánh lần tải trước với lần sau để bắn thông báo: có thread LinearB mới, agent xong, pipeline của tag lỗi (`notify.*` trong config).
  - Không bắn ở lần tải đầu. Khi máy thức dậy thì làm mới.
  - Viết phần so sánh thành hàm thuần trong core rồi test.
- **M9.3:**
  - Thông báo bằng `tauri-plugin-notification`; bấm vào thì phát `app://navigate`. `events.ts` đã có kiểu `app://navigate`, App cần lắng nghe.
  - Autostart bằng `tauri-plugin-autostart` với đối số `--hidden`, theo `system.launchAtLogin`. Toggle trong Settings > Hệ thống đã có.

### M10 — Đóng gói

- **M10.1:** chạy `npx tauri icon design/brand/tg-dock-icon-1024.png`, thêm icon tray đơn sắc.
- **M10.2:** `.github/workflows/release.yml` dùng tauri-action: dmg universal, msi + nsis, ký/notarize nếu có secret. Tag `v*` tạo GitHub Release nháp.
- **M10.3:** đồng bộ version giữa `Cargo.toml` workspace, `src-tauri/tauri.conf.json` và `ui/package.json`; viết `docs/release-checklist.md`; README phần cài đặt.

## 7. Bẫy đã gặp

- Struct không derive TS mà vẫn gắn `#[ts(optional)]` thì sẽ lỗi biên dịch.
- Khởi tạo `ValidatedPatch` / `PatchResult` cần `..Default::default()`, vì có trường `field_errors`.
- Phần tử `<span>` rỗng trong flex bị cao 0: set `height:100%` (xem `.change-bar`).
- Trong `Segmented`, tránh để nút bị kéo giãn: đã có `align-self`.
- Worker có thể khởi động lại giữa chừng làm dev server vite chết: chạy lại `npx vite --port 1420`.
- Push đôi khi lỗi TLS: thử lại 2–4 lần.
