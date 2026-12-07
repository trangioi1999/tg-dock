# Thiết kế UI/UX

Có ba cách xem, không cách nào cần tài khoản Claude:

1. **Ảnh PNG** trong [`screens/`](screens/): xem ngay trên GitHub, mỗi màn hình một ảnh (độ phân giải gấp đôi).
2. **Mockup bấm thử được** trong [`mockup/`](mockup/): clone repo (hoặc *Code → Download ZIP* rồi giải nén),
   mở `design/mockup/index.html` bằng Chrome, Edge, Safari hay Firefox. Chạy thẳng từ ổ đĩa, không cần server.
   Trang đầu liệt kê mọi màn hình; trong một màn hình, thanh điều hướng bên trái, các tab, nút approve,
   deploy nhanh, hộp xác nhận… đều bấm được. Phông Inter / JetBrains Mono tải từ Google Fonts:
   khi không có mạng, giao diện dùng phông hệ thống thay thế.
3. Canvas gốc: <https://claude.ai/artifact/PU1XF7vUnadeEm6Drf3eRE> (chỉ tài khoản chủ canvas mở được).

## Cập nhật mockup sau khi sửa thiết kế

Sửa file trong [`canvas/`](canvas/) (hoặc chép bản mới từ canvas về), rồi chạy (cần Node 18+):

```bash
node design/tools/build-mockup.mjs
```

Lệnh này tạo lại `mockup/boards.js` từ `canvas/*.dc.html` và `canvas/canvas.json`.
`mockup/runtime.js` là trình xem nhỏ dựng trên Preact (`mockup/vendor/`, giấy phép MIT),
hiểu cú pháp của canvas. Ảnh trong `screens/` thì chụp lại bằng trình duyệt sau khi build.

## File nguồn

Thư mục [`canvas/`](canvas/) là bản sao file nguồn của canvas, để lưu cùng dự án và xem lịch sử thay đổi.
Các file `.dc.html` cần trình xem của canvas để hiển thị (cú pháp `{{…}}`, `<sc-for>`, `<sc-if>`,
`<dc-import>`), nên mở thẳng trên trình duyệt sẽ không ra giao diện. `canvas.json` là vị trí và tên các bảng.

| File | Màn hình |
|---|---|
| `Main.dc.html` | Tổng quan: phạm vi, cấu trúc ứng dụng, kiến trúc, màu (sáng/tối), chữ, thành phần |
| `Brand.dc.html` | Logo & icon: icon app các cỡ, icon điều hướng, pipeline, thành phần Deploy, logo nguồn |
| `Motion.dc.html` | Quy ước chuyển động, có hiệu ứng mẫu |
| `Rail.dc.html` | Thanh điều hướng dùng chung (có chế độ tối) |
| `Tasks.dc.html` | Công việc: cây Epic → US → Subtask, chi tiết task, Git theo mã Jira |
| `MergeRequests.dc.html` | Merge Request: cần tôi review, giao cho tôi, tôi tạo; approve |
| `Sprint.dc.html` | Sprint: giờ log, FTE theo ngày, lý do đạt / không đạt |
| `Deploy.dc.html` | Deploy: nhiều thành phần chia nhóm, tìm và lọc, tạo / copy tag hàng loạt, pipeline theo stage |
| `Review.dc.html` | Review LinearB · chọn comment |
| `ReviewRun.dc.html` | Review LinearB · agent sửa và duyệt diff |
| `ReviewPush.dc.html` | Review LinearB · xác nhận push và resolve |
| `Settings.dc.html` | Cài đặt, chia tab |
| `Onboarding.dc.html` | Lần mở đầu tiên |
| `System.dc.html` | Menu bar macOS, khay Windows, thông báo, hộp xác nhận |
| `*Dark.dc.html` | Bản tối của Công việc, Merge Request, duyệt diff, Cài đặt |

Logo: [`brand/tg-dock-icon.svg`](brand/tg-dock-icon.svg) (icon app), [`brand/tg-dock-icon-small.svg`](brand/tg-dock-icon-small.svg) (16–32 px), [`brand/tg-dock-icon-1024.png`](brand/tg-dock-icon-1024.png) (ảnh xem nhanh) và [`brand/tg-dock-mark.svg`](brand/tg-dock-mark.svg) (một màu cho menu bar / khay).
