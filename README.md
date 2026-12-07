# tg-dock

Ứng dụng desktop cá nhân (macOS và Windows) thay cho extension TaskPilot trong VS Code/Kiro:
task Jira, giờ log sprint, Merge Request, deploy GitLab, và một chỗ để AI sửa comment review của LinearB,
xem diff rồi mới push.

**Trạng thái:** thiết kế UI/UX đã chốt, đã có spec kỹ thuật và kế hoạch. Chưa có code.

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

## Công nghệ dự kiến

- [Tauri v2](https://tauri.app): phần xử lý viết bằng Rust, giao diện web (Preact).
- Chạy trên macOS và Windows; bản build và ký file cài đặt chạy qua GitHub Actions.

```
crates/core    tg-dock-core: Jira, GitLab, FTE, deploy, sửa comment LinearB (không phụ thuộc Tauri)
src-tauri/     tg-dock-app: lệnh cho UI, Keychain / Credential Manager, khay hệ thống, thông báo
ui/            giao diện Preact (dùng lại component từ webview của TaskPilot)
(sau)          tg-dock-bot: chạy nền hoặc trong GitLab CI, dùng lại tg-dock-core
```
