# Ledger: roadmap M2–M10 (user: "làm hết luôn, xong cái nào commit cái đó")
M2.1: done — http.rs. Ruling: tests use in-process FakeTransport (twin of fakeFetch) instead of wiremock; reqwest covered by one local-TCP test — faster, no extra dev-deps — cost: reqwest glue less covered.
M2.2: done — jira client/mapper/tasks (mapper works on serde_json::Value for tolerance).
M2.3: done — sprint report generic over TimeZone (app passes Local; tests use +07:00).
M2.4: done — gitlab client/mapper/dashboard (097ee2c). Send check test for loaders.
M2.5: done — mr.rs (454448b). Added UiErrorKind::Conflict for 409.
M2.6: done — linearb.rs (0cd4c9e).
M2.7: done — deploy.rs (9f8645b). Ruling: no tag → ahead=1 ("has new work"); compare failure → branch left out of ahead.
M2.8: done — board.rs (21bbb6b). Ruling: per-source events instead of whole-board "state" event; sources mr+linearb added; linearb needs only gitlab (bot name always defaulted).
M2 core extras: done — secrets.rs (redact, TokenProvider), logfile.rs (rotation), options.rs (bebff02).
M3: done — Tauri app shell: AppState, keyring tokens, board/settings/system commands, open_url host check, capabilities (7fb09a9). Ruling: tokens kept as plain String (no secrecy crate) but redacted in logs.
M4: done — UI foundation: api/events/store, mock api + fixtures, tokens.css/app.css, shared components, palette (b524a56). Ruling: links outside allowed hosts are copied instead of opened.
M5.1: done — Tasks screen (tabs mine/due/sprint, tree/list, detail with my logs from sprint report, FTE today, Git by key, LinearB callout, newest pipeline, open MRs). Ruling: 'Bạn log' and FTE come from the sprint report (no extra worklog command); tasks screen also ensures the sprint source.
M5.2: done — Sprint screen (progress, 4 stats, per-day chart with FTE row, day table, day detail with reasons). Ruling: chart shows work days only (days off with logs appear in the table); default day = weakest past day.
M5.3: done — Settings (6 tabs per design: Kết nối, Repo trên máy, Sprint, Deploy, LinearB & agent, Hệ thống) + git.rs/repos.rs/agent::resolve/worktrees.rs + commands pick_folder, repos_scan/status/set, agent_detect, worktrees_usage/clean. Rulings: 'Giao diện' lives in Hệ thống (design has 6 tabs); PatchResult gained fieldErrors (by key) so errors show next to fields; folder picker runs in Rust (no dialog permission for the webview); worktrees_clean keeps nothing until review runs exist (M8 fills held_worktrees).
M5.4: done — Onboarding 4 steps (Jira, GitLab, repos, LinearB & agent) with check-and-continue via connection_test, import_taskpilot (VS Code/Kiro settings.json; earlier files win, later fill gaps), reopen from Settings > Hệ thống. Ruling: steps can be skipped ('Bỏ qua').
M6: done — MR commands (mr_detail, approve with sha, unapprove, reply, comment, resolve, open in IDE via worktree tg-dock/mr-<iid>) + MR screen (3 tabs, list with waiting-for pills, detail: role/actions, 4 stats, description, files with viewed marks + inline diffs, discussions with reply/resolve/new comment, approve dialog with optional comment). Rulings: new config key review.ide (code/cursor/kiro/default); fork MRs refused for 'Mở trong IDE'; 'viewed' marks stored per head sha so they reset on new commits; on 409 conflict the detail reloads.
