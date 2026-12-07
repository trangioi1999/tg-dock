# tg-dock — Roadmap và danh sách task

Spec: `docs/superpowers/specs/2026-12-07-tg-dock-design.md` (gọi tắt "spec", số § là mục trong spec).
Code nguồn để dịch / copy: repo `task-pilot` (đường dẫn trong bảng là tương đối với gốc task-pilot).

Mỗi giai đoạn (M) cho ra phần mềm chạy và test được. Giai đoạn nào bắt đầu thì viết plan chi tiết
riêng (`docs/superpowers/plans/2026-12-07-m<N>-*.md`) theo cùng khuôn với plan M0–M1.
Cỡ: S ≈ ½ ngày, M ≈ 1 ngày, L ≈ 2–3 ngày (một người đã quen Rust + Preact).

```
M0 Khung ─► M1 Lõi thuần ─► M2 Nguồn dữ liệu ─► M3 Shell Tauri ─► M4 UI nền ─┬─► M5 Công việc, Sprint, Cài đặt, Mở đầu
                                                                            ├─► M6 Merge Request
                                                                            ├─► M7 Deploy
                                                                            ├─► M8 Review LinearB
                                                                            └─► M9 Hệ thống (tray, thông báo)
M10 Đóng gói: bắt đầu được sau M3, xong sau cùng.
```
M5–M9 làm song song được sau M4 (mỗi cái đụng màn hình và module lõi riêng).

---

## M0 — Khung dự án · plan chi tiết: `2026-12-07-m0-m1-foundation.md`

| ID | Việc | Nguồn task-pilot | Xong khi | Cỡ |
|---|---|---|---|---|
| M0.1 | Cargo workspace, `crates/core`, toolchain, `.gitignore`, CI chạy `fmt`/`clippy`/`test` cho core | — | CI xanh trên PR | S |
| M0.2 | `src-tauri` (Tauri v2) + `ui/` (Vite + Preact + TS), cửa sổ trống "tg-dock", icon từ `design/brand/` | `package.json` (phiên bản Preact) | `npm --prefix ui run build` và `cargo check -p tg-dock-app` đạt | M |

## M1 — Lõi thuần (không mạng) · cùng plan với M0

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M1.1 | `models.rs` + xuất kiểu TS bằng ts-rs vào `ui/src/bindings/` | `src/core/models.ts` | test xuất kiểu chạy, bindings commit, không lệch | M |
| M1.2 | `semver.rs` | `src/shared/semver.ts`, `test/deploy.test.ts` (semver) | 3 nhóm test dịch đạt | S |
| M1.3 | `dates.rs`, `fte.rs`, `text.rs` (`mentions_key`) | `src/core/{dates,fte}.ts`, `src/shared/gitLinks.ts:9-16` | test đạt | S |
| M1.4 | `task_tree.rs` | `src/core/taskTree.ts`, `test/taskTree.test.ts` | test đạt + vòng cha–con | S |
| M1.5 | `url_policy.rs`, `adf.rs` | `src/core/urlPolicy.ts`, `src/sources/jira/adf.ts` + test | test đạt | S |
| M1.6 | `config.rs`: đọc, kiểm tra, patch, thiếu gì, lưu nguyên tử, nhập từ TaskPilot | `src/config.ts`, `test/config.test.ts` | test đạt | L |

## M2 — Nguồn dữ liệu (HTTP, Jira, GitLab) — chỉ đọc + các lệnh ghi có kiểm tra lại

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M2.1 | `http.rs`: client, auth Jira/GitLab, phân loại lỗi, Retry-After, thử lại GET, hủy, phân trang `X-Next-Page`, log không lộ token | `src/sources/http.ts`, `test/http.test.ts`, `test/fakeFetch.ts` | 12 test dịch sang wiremock đạt | M |
| M2.2 | `jira/client.rs` + `mapper.rs` + `tasks.rs` (search Cloud/Server, myself, worklog, sprint, boards) | `src/sources/jira/{jiraClient,jiraMapper,jiraTasks}.ts`, `test/jira.test.ts`, `test/taskTree.test.ts` (loadJiraData) | test đạt | M |
| M2.3 | `jira/sprint.rs` (`build_sprint_report`, `load_sprint_report`) | `src/sources/jira/sprintReport.ts`, `test/sprint.test.ts` | 11 test đạt | M |
| M2.4 | `gitlab/client.rs` + `mapper.rs`: dashboard, chỉ mục MR theo mã Jira, push events, pipelines | `src/sources/gitlab/{gitlabClient,gitlabMapper}.ts`, `test/gitlab.test.ts`, `test/gitLinks.test.ts` (phần gọi API) | test đạt | L |
| M2.5 | `gitlab/mr.rs`: 3 danh sách MR, gộp vai trò, approvals, chi tiết, diffs (+ lùi `/changes`), discussions, reply, comment, approve(sha), unapprove, resolve | mở rộng `gitlabClient.ts`; spec §6.4 | test wiremock: gộp/tab, sắp "chưa approve trước", 409 khi sha đổi | L |
| M2.6 | `gitlab/linearb.rs`: thread của bot chưa resolve trên MR tôi tạo/được giao | `mapReviewThreads` (`gitlabClient.ts:73`); spec §6.5 | test lọc theo tác giả, lỗi một MR không chặn MR khác | S |
| M2.7 | `gitlab/deploy.rs`: load (tag, nhánh, pipeline, stage, `ahead` qua compare), plan/create một tag, plan/create lô, plan/run job | `src/sources/gitlab/deploy.ts`, `mapStages`/`jobAction`, `test/deploy.test.ts`; spec §6.6 | 16 test dịch + test lô (bỏ qua có lý do, dừng khi tag/nhánh đổi, một lỗi không chặn cái khác) | L |
| M2.8 | `board.rs`: cache TTL theo nguồn, ensure/refresh/invalidate, hủy lần tải cũ, `MissingItem`, `test_connection` | `src/core/{boardService,cache}.ts`, `test/{boardService,cache}.test.ts` | 14 test dịch đạt | M |

