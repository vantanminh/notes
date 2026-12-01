# Notes

Ứng dụng ghi chú tối giản cho iOS (Expo) với backend hoàn toàn trên Cloudflare Workers, mã hoá đầu cuối.

```
app/      Expo (SDK 58, expo-router, TenTap editor, expo-sqlite)
web/      Landing page, hướng dẫn và trình chỉnh sửa web (Preact + Vite), phục vụ bằng Workers Static Assets
desktop/  Ứng dụng Linux Rust/Tauri (.deb, .rpm, AppImage) dùng lại UI web và tự cập nhật qua GitHub Releases
server/   Cloudflare Worker (Hono) + D1 (ghi chú) + R2 (ảnh/tệp) + Email Sending
```


## Linux

- Tải `.deb`, `.rpm` hoặc AppImage từ trang chủ/GitHub Releases. App Linux dùng Rust/Tauri, chia sẻ editor và định dạng mã hoá với web/iOS.
- Session được lưu trong Secret Service/keyring của Linux khi có sẵn; khoá chính chỉ nằm trong bộ nhớ và cần mã bảo mật sau khi mở lại app.
- Các phép dẫn xuất khoá và mã hoá tệp lớn chạy trong Rust native; networking đi qua backend Rust của Tauri nên không chịu CORS/Origin của webview.
- Ứng dụng tự kiểm tra GitHub Releases, xác minh chữ ký minisign của gói cập nhật, sau đó cài đặt đúng định dạng deb/rpm/AppImage và khởi động lại.
- Build phát hành chạy bằng `.github/workflows/linux-release.yml` trên Ubuntu 22.04. Secret GitHub cần có: `TAURI_SIGNING_PRIVATE_KEY` (khoá riêng minisign); khoá công khai nằm trong `desktop/src-tauri/tauri.conf.json`.

## Web

- Xem, tạo và sửa ghi chú, định dạng văn bản, dùng checklist, thêm ảnh và tệp đính kèm. Có thể chỉnh sửa ghi chú có mật khẩu sau khi mở khoá.
- Thư mục đồng bộ giữa web và iPhone. Bạn có thể tạo, đổi tên, xóa thư mục và chuyển ghi chú giữa các thư mục. Khi xóa thư mục, ghi chú chuyển về **Chưa phân loại**.
- Trong menu thư mục, chọn **Khoá thư mục** để đặt mật khẩu. Ghi chú trong thư mục đã khoá được ẩn khỏi danh sách và tìm kiếm. Mở khoá một lần để đọc các ghi chú trong thư mục. Ghi chú đã có mật khẩu riêng vẫn yêu cầu mật khẩu đó. Trạng thái mở khoá được giữ trong phiên web hoặc đến khi iPhone chuyển app xuống nền.
- Web và iPhone mở ghi chú ở chế độ đọc. Khi chạm nội dung hoặc bấm Chỉnh sửa, ứng dụng xin quyền chỉnh sửa riêng cho ghi chú đó. Chỉnh sửa ghi chú đã đồng bộ cần kết nối mạng.
- Nếu thiết bị khác đang chỉnh sửa, bạn có thể gửi yêu cầu thoát. Phiên đang sửa sẽ thấy yêu cầu và có thể bấm Xong để lưu và nhường quyền. Quyền tự hết hạn sau 60 giây nếu thiết bị ngừng gia hạn.
- Đăng nhập: **Dùng điện thoại** (web hiện mã `XXXX-XXXX`, iPhone vào Cài đặt → Đăng nhập trên web để nhập và xác nhận, kiểu YouTube trên TV) hoặc **email + mã 6 số**.
- Sau đó vẫn phải nhập mã bảo mật 6 số; khoá chính chỉ nằm trong bộ nhớ tab (tải lại trang = nhập lại mã).
- Cùng một Worker phục vụ cả web và API (cùng origin, không CORS). CSP chặt (`web/public/_headers`); HTML thô trong ghi chú bị escape, link chỉ cho http(s)/mailto.

## Luồng người dùng

1. Đăng nhập / đăng ký gộp chung: email + mã 6 số, hoặc Google.
2. Mã bảo mật 6 số: lần đầu tạo (sinh khoá chính), thiết bị sau nhập để giải mã.
3. Vào danh sách ghi chú. Đồng bộ tự động.

## Mã hoá đầu cuối

