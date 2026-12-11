# Hiện theo những gì đã setup (Jira / GitLab) và danh sách "Sẵn sàng test"

Ngày: 2026-12-11 · Trạng thái: chờ duyệt.

## 1. Ý định

Hiện app coi mọi người dùng là dev: hướng dẫn lần đầu bắt nhập đủ repo, GitLab, Jira, deploy, LinearB;
menu luôn có đủ 9 mục; thiếu GitLab thì MR, Deploy, CRs, Review LinearB và FTE đều nhắc nhập token.
BA/BU chỉ có Jira nên dùng không được.

BA/BU cần: xem task, sprint, log work, xem release của sprint, và xem task nào vào test được.

Không có "role" để chọn. App tự suy ra từ những gì đã setup:

- Có cả Jira và GitLab: bản dev như hiện nay.
- Chỉ có một trong hai: chỉ hiện các phần dùng dữ liệu của cái đó.

## 2. Mục tiêu, ngoài phạm vi, điều phải tránh

**Mục tiêu**

- Người chỉ có Jira mở app không thấy gì liên quan đến GitLab, không bị nhắc nhập token GitLab.
- Người chỉ có GitLab cũng vậy với Jira.
- Thêm danh sách "Sẵn sàng test": task của sprint đang chạy có trạng thái nằm trong danh sách cấu hình.
- Thêm kết nối sau này (BA nối thêm GitLab) thì app tự mở các phần tương ứng, không cần cài lại.

**Ngoài phạm vi**

- Phân quyền thật (ẩn vì không được phép). Ở đây chỉ ẩn vì không có dữ liệu.
- Tự chuyển trạng thái Jira khi dev deploy lên UAT (có thể làm sau, xem §7).

**Phải tránh**

- Menu nhấp nháy hoặc biến mất khi mất mạng hay token hết hạn. Lỗi kết nối vẫn hiện như hiện nay
  (màn hình báo lỗi, có nút thử lại), không ẩn màn hình.
- Người đang dùng bản dev (đủ cả hai) thấy bất kỳ thay đổi nào ngoài tab "Sẵn sàng test" mới.

## 3. Cách xác định "đã setup"

Một nguồn là **đã setup** khi có Base URL hợp lệ và có token trong Keychain/Credential Manager.
Đây đúng là điều kiện `jira_missing` / `gitlab_missing` trong `crates/core/src/config/mod.rs` đang dùng
(bỏ qua phần email Jira Cloud và board id, vì đó là chi tiết của nguồn chứ không quyết định có dùng Jira hay không).

- Không dựa vào việc kết nối thành công: mất mạng không được làm đổi menu.
- Import cấu hình của team dev mang theo GitLab URL nhưng không có token, nên BA import xong vẫn là
  "chỉ Jira". Đây là lý do cần cả URL lẫn token.

Hai cờ `jira` / `gitlab` này cần có ở cả Rust (để bỏ qua nguồn chưa setup) và UI (để ẩn).
Cách đưa sang UI do người làm chọn; gợi ý: thêm vào `SettingsView` (đã có `hasToken`).

## 4. Hiện gì theo từng trường hợp

| Phần | Cả hai | Chỉ Jira | Chỉ GitLab |
|---|---|---|---|
| Home | như hiện nay | khối Jira (task, burndown), không có số MR | khối GitLab (MR chờ review…), không có burndown/task |
| Tasks | như hiện nay + tab "Sẵn sàng test" | có, không có phần nhánh/MR/pipeline của task | ẩn |
| Sprint (gồm log work) | như hiện nay | có; không hiện FTE và không nhắc "Cấu hình GitLab để tính FTE" | ẩn |
| Releases | như hiện nay | có, ẩn khối "code in release" | ẩn |
| MR, Deploy, CRs, Review LinearB | như hiện nay | ẩn | có |
| Settings | đủ | đủ (vẫn có mục GitLab để thêm sau) | đủ |

Chưa setup gì cả: giữ như hiện nay (mở hướng dẫn lần đầu).

"Ẩn" nghĩa là ẩn ở mọi lối vào: sidebar, dock thu gọn, bảng lệnh (Palette), phím tắt, số đếm trên rail,
thông báo hệ thống của nguồn đó. Đang đứng ở màn hình vừa bị ẩn (ví dụ xóa token GitLab) thì về Home.

Nguồn chưa setup thì `board` không tải và không đưa vào trạng thái đồng bộ chung ở sidebar
(`syncState` trong `ui/src/components/layout.tsx`), để không hiện "unconfigured" hay lỗi giả.

