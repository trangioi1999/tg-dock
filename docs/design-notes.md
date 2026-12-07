# Ghi chú thiết kế tg-dock

Ngày: 2026-12-07 · Trạng thái: thiết kế UI/UX đã chốt. Spec kỹ thuật: `docs/superpowers/specs/2026-12-07-tg-dock-design.md`.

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

## Quy ước giao diện

- **Header mỗi màn hình** có hai tầng. Tầng trên là tên màn hình, một dòng phụ đề ngắn bên dưới
  (sprint, số lượng…), và bên phải là trạng thái đồng bộ dạng viên (chấm màu + logo nguồn; rê chuột xem
  chi tiết từng nguồn), nút làm mới chỉ có icon (⌘R), rồi tới hành động chính nếu có.
  Tầng dưới chỉ có khi màn hình có tab: tab gạch chân có số đếm, công cụ hiển thị (Cây / Danh sách) nằm bên phải.
- **Logo nguồn** (Jira, GitLab, LinearB) đặt cạnh mọi chỗ nhắc tới nguồn: viên đồng bộ, nút "Mở trên Jira/GitLab",
  tiêu đề thẻ trong Cài đặt, các bước của Lần mở đầu, comment của bot LinearB. Logo chỉ để nhận diện
  dịch vụ, không dùng trong logo của app.
- **Biểu tượng thành phần** trong Deploy: mỗi thành phần một icon và một màu riêng (người dùng đổi được
  trong Cài đặt → Deploy), dùng lại ở hộp xác nhận.

## Deploy khi có nhiều thành phần

Một danh sách duy nhất, chia nhóm theo GitLab group (gập/mở được, có ô chọn cả nhóm), thay cho lưới thẻ
và bảng riêng. Có ô tìm kiếm và các bộ lọc Tất cả / Có commit mới / Đang chọn / Pipeline lỗi.
Thành phần không có commit mới trên nhánh đang chọn thì không chọn được. "Chọn nhanh" gồm các bộ đã lưu
và "Mọi thứ có commit mới". Thanh thao tác chỉ hiện khi đã chọn ít nhất một thành phần, bám đáy màn hình
khi cuộn, hiện tag mới sẽ tạo, Copy N tag và Tạo N tag. Bản thiết kế dựng với 12 thành phần trong 4 nhóm.

## Logo và icon

Icon app vẽ lại theo đúng mẫu đã chọn: nền xanh đen bo góc, bốn ô kính đứng nghiêng trên một bục có vạch sáng.
Hai ô sau là logo Jira (xanh) và GitLab (cam), hai ô trước là nhánh git (xám xanh) và deploy (tên lửa, xanh lá).

Lưu ý: logo Jira và GitLab là thương hiệu của Atlassian và GitLab. Dùng nội bộ thì không sao; nếu phát hành
tg-dock công khai thì nên thay hai ô này bằng ký hiệu riêng (task, merge request).

- `design/brand/tg-dock-icon.svg`: icon đầy đủ, từ 48 px trở lên (Dock, Start, hộp thoại).
- `design/brand/tg-dock-icon-small.svg`: bản phẳng cho 16–32 px (thanh điều hướng, thông báo).
- `design/brand/tg-dock-mark.svg`: bản một màu cho menu bar macOS / khay Windows.

Icon cho thanh điều hướng, bước pipeline, thành phần Deploy và logo nguồn nằm ở bảng "Logo & icon"
(`design/canvas/Brand.dc.html`).

## Quyết định còn chờ xác nhận

- LinearB comment gắn vào từng dòng code và resolve riêng được, từ một tài khoản bot đặt trong
  Cài đặt (tạm ghi `linearb-bot`). Nếu LinearB chỉ để một comment tổng hợp thì màn Review LinearB phải đổi.
- Tạo một tag dùng hộp xác nhận của hệ điều hành; tạo cả lô dùng hộp xác nhận trong app vì cần bảng nhiều dòng.
  Trước khi tạo, app đọc lại GitLab cho từng thành phần và dừng thành phần có tag mới hơn hoặc nhánh đã đổi commit.
- Màn hình mở đầu là Công việc.
- Phần Merge Request không có AI review.
