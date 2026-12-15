# Thay đổi

Mỗi bản có một mục `## x.y.z`. Workflow Release lấy mục này làm ghi chú phát hành trên GitHub,
và app hiện nó trong banner "Có bản mới" (nút **What's new**). Viết ngắn, theo góc nhìn người dùng.

## 1.3.0

- **Nhẹ máy hơn**: bỏ các hiệu ứng chạy liên tục (viền chạy ở Merge flow, hình trôi ở Home, dải chạy ở Deploy) vốn bắt cửa sổ vẽ lại 60 lần mỗi giây; chấm "đang chạy" chỉ nháy vài lần; mọi hiệu ứng lặp dừng khi app không ở phía trước. Danh sách dài (Tasks, CRs, Deploy) không vẽ các dòng ngoài màn hình. Avatar tải bản nhỏ thay vì ảnh gốc. Cửa sổ thông báo trên Windows chỉ được tạo khi có thông báo và đóng lại sau đó.
- **Tự cập nhật tạm tắt** trong bản này (code vẫn giữ, bật lại bằng `UPDATER_ON`).
- **Thông báo đẹp hơn trên Windows**: icon màu theo loại (review, approve, comment, LinearB, AI, deploy), tiêu đề nói rõ ai làm gì, dòng phụ `!MR · project`, nút **Review** / **Xem MR** / **Duyệt diff** và **Mở GitLab**. Bấm vào thông báo là mở thẳng đúng màn hình.
- **Hộp thoại Redeploy rõ hơn**: dải **Running now** cho thấy mỗi môi trường (dev, uat, prod) đang chạy tag nào, từ nhánh nào, deploy lúc nào và có đang deploy dở không. Mỗi tag có chip nhánh tô màu và nhãn môi trường đang chạy nó; nút ghi rõ **Roll back dev** hay **Deploy to uat**.
- **Chọn ngày khi bắt đầu task**: chuyển task từ To Do sang In Progress (menu trạng thái, gợi ý "Move to In Progress" hay hộp Log work) giờ mở hộp chọn **Start date** và **End date** (hoặc **Due date**), có nút nhanh +1/+2/+3 ngày làm việc, cuối tuần, cuối sprint. Ngày được ghi vào Jira trước khi đổi trạng thái; bấm **Skip dates** nếu chỉ muốn đổi trạng thái.
- **Merge flow của US theo subtask**: US không có nhánh riêng nữa. Bước đầu giờ là **Code on subtask branches**: từng subtask đang ở nhánh nào, MR nào, đã merge chưa (bấm mã subtask để mở). Epic vẫn đi theo nhánh CR, subtask vẫn theo nhánh feature.
- **Copy tag mỗi dòng một tag**: nút **Copy all current tags** và **Copy tags** giờ chép mỗi tag trên một dòng.

## 1.2.1

- Cài lại bằng tay.
