# Ghi chú thiết kế tg-dock

Ngày: 2026-12-07 · Trạng thái: đang duyệt thiết kế UI/UX, chưa có spec kỹ thuật.

## Ý định

Tách TaskPilot (extension VS Code/Kiro) thành một ứng dụng desktop riêng, không cần mở IDE.
Phần sửa comment LinearB được làm sao cho sau này tách ra thành bot chạy tự động.

## Phạm vi

**Giữ từ extension**
- Công việc: cây Epic → US → Subtask, giờ log so với ước tính, hạn chót, Git theo mã Jira, MR, pipeline.
- Sprint: FTE theo ngày, giờ log, lý do task đạt / không đạt.
- Deploy: tạo tag kế tiếp theo semver, pipeline của tag theo stage, chạy job chạy tay, chạy lại job lỗi.
- Cài đặt, kiểm tra kết nối, cache theo nguồn.

**Mới**
- Merge Request: MR người khác nhờ mình review, MR được giao cho mình, MR mình tạo. Xem file thay đổi,
  thảo luận, approve ngay trong app (có hộp xác nhận). Nút "Mở trong IDE" tạo worktree từ nhánh MR.
- Review LinearB: gom mọi MR có comment chưa resolve của bot LinearB; chọn comment → agent (Claude Code
  hoặc kiro-cli) sửa trong worktree riêng → duyệt diff → commit, push, trả lời và resolve.
- Deploy nhanh nhiều thành phần: chọn nhánh (develop / master), mức tăng (patch / minor / major),
  chọn thành phần hoặc bộ đã lưu, xác nhận một lần. Copy tag cũ, tag mới, cả danh sách.
- Menu bar (macOS) / khay hệ thống (Windows), thông báo hệ thống, ⌘K / Ctrl K để tìm.
- Token trong Keychain / Credential Manager; khai báo repo trên máy (thay cho dò workspace của IDE).
- Giao diện sáng / tối theo hệ điều hành; chuyển động nhẹ, tắt khi bật Giảm chuyển động.

**Bỏ**
- Chat với agent, ô Giao việc, lưới terminal, sidebar Phiên AI, usage Claude, hook server.
- Start subtask (agent code cả subtask).
- AI sửa comment của người review (chỉ còn comment LinearB).

## Cách làm đã chọn

Tauri v2, phần xử lý viết lại bằng Rust, giao diện Preact làm mới từ webview của extension.

- Không chạy lại code TypeScript cũ bằng Node đi kèm: nặng thêm hai runtime và trái với mục tiêu dùng Rust.
- Không viết giao diện thuần Rust (egui, iced, Slint): phải viết lại toàn bộ giao diện.
- Thư viện lõi `tg-dock-core` không phụ thuộc Tauri, để bot sau này dùng lại.

## Quyết định còn chờ xác nhận

- LinearB comment gắn vào từng dòng code và resolve riêng được, từ một tài khoản bot đặt trong
  Cài đặt (tạm ghi `linearb-bot`). Nếu LinearB chỉ để một comment tổng hợp thì màn Review LinearB phải đổi.
- Tạo một tag dùng hộp xác nhận của hệ điều hành; tạo cả lô dùng hộp xác nhận trong app vì cần bảng nhiều dòng.
  Trước khi tạo, app đọc lại GitLab cho từng thành phần và dừng thành phần có tag mới hơn hoặc nhánh đã đổi commit.
- Màn hình mở đầu là Công việc.
- Phần Merge Request không có AI review.