## M3 — Shell Tauri

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M3.1 | `secrets.rs` (keyring, `TokenProvider`), `state.rs` (Config + BoardService + store), log có lọc token | `src/secrets.ts` | test lọc log; nhập/xóa token thủ công trên macOS + Windows | M |
| M3.2 | Lệnh `board_*`, `settings_*`, `token_*`, `connection_test`, `jira_boards`, `gitlab_projects`, `open_url`, `app_info`; sự kiện `board://state` | `src/panel/boardPanel.ts`, `messageGuard.ts` | gọi được từ console devtools; `open_url` từ chối host lạ | M |
| M3.3 | Capabilities tối thiểu + CSP (spec §7), `single-instance`, `window-state`, kích thước cửa sổ | — | app mở, lần mở thứ hai đưa cửa sổ cũ lên | S |

## M4 — UI nền

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M4.1 | `styles/tokens.css` sáng/tối từ bản thiết kế, font đóng gói, `data-theme`, giảm chuyển động | `design/canvas/*.dc.html`, `*Dark.dc.html`, `Motion.dc.html` | trang mẫu token hiển thị đúng hai theme | M |
| M4.2 | `api.ts`, `events.ts`, `store.ts` (signals), `api.mock.ts` cho chế độ xem thử | `webview/main.tsx`, `webview/vscode.ts` | `npm run dev:mock` chạy không cần Rust | M |
| M4.3 | Copy `lib/` (format, due, gitLinks, pipeline, diff, markdown) + test vitest cũ | `src/shared/*.ts`, `test/{format,markdown,diff,gitLinks}.test.ts` | vitest đạt | S |
| M4.4 | Component chung: Rail, Header (2 tầng), SyncPill, Tabs, icons (thêm icon của `Brand.dc.html`), Dialog, Toast, trạng thái tải/thiếu/lỗi/rỗng, Markdown, DiffView | `webview/components/{common,icons,Markdown,DiffView}.tsx` | Playwright chụp trang mẫu component sáng/tối | L |
| M4.5 | Bảng lệnh ⌘K, phím tắt ⌘R / ⌘1–5 / Esc, nhớ màn cuối | — | test vitest cho bộ lọc bảng lệnh | M |

## M5 — Công việc, Sprint, Cài đặt, Lần mở đầu

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M5.1 | Màn Công việc (tab, Cây/Danh sách, chi tiết, Git theo mã Jira) | `webview/components/{TasksView,GitLabSection}.tsx` | khớp `design/screens/` Tasks sáng/tối (chụp với mock) | L |
| M5.2 | Màn Sprint (biểu đồ, ngày, task đạt/không đạt, công thức) | `webview/components/SprintView.tsx` | khớp ảnh Sprint | M |
| M5.3 | Cài đặt: 7 tab, kiểm tra kết nối, token, repo trên máy (chọn/quét — lệnh `repos_scan`/`repos_set`, `repos.rs`), agent (`agent_detect`), worktree (dung lượng/dọn) | `webview/components/SettingsView.tsx`, `src/agent/{git,resolveCommand,worktreeJanitor}.ts` | khớp ảnh Settings; lỗi kiểm tra hiện cạnh ô | L |
| M5.4 | Lần mở đầu 4 bước + `import_taskpilot` | `Onboarding.dc.html`; `config.rs` (M1.6) | mở app với config trống → vào Lần mở đầu; nhập từ file settings mẫu | M |

