# Checklist phát hành tg-dock

Chạy hết danh sách này trên **một máy macOS và một máy Windows** trước khi công bố bản nháp trên GitHub Releases.

## 1. Chuẩn bị

- [ ] Nhánh phát hành xanh trên CI (core, ui, app).
- [ ] Đặt version ở mọi nơi bằng một lệnh, rồi cập nhật các file lock:
  ```bash
  node scripts/set-version.mjs 0.2.0
  ```
  ```bash
  cargo check --workspace && npm install --prefix ui && npm install
  ```
- [ ] `node scripts/set-version.mjs --check` báo `ok` cho cả 4 file: `Cargo.toml`, `src-tauri/tauri.conf.json`, `ui/package.json`, `package.json`.
- [ ] Viết mục `## 0.2.0` trong `CHANGELOG.md`. Đây là ghi chú trên GitHub và trong banner cập nhật của app. `node scripts/release-notes.mjs 0.2.0` in ra đúng nội dung đó.
- [ ] Commit "chore: release v0.2.0", tạo tag `v0.2.0` rồi push tag. Workflow **Release** sẽ build và tạo GitHub Release ở dạng nháp.

## 2. Secret

**Bắt buộc**: khóa ký bản cập nhật (cách tạo xem [`updater.md`](updater.md)). Thiếu khóa thì workflow dừng ngay ở bước đầu.

| Tên | Loại | Dùng cho |
|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret | ký gói cập nhật |
| `TAURI_UPDATER_PUBKEY` | variable | khóa công khai được đóng vào app để kiểm tra gói cập nhật |

**Tùy chọn**: thiếu thì vẫn build được, chỉ là bản cài chưa ký.

| Secret | Dùng cho |
|---|---|
| `APPLE_CERTIFICATE` (p12 dạng base64), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY` | ký app macOS |
| `APPLE_ID`, `APPLE_PASSWORD` (app-specific password), `APPLE_TEAM_ID` | notarize |

- Chưa ký trên macOS: lần đầu mở, bấm chuột phải vào app → Open. Hoặc chạy `xattr -dr com.apple.quarantine /Applications/tg-dock.app`.
- Windows chưa ký: SmartScreen sẽ cảnh báo, bấm "More info" → "Run anyway". Muốn ký thì thêm `bundle.windows.certificateThumbprint` hoặc `signCommand` vào `tauri.conf.json`.

## 3. Kiểm tra bản cài (mỗi hệ điều hành)

**Cài đặt**
- [ ] Cài được: macOS dùng `.dmg` (universal, chạy trên cả Apple Silicon lẫn Intel); Windows dùng `.msi` hoặc `-setup.exe`.
- [ ] Icon đúng ở Dock / Start / thanh tác vụ. Icon trên menu bar (macOS) là icon đơn sắc và đổi màu theo nền sáng/tối.

**Mở lần đầu và kết nối**
- [ ] Mở lần đầu với config trống thì vào màn Lần mở đầu (4 bước).
- [ ] Nhập token Jira và GitLab, bấm Kiểm tra kết nối thì báo "kết nối được".
- [ ] Token nằm trong Keychain / Credential Manager, không có trong `config.json` và không có trong file log.

**Các màn hình chính**
- [ ] Công việc, Sprint, Merge Request, Deploy và Review LinearB đều tải được dữ liệu thật.
- [ ] Deploy: tạo một tag thử thì hộp xác nhận của hệ điều hành hiện ra; tag được tạo; pipeline được theo dõi.
- [ ] Review LinearB, chạy thật một lần trên MR thử:
  - [ ] Chọn comment → AI sửa → diff hiện ra kèm comment.
  - [ ] Bấm "Duyệt & push…" → "Commit & push" thì nhánh có commit mới và comment đã được trả lời + resolve.
  - [ ] Có người push lên nhánh trong lúc chờ duyệt thì push bị từ chối (lease), lần chạy quay về chờ duyệt kèm lỗi.

**Khay hệ thống và chạy nền**
- [ ] Bật khay trong Cài đặt > Hệ thống:
  - [ ] Đóng cửa sổ thì app vẫn chạy trên khay. Trên macOS icon Dock biến mất.
  - [ ] Bấm icon khay / chọn "Mở tg-dock" thì cửa sổ hiện lại.
- [ ] Menu khay hiện "đồng bộ N phút trước", MR cần review, LinearB, Diff chờ duyệt. Bấm từng mục thì mở đúng màn.
- [ ] Tắt khay rồi đóng cửa sổ thì app thoát.
- [ ] Thông báo:
  - [ ] Mở app không bắn thông báo nào.
  - [ ] Sau một lần poll có comment LinearB mới hoặc MR mới cần review thì có thông báo.
  - [ ] Agent sửa xong thì có thông báo "AI sửa xong".
  - [ ] Pipeline của tag lỗi thì có thông báo.
  - [ ] Bấm thông báo thì cửa sổ mở đúng màn.
- [ ] Cho máy ngủ vài phút rồi đánh thức: app làm mới dữ liệu.
- [ ] Bật "Mở khi đăng nhập", đăng xuất rồi đăng nhập lại: app chạy ẩn trên khay (`--hidden`).
- [ ] Mở app lần thứ hai thì cửa sổ cũ được đưa lên, không mở thêm app mới.
- [ ] Windows: thông báo có icon màu, dòng phụ `!MR · project`, nút **Review**/**Xem MR** và **Mở GitLab**. Bấm vào thông báo mở đúng màn hình, bấm **Mở GitLab** mở trình duyệt.

**Tự cập nhật** (cần bản trước đã có updater)
- [ ] Release nháp có `latest.json` với `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`, cùng các file `.sig`.
- [ ] Cài bản trước, Publish bản này, bấm **Check now** trong Settings › System: banner "TG Dock X.Y.Z is ready" hiện ra, **What's new** hiện đúng ghi chú.
- [ ] **Update and restart**: thanh tải chạy, app mở lại ở bản mới, cấu hình và token vẫn còn.

## 4. Công bố

- [ ] Ghi chú trong bản nháp lấy từ `CHANGELOG.md`. Sửa ở trang GitHub thì không đổi ghi chú trong app (xem [`updater.md`](updater.md)).
- [ ] Bấm Publish release. Các máy đã cài sẽ thấy bản mới trong vòng 6 giờ, hoặc ngay lần mở app tiếp theo.

## Ghi chú

- Bundle id là `dev.tgdock.app`, đã chốt trong spec (đường dẫn config phụ thuộc vào nó). Tauri cảnh báo vì id kết thúc bằng `.app`, có thể bỏ qua.
- Bản Linux (`.deb`) build được bằng `npx tauri build --bundles deb`, nhưng chưa được hỗ trợ chính thức.
- Build bản Windows ngay trên Linux (khi chưa có máy Windows hay CI), dùng MinGW, bản chưa ký:
  ```bash
  sudo apt-get install -y nsis gcc-mingw-w64-x86-64 && rustup target add x86_64-pc-windows-gnu
  ```
  ```bash
  npx tauri build --target x86_64-pc-windows-gnu --bundles nsis
  ```
  Kết quả: `target/x86_64-pc-windows-gnu/release/bundle/nsis/TG Dock_<version>_x64-setup.exe`. Bộ cài đã chứa `WebView2Loader.dll`. Bản chính thức vẫn nên build bằng MSVC qua workflow Release.
