# tg-dock

Ứng dụng desktop cá nhân (macOS và Windows) thay cho extension TaskPilot trong VS Code/Kiro:
task Jira, giờ log sprint, Merge Request, deploy GitLab, và một chỗ để AI sửa comment review của LinearB,
xem diff rồi mới push.

**Trạng thái:** đang thiết kế UI/UX. Chưa có code.

## Thiết kế

- **Mockup bấm thử được, mở thẳng bằng trình duyệt:** [`design/mockup/index.html`](design/mockup/index.html)
  (clone hoặc tải ZIP repo, rồi mở file này; không cần server, không cần đăng nhập)
- **Ảnh từng màn hình (xem ngay trên GitHub):** [`design/screens/`](design/screens/)
- Canvas thiết kế gốc (chỉ chủ canvas mở được): <https://claude.ai/artifact/PU1XF7vUnadeEm6Drf3eRE>
- File nguồn của canvas: [`design/canvas/`](design/canvas/) (xem [`design/README.md`](design/README.md))
- Ghi chú thiết kế và các quyết định đã chốt: [`docs/design-notes.md`](docs/design-notes.md)

## Công nghệ dự kiến

- [Tauri v2](https://tauri.app): phần xử lý viết bằng Rust, giao diện web (Preact).
- Chạy trên macOS và Windows; bản build và ký file cài đặt chạy qua GitHub Actions.

```
crates/
  tg-dock-core   Jira, GitLab, FTE, deploy, sửa comment LinearB (không phụ thuộc Tauri)
  tg-dock-app    vỏ Tauri: lệnh cho UI, Keychain / Credential Manager, khay hệ thống, thông báo
  tg-dock-bot    (sau) chạy nền hoặc trong GitLab CI, dùng lại tg-dock-core
ui/              giao diện Preact
```
