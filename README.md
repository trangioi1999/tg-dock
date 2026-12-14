# tg-dock

Ứng dụng desktop cá nhân (macOS và Windows) thay cho extension TaskPilot trong VS Code/Kiro:
task Jira, giờ log sprint, Merge Request, deploy GitLab, và một chỗ để AI sửa comment review của LinearB,
xem diff rồi mới push.

**Trạng thái:** đã làm xong roadmap M0–M10: các màn hình, Review LinearB có AI sửa, khay hệ thống, thông báo, đóng gói.
Chưa có bản phát hành chính thức. Bản cài được tạo khi push tag `v*` (xem [`docs/release-checklist.md`](docs/release-checklist.md)).

## Cài đặt

1. Tải bản cài mới nhất ở trang **Releases** của repo:
   - **macOS:** `TG Dock_<version>_universal.dmg` (chạy trên cả Apple Silicon và Intel). Mở file dmg, kéo TG Dock vào Applications.
     Nếu bản cài chưa ký, lần đầu mở bấm chuột phải vào app → Open.
   - **Windows:** `TG Dock_<version>_x64_en-US.msi` hoặc `TG Dock_<version>_x64-setup.exe`.
     Nếu SmartScreen cảnh báo, bấm "More info" → "Run anyway".
2. Mở TG Dock. Lần đầu mở, app hỏi bạn dùng công cụ nào rồi chỉ đi qua các bước cần thiết:
   - **Jira và GitLab** (dev): repo trên máy, GitLab (URL, token scope `api`), Jira (URL, email, token), deploy, LinearB và agent
     (`claude` hoặc `kiro-cli` phải có trong PATH).
   - **Chỉ Jira** (BA, BU, PM): Jira, chọn board và các trạng thái "Ready for test". App chỉ hiện Home, Tasks, Sprint và Releases;
     tab **Ready for test** trong Tasks liệt kê các task trong sprint đang ở những trạng thái đó.
   - **Chỉ GitLab**: GitLab, repo, deploy, LinearB và agent.
   App tự hiện các màn hình theo những gì đã setup (URL + token). Thêm kết nối còn lại trong Cài đặt là các màn hình kia hiện ra.
   Nếu đồng đội đã export cấu hình (Cài đặt → Quick setup → Export for teammates…), bấm
   "Import a teammate's config…" để điền sẵn mọi thứ, chỉ còn nhập token của mình.
3. Token chỉ được lưu trong Keychain (macOS) hoặc Credential Manager (Windows), không nằm trong file cấu hình.
   File cấu hình ở `~/Library/Application Support/dev.tgdock.app/config.json` (macOS) hoặc `%APPDATA%\dev.tgdock.app\config.json` (Windows).
4. Cài đặt > Hệ thống: bật/tắt icon trên menu bar / khay, mở khi đăng nhập máy, chu kỳ làm mới và từng loại thông báo.

## Phát triển

```bash
npm install && npm --prefix ui install
```

```bash
npx tauri dev
```

- Xem UI không cần Rust: chạy `cd ui && npx vite --port 1420` rồi mở `http://localhost:1420/?mock=1` (thêm `&setup=jira` hoặc `&setup=gitlab` để xem bản chỉ Jira / chỉ GitLab).
- Kiểm tra trước khi commit: xem [`docs/HANDOFF.md`](docs/HANDOFF.md) §3.
- Phát hành: chạy `node scripts/set-version.mjs <x.y.z>`, viết mục `## x.y.z` trong [`CHANGELOG.md`](CHANGELOG.md), push tag `v<x.y.z>`, rồi làm theo [`docs/release-checklist.md`](docs/release-checklist.md). App đã cài tự thấy bản mới và tự cập nhật (xem [`docs/updater.md`](docs/updater.md)).

## Thiết kế

- **Mockup bấm thử được, mở thẳng bằng trình duyệt:** [`design/mockup/index.html`](design/mockup/index.html)
  (clone hoặc tải ZIP repo, rồi mở file này; không cần server, không cần đăng nhập)
- **Ảnh từng màn hình (xem ngay trên GitHub):** [`design/screens/`](design/screens/)
- Canvas thiết kế gốc (chỉ chủ canvas mở được): <https://claude.ai/artifact/PU1XF7vUnadeEm6Drf3eRE>
- File nguồn của canvas: [`design/canvas/`](design/canvas/) (xem [`design/README.md`](design/README.md))
- Ghi chú thiết kế và các quyết định đã chốt: [`docs/design-notes.md`](docs/design-notes.md)

## Spec và kế hoạch

- Spec kỹ thuật: [`docs/superpowers/specs/2026-12-07-tg-dock-design.md`](docs/superpowers/specs/2026-12-07-tg-dock-design.md)
- Roadmap, 45 task chia theo giai đoạn M0–M10, có ghi code task-pilot dùng lại:
  [`docs/superpowers/plans/2026-12-07-tg-dock-roadmap.md`](docs/superpowers/plans/2026-12-07-tg-dock-roadmap.md)
- Kế hoạch chi tiết giai đoạn đầu (khung dự án + lõi thuần):
  [`docs/superpowers/plans/2026-12-07-m0-m1-foundation.md`](docs/superpowers/plans/2026-12-07-m0-m1-foundation.md)

## Công nghệ

- [Tauri v2](https://tauri.app): phần xử lý viết bằng Rust, giao diện web (Preact).
- Chạy trên macOS và Windows; bản build và ký file cài đặt chạy qua GitHub Actions.

```
crates/core    tg-dock-core: Jira, GitLab, FTE, deploy, sửa comment LinearB (không phụ thuộc Tauri)
src-tauri/     tg-dock-app: lệnh cho UI, Keychain / Credential Manager, khay hệ thống, thông báo
ui/            giao diện Preact (dùng lại component từ webview của TaskPilot)
(sau)          tg-dock-bot: chạy nền hoặc trong GitLab CI, dùng lại tg-dock-core
```
