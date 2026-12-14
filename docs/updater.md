# Tự cập nhật (updater)

TG Dock dùng `tauri-plugin-updater`. Mỗi bản phát hành trên GitHub có thêm gói cập nhật đã ký và file
`latest.json`. App đọc file đó ở
`https://github.com/trangioi1999/tg-dock/releases/latest/download/latest.json`.

## Cách chạy

1. Bạn push tag `vX.Y.Z`. Workflow **Release** build macOS và Windows, rồi tạo Release nháp gồm:
   - bộ cài như trước (`.dmg`, `.msi`, `-setup.exe`);
   - gói cập nhật kèm chữ ký: `TG Dock.app.tar.gz` + `.sig` (macOS), `TG Dock_X.Y.Z_x64-setup.exe` + `.sig` (Windows);
   - `latest.json`: version, ghi chú (lấy từ `CHANGELOG.md`), link và chữ ký cho từng nền tảng.
2. Bạn chạy [`release-checklist.md`](release-checklist.md) rồi bấm **Publish**. Bản nháp và pre-release không phải là
   "latest", nên user chỉ thấy bản mới sau khi bạn Publish.
3. Trên máy user, app kiểm tra 20 giây sau khi mở và sau đó cứ 6 giờ một lần (tắt được ở Settings › System,
   lúc nào cũng còn nút **Check now**). Nếu có bản mới hơn:
   - banner "TG Dock X.Y.Z is ready" hiện trên mọi màn hình, có nút **What's new**, **Later** và **Update and restart**;
   - một thông báo hệ thống hiện một lần cho mỗi version, để user vẫn biết khi app đang ẩn dưới khay.
4. Khi user bấm **Update and restart**: app tải gói về, kiểm tra chữ ký bằng khóa công khai có sẵn trong app,
   cài rồi mở lại.
   - macOS: thay `TG Dock.app` tại chỗ, rồi app tự khởi động lại.
   - Windows: chạy bộ cài NSIS ở chế độ passive (chỉ hiện thanh tiến trình, không cần quyền admin vì cài theo
     user), rồi app tự mở lại.
   - Nếu đang có lần AI sửa chạy dở, app hỏi lại trước. Các lần chạy được lưu như khi thoát bình thường.
   - Config, token trong keychain và dữ liệu không bị đụng tới.

Bản build local (`npx tauri build` hay `tauri dev`) không có khóa công khai, nên không tự kiểm tra cập nhật.
Settings ghi "This build does not update itself".

## Cài đặt một lần

Cần làm trước bản phát hành đầu tiên có updater. Workflow sẽ báo lỗi nếu thiếu.

1. Tạo cặp khóa trên máy bạn, không làm trên CI:
   ```bash
   npx tauri signer generate -w ~/.tauri/tg-dock-updater.key
   ```
   Lệnh hỏi mật khẩu. Kết quả là hai file: `~/.tauri/tg-dock-updater.key` (khóa bí mật) và
   `~/.tauri/tg-dock-updater.key.pub` (khóa công khai).
2. Trên GitHub, vào repo → **Settings → Secrets and variables → Actions**:
   - tab **Secrets**: thêm `TAURI_SIGNING_PRIVATE_KEY` với nội dung file `.key`, và `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
     với mật khẩu vừa đặt;
   - tab **Variables**: thêm `TAURI_UPDATER_PUBKEY` với nội dung file `.key.pub`.

   Có thể dùng `gh` thay cho giao diện web:
   ```bash
   gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/tg-dock-updater.key
   ```
   ```bash
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
   ```
   ```bash
   gh variable set TAURI_UPDATER_PUBKEY < ~/.tauri/tg-dock-updater.key.pub
   ```
3. **Cất một bản sao khóa bí mật và mật khẩu ở nơi an toàn**, ví dụ trình quản lý mật khẩu. Mất khóa thì các máy
   đã cài không nhận được bản cập nhật nào nữa và phải cài lại bằng tay. Lúc đó phải tạo khóa mới và phát hành
   một bản để mọi người tự cài.
4. Không đổi khóa công khai giữa các bản. App đã cài chỉ tin các gói ký bằng khóa đi kèm nó.

## Mỗi lần phát hành

- Viết mục `## X.Y.Z` trong `CHANGELOG.md`. Thiếu mục này thì workflow dừng: ghi chú trong mục đó là nội dung
  user đọc ở **What's new**.
- Sửa ghi chú trên trang GitHub Release chỉ đổi trang đó, không đổi `latest.json`. Muốn sửa ghi chú trong app
  thì sửa `CHANGELOG.md` rồi chạy lại workflow (Actions → Release → Run workflow, nhập tag) trước khi Publish.
- Bản đầu tiên có updater là bản user phải tự cài thêm lần cuối. Từ bản đó trở đi mới tự cập nhật.

## Kiểm tra nhanh

- Trên GitHub, file `latest.json` của Release phải có `darwin-aarch64`, `darwin-x86_64` (cả hai trỏ tới gói
  universal) và `windows-x86_64` (trỏ tới `-setup.exe`).
- Cài bản cũ, Publish bản mới, rồi bấm **Check now** trong app: banner phải hiện, và **Update and restart** phải
  mở lại app ở bản mới. Log (`tg-dock.log`) ghi các dòng `[update] …`.

## Thông báo hệ thống

Trên Windows, thông báo dùng toast WinRT (`tauri-winrt-notification`): icon màu theo loại
(`src-tauri/icons/notify/*.png`, vẽ bằng `design/tools/notify-icons.mjs`), dòng tiêu đề, nội dung, dòng phụ,
nút mở trong app và nút **Mở GitLab**. Bấm vào thông báo là mở đúng màn hình. Thông báo chỉ hiện đúng tên
"TG Dock" và icon khi app được cài bằng bộ cài, vì app id nằm trên shortcut ở Start menu. Bản dev mượn app id
của PowerShell.

Trên macOS, thông báo dùng plugin như cũ (tiêu đề, nội dung và dòng phụ). Bấm vào thì app mở màn hình khi cửa
sổ được focus.