- Khoá chính (MK) 256-bit ngẫu nhiên, sinh trên thiết bị, lưu trong iOS Keychain (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
- Tên thư mục và danh sách ghi chú trong từng thư mục được mã hóa bằng MK trước khi đồng bộ.
- Mật khẩu thư mục kiểm soát việc hiển thị trong web và iPhone từ phiên bản 1.5.0. Ghi chú và tệp trong thư mục tiếp tục dùng khoá mã hoá của tài khoản.
- Ghi chú (JSON: markdown + danh sách tệp) và từng tệp đính kèm mã hoá bằng XChaCha20-Poly1305 với MK; AAD gắn với id để không thể tráo đổi bản mã.
- PIN → `scrypt(N=2^14, r=8)` → `authKey` (chứng minh PIN với server) + `pinKey` (chỉ ở thiết bị).
- MK được bọc bằng `HKDF(pinKey ‖ serverShare)`. `serverShare = HMAC(KEY_PEPPER, userId)` chỉ được trả khi `authKey` đúng; server chỉ lưu `HMAC(KEY_PEPPER, authKey)`.
  - Lộ riêng D1 không đủ để dò PIN (cần thêm secret `KEY_PEPPER` của Worker).
  - Dò online bị khoá luỹ tiến sau 5 lần sai (1, 2, 4… phút, tối đa 24h).
  - Giới hạn: người vận hành có cả D1 lẫn `KEY_PEPPER` vẫn có thể dò 10^6 PIN offline. Đây là đánh đổi của PIN 6 số.
- Trên iPhone, có thể vào **Cài đặt → Khôi phục khóa** và xác nhận PIN để lưu một bản sao MK trong iCloud Keychain. Sau khi đăng nhập cùng tài khoản Dymini Notes trên iPhone khác, chọn **Khôi phục bằng iCloud Keychain**. Hai máy cần dùng cùng Apple Account và bật đồng bộ iCloud Keychain. Web mở khóa bằng PIN.
- Có thể xóa bản sao iCloud trong Cài đặt. Đăng xuất chỉ xóa khóa cục bộ. Nếu quên PIN và không có bản sao dùng được, app có tùy chọn xóa toàn bộ dữ liệu để tạo lại.
- Khoá từng ghi chú bằng mật khẩu riêng: khoá = `HKDF(scrypt(mật khẩu, salt, N=2^11) ‖ MK)` — scrypt nhẹ để mở nhanh trên điện thoại, nhưng dò mật khẩu vẫn cần MK (chỉ có trong Keychain). Mở một lần thì giữ mở đến khi app vào nền. Chỉ tiêu đề hiện trong danh sách; ảnh/tệp vẫn chỉ mã hoá bằng MK.

## Chống lạm dụng

- Mã email: 5 lần thử / mã, gửi lại sau 45s, tối đa 10 mã và 20 lần thử / email / 24h (không reset khi xin mã mới), cộng giới hạn theo IP.
- Mã bảo mật: khoá luỹ tiến sau 5 lần sai, kiểm tra trước khi tính toán.
- Ghi chú (đã mã hoá) tính chung vào 1 GB với ảnh/tệp, nên D1 không bị dùng làm kho miễn phí.
- Đăng nhập web bằng mã thiết bị: mã dùng một lần, hết hạn 10 phút, app hiện trình duyệt + vị trí để người dùng xác nhận.
- Secret (`AUTH_SECRET`, `KEY_PEPPER`) chỉ nằm trong Wrangler secrets / `.dev.vars` (bị git ignore).
- Giới hạn đã biết: session là token ký (stateless) 180 ngày, chưa thu hồi từ xa được; đổi `AUTH_SECRET` sẽ đăng xuất mọi thiết bị.

## Đồng bộ (giảm ghi DB)

- Mọi chỉnh sửa lưu local (SQLite) ngay; push lên mạng được debounce: 2.5s sau lần gõ cuối, tối đa 15s.
- Quyền chỉnh sửa được kiểm tra trong cùng transaction với cập nhật phiên bản, nên thiết bị khác vẫn đọc được trong khi phiên chỉnh sửa lưu.
- Tất cả ghi chú thay đổi gửi trong **một request = một transaction D1**, chỉ tăng `seq` một lần.
- Bỏ qua ghi chú có hash nội dung trùng lần đồng bộ trước; editor chỉ ghi khi markdown thực sự đổi.
- Mỗi dòng là compare-and-swap theo `version`; xung đột không mất dữ liệu (bản local được giữ thành ghi chú riêng).
- Pull theo cursor `seq`: khi không có gì mới chỉ tốn 1 lần đọc điểm. Poll 30s khi app mở, sync khi vào/ra nền.
- Session là token ký HMAC (stateless), không đọc DB để xác thực.

## Chạy local

```bash
# Backend
cd server
npm install
cp .dev.vars.example .dev.vars   # điền AUTH_SECRET, KEY_PEPPER (chuỗi ngẫu nhiên dài)
npm run db:migrate:local
npm run dev                      # http://localhost:8787 — email được mô phỏng, nội dung ở .wrangler/tmp/email
npm run e2e                      # kiểm thử end-to-end (cần dev server đang chạy)

# Web (dev có hot reload, proxy API sang :8787)
cd web && npm install && npm run dev

# App (cần development build vì có native module: TenTap, Google Sign-In)
cd app
npm install
cp .env.example .env             # EXPO_PUBLIC_API_URL=http://<IP-máy>:8787 khi chạy trên điện thoại
npx expo run:ios                 # hoặc: npx eas-cli@latest build --profile development --platform ios
```

## Triển khai Cloudflare

```bash
cd server
npx wrangler login
npx wrangler d1 create notes-db          # dán database_id vào wrangler.jsonc
npx wrangler r2 bucket create notes-files
npx wrangler email sending enable yourdomain.com
# Sửa wrangler.jsonc: MAIL_FROM (địa chỉ thuộc domain trên), GOOGLE_CLIENT_IDS
openssl rand -base64 48 | npx wrangler secret put AUTH_SECRET
openssl rand -base64 48 | npx wrangler secret put KEY_PEPPER   # KHÔNG đổi sau khi có người dùng
npm run db:migrate:remote
npm run deploy                           # build web/ rồi deploy Worker + static assets
```

## TestFlight (GitHub Actions, macOS runner miễn phí cho repo public)

Workflow `.github/workflows/ios-testflight.yml` chạy khi bấm *Run workflow* hoặc push tag `v*`:
`expo prebuild` → `xcodebuild archive` (ký tự động bằng App Store Connect API key) → export + upload thẳng lên TestFlight.

Cần cấu hình trong GitHub → Settings → Secrets and variables → Actions:

| Loại | Tên | Giá trị |
|---|---|---|
| Secret | `ASC_KEY_ID` | Key ID của App Store Connect API key (quyền **Admin**, để Xcode tạo chứng chỉ phân phối) |
| Secret | `ASC_ISSUER_ID` | Issuer ID (trang Users and Access → Integrations) |
| Secret | `ASC_KEY_P8` | Nội dung file `AuthKey_XXXX.p8` |
| Variable | `APPLE_TEAM_ID` | Team ID 10 ký tự |
| Variable (tuỳ chọn) | `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` | Bật Google Sign-In |
| Variable (tuỳ chọn) | `IOS_EXPORT_COMPLIANCE_CODE` | Chỉ khi App Store Connect bắt nộp và đã duyệt tài liệu mã hoá (vd. phát hành ở Pháp). Không đặt = khai mã hoá thuộc diện miễn trừ (thuật toán chuẩn, sản phẩm đại trà) |

Trước lần chạy đầu: tạo app trên App Store Connect với bundle id `com.dymini.notes` (tên "Dymini Notes"). Tên hiển thị dưới icon cũng là "Dymini Notes" vì Apple không cho dùng "Notes" (trùng app hệ thống, ITMS-90129).

## Google Sign-In

1. Google Cloud Console → tạo OAuth Client ID loại **iOS** (bundle id `com.example.notes`, đổi trong `app/app.json`).
2. `app/app.json`: thay `iosUrlScheme` bằng reversed client id (`com.googleusercontent.apps.<id>`).
3. `app/.env`: `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=<id>.apps.googleusercontent.com`.
4. `server/wrangler.jsonc`: `GOOGLE_CLIENT_IDS` chứa iOS client id (và Web client id nếu bạn đặt `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`).

## Giới hạn

- 1 GB dung lượng tệp / người dùng (`STORAGE_LIMIT_BYTES`), tối đa 50 MB / tệp, 512 KB / ghi chú (đã mã hoá).
- Ảnh được thu nhỏ còn cạnh dài 2048px, JPEG 75%.