## 5. Hướng dẫn lần đầu

Thêm một bước đầu: **"Bạn dùng gì?"** với ba lựa chọn: Jira, GitLab, cả hai (mặc định: cả hai).

- Chỉ Jira: đi qua Jira → Ready.
- Chỉ GitLab: Local repos → GitLab → Deploy → LinearB & agent → Ready.
- Cả hai: như hiện nay.

Lựa chọn này chỉ để rút gọn hướng dẫn, không lưu lại. Thứ quyết định menu vẫn là §3.

Bước Jira cần thêm hai thứ (trước đây không có, nên người chỉ có Jira sẽ không có Sprint):

- chọn board (`sprint.boardId`);
- chọn các trạng thái "Sẵn sàng test" (§6), có thể bỏ qua.

Import cấu hình của team: sau khi import, nhảy tới bước đầu tiên còn thiếu token trong nhánh đã chọn,
thay vì luôn nhảy tới GitLab như hiện nay.

## 6. Danh sách "Sẵn sàng test"

**Cấu hình:** khóa mới `jira.readyForTestStatuses: string[]`, mặc định rỗng. Sửa được ở Settings → Jira
và ở bước Jira của hướng dẫn. So khớp tên trạng thái không phân biệt hoa thường.
Đi kèm file "Export for teammates" như các khóa khác (export đã lấy toàn bộ config trừ token và email).

**Dữ liệu:** các issue của sprint đang chạy trên board đã cấu hình, có trạng thái nằm trong danh sách,
của mọi người chứ không chỉ của mình (task vào test thường đang giao cho dev).
Báo cáo sprint đã tìm `sprint = {id}` với `status`, `summary`, `assignee`, `issuetype`
(`crates/core/src/jira/sprint.rs`, `BURNDOWN_FIELDS`), nên có thể dùng lại kết quả đó thay vì gọi thêm.

**Hiển thị:**

- Tab thứ tư trong Tasks: **"Ready for test"**, có số đếm. Mỗi dòng: key, tiêu đề, loại, trạng thái,
  người được giao, mở Jira khi bấm. Có ở cả bản dev và bản chỉ Jira.
- Home bản chỉ Jira: một ô đếm "N ready for test", bấm vào mở tab trên. Bản dev giữ nguyên 4 ô cũ
  (task đến hạn, giờ log, review, FTE) để không đẩy mất ô nào; dev mở danh sách từ tab trong Tasks.
- Chưa chọn trạng thái nào: tab vẫn hiện, nội dung là lời nhắc và nút mở Settings → Jira.
- Chưa có board: lời nhắc chọn board, giống Sprint đang làm.

## 7. Các cách đã cân nhắc

- **Cho người dùng chọn role (Dev/BA):** thừa, và có thể lệch với thực tế (chọn Dev mà không có token GitLab).
- **Ghi role vào file cấu hình của team:** cũng thừa vì những gì đã setup đã cho biết đủ; còn phải giữ thêm một khóa.
- **Suy ra từ những gì đã setup (đã chọn):** không thêm khái niệm mới, tự đổi khi người dùng thêm kết nối.

Cho "Sẵn sàng test":

- **Theo trạng thái Jira (đã chọn):** chỉ cần Jira, hợp với BA. Đúng đến đâu là tùy dev chuyển trạng thái.
- **Theo việc đã deploy lên UAT (GitLab):** chính xác hơn nhưng BA không có GitLab. Để sau: khi dev deploy
  UAT bằng TG Dock thì app tự chuyển task Jira, khi đó danh sách của BA tự đúng.

## 8. Để người làm quyết định

- Cách đưa hai cờ setup sang UI, và có tách hàm riêng khỏi `jira_missing`/`gitlab_missing` hay không.
- Danh sách trạng thái trong Settings: ô nhập dạng chip; nên gợi ý các trạng thái đã thấy trong sprint.
- Sub-task có vào danh sách "Sẵn sàng test" không: mình chọn có, như kết quả tìm `sprint = {id}` trả về; sắp xếp theo người được giao rồi theo key.
- Chữ trên giao diện theo quy ước hiện có (tiếng Anh trên UI, `docs/design-notes.md`, skill `tg-dock-ui-style`).
- Cập nhật mock (`ui/src/api.mock.ts`, `?mock=1`) để xem được ba trường hợp, và test cho §3, §4.