## M6 — Merge Request

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M6.1 | Lệnh `mr_detail`, `mr_approve`, `mr_unapprove`, `mr_reply`, `mr_comment`, `mr_resolve` | M2.5 | gọi được, lỗi 409 trả `UiError` rõ | S |
| M6.2 | Màn danh sách + chi tiết (file, diff, thảo luận), hộp Approve có comment | `MergeRequests.dc.html`; `DiffView`, `Markdown` | khớp ảnh MR sáng/tối | L |
| M6.3 | `mr_open_in_ide`: worktree `mr-<iid>`, fetch, pull ff-only, mở IDE đã chọn | `src/agent/git.ts` (createWorktree) | test git với repo tạm; mở `code` thủ công | M |

## M7 — Deploy

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M7.1 | Lệnh `deploy_plan*`, `deploy_create*`, `deploy_run_job`, `deploy_presets_save`; kế hoạch lưu theo `plan_id`, hết hạn 5 phút; hộp xác nhận hệ điều hành cho một tag / job | M2.7 | test: plan hết hạn bị từ chối | M |
| M7.2 | Màn Deploy: nhóm, tìm, lọc, chọn nhanh, thanh thao tác bám đáy, copy, hộp xác nhận lô, kết quả từng dòng | `webview/components/DeployView.tsx`, `Deploy.dc.html` | khớp ảnh; Playwright: tìm, chọn nhóm, lọc, tạo lô (mock) | L |
| M7.3 | Theo dõi pipeline của tag vừa tạo (20 s × 15 phút), báo lỗi | spec §6.6 | test với đồng hồ giả | S |

## M8 — Review LinearB

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M8.1 | `git.rs`: chạy git, khóa theo repo, worktree, staged diff, commit + push `--force-with-lease`, xóa worktree | `src/agent/git.ts`, `test/agent.test.ts` (phần git) | test với bare remote tạm: lease bị từ chối khi remote đổi | M |
| M8.2 | `agent/process.rs`, `prompt.rs`, `resolve.rs`: tham số, `quoteForCmd`, tóm tắt stream-json, timeout + kill cây | `src/agent/{agentProcess,prompt,resolveCommand}.ts`, `test/{agent,resolveCommand}.test.ts` | test đạt; agent giả là script | M |
| M8.3 | `agent/runner.rs`: preparing → coding → awaiting_approval → pushing → done; retry, cancel, giới hạn song song, trait `ReviewFixHost` | `src/agent/{reviewFixRunner,slots,types}.ts` | test luồng đầy đủ với agent giả + GitLab wiremock | L |
| M8.4 | `agent/store.rs` (paused sau khi tắt app), `janitor.rs` | `src/agent/{runStore,worktreeJanitor}.ts`, `test/janitor.test.ts` | test khôi phục + dọn rác | S |
| M8.5 | Lệnh `review_*`, sự kiện `runs://*`; màn Review LinearB + màn chạy + hộp push | `webview/components/ReviewView.tsx`; `Review*.dc.html` | khớp ảnh; chạy thật một lần trên MR thử | L |

## M9 — Hệ thống

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M9.1 | Tray / menu bar theo `System.dc.html`, đóng cửa sổ = ẩn, Accessory trên macOS | — | thủ công macOS + Windows | M |
| M9.2 | Poll nền (MR, LinearB), so sánh để bắn thông báo, không bắn lần đầu, thức sau ngủ thì làm mới | spec §6.8, §9 | test so sánh hai lần tải | M |
| M9.3 | Thông báo bấm được → `app://navigate`; autostart (`--hidden`) | — | thủ công hai hệ điều hành | S |

## M10 — Đóng gói và phát hành

| ID | Việc | Nguồn | Xong khi | Cỡ |
|---|---|---|---|---|
| M10.1 | `tauri icon` từ `design/brand/tg-dock-icon-1024.png`, icon tray mono | `design/brand/*` | icon đúng ở Dock, Start, khay | S |
| M10.2 | `release.yml` (tauri-action): dmg universal, msi + nsis; ký/notarize nếu có secret | spec §12 | tag `v0.1.0` ra GitHub Release nháp | M |
| M10.3 | Đồng bộ phiên bản, `docs/release-checklist.md`, README cài đặt | spec §11–12 | checklist chạy hết trên hai máy | S |

---

## Tổng
11 giai đoạn, 45 task. Ước lượng thô: ~45–55 ngày-người; M2 và M8 rủi ro nhất (API GitLab thật, agent thật).
Mốc dùng thử nội bộ sớm nhất: hết M5 (xem task, sprint, cài đặt) ≈ 40% khối lượng.
