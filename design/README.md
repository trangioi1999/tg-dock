# Thiết kế UI/UX

Bản thiết kế nằm trên canvas: <https://claude.ai/artifact/PU1XF7vUnadeEm6Drf3eRE>.
Mở link rồi bấm **Play** trên một bảng để bấm thử; thanh điều hướng bên trái chuyển giữa các màn hình.

Thư mục [`canvas/`](canvas/) là bản sao file nguồn của canvas, để lưu cùng dự án và xem lịch sử thay đổi.
Các file `.dc.html` cần trình xem của canvas để hiển thị (cú pháp `{{…}}`, `<sc-for>`, `<sc-if>`,
`<dc-import>`), nên mở thẳng trên trình duyệt sẽ không ra giao diện. `canvas.json` là vị trí và tên các bảng.

| File | Màn hình |
|---|---|
| `Main.dc.html` | Tổng quan: phạm vi, cấu trúc ứng dụng, kiến trúc, màu (sáng/tối), chữ, thành phần |
| `Motion.dc.html` | Quy ước chuyển động, có hiệu ứng mẫu |
| `Rail.dc.html` | Thanh điều hướng dùng chung (có chế độ tối) |
| `Tasks.dc.html` | Công việc: cây Epic → US → Subtask, chi tiết task, Git theo mã Jira |
| `MergeRequests.dc.html` | Merge Request: cần tôi review, giao cho tôi, tôi tạo; approve |
| `Sprint.dc.html` | Sprint: giờ log, FTE theo ngày, lý do đạt / không đạt |
| `Deploy.dc.html` | Deploy: deploy nhanh nhiều thành phần, copy tag, pipeline theo stage |
| `Review.dc.html` | Review LinearB · chọn comment |
| `ReviewRun.dc.html` | Review LinearB · agent sửa và duyệt diff |
| `ReviewPush.dc.html` | Review LinearB · xác nhận push và resolve |
| `Settings.dc.html` | Cài đặt, chia tab |
| `Onboarding.dc.html` | Lần mở đầu tiên |
| `System.dc.html` | Menu bar macOS, khay Windows, thông báo, hộp xác nhận |
| `*Dark.dc.html` | Bản tối của Công việc, Merge Request, duyệt diff, Cài đặt |
