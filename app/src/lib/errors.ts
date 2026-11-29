import { FolderError, folderErrorMessages } from './folderStore';
import { ApiError } from './api';

const messages: Record<string, string> = {
  folders_too_large: 'Danh sách thư mục đã quá lớn để đồng bộ.',
  folder_conflict: 'Thư mục vừa thay đổi trên thiết bị khác. Hãy thử lại.',
  folder_vault_changed: folderErrorMessages.folder_vault_changed,
  network: 'Không có kết nối mạng. Thử lại nhé.',
  invalid_email: 'Email không hợp lệ.',
  too_soon: 'Vui lòng đợi một chút trước khi gửi lại mã.',
  rate_limited: 'Bạn thao tác quá nhanh. Thử lại sau ít phút.',
  email_failed: 'Không gửi được email. Thử lại sau.',
  code_invalid: 'Mã không đúng.',
  too_many_codes: 'Đã gửi quá nhiều mã cho email này hôm nay. Thử lại sau 24 giờ.',
  too_many_attempts: 'Nhập sai quá nhiều lần hôm nay. Thử lại sau 24 giờ.',
  code_expired: 'Mã đã hết hạn. Hãy gửi lại mã mới.',
  google_invalid: 'Đăng nhập Google thất bại.',
  google_email_unverified: 'Email Google chưa được xác minh.',
  wrong_pin: 'Mã bảo mật không đúng.',
  recovery_vault_changed: 'Khóa mã hóa đã thay đổi. Hãy đăng nhập lại hoặc dùng mã bảo mật.',
  recovery_invalid_key: 'Bản sao khóa không hợp lệ. Hãy dùng mã bảo mật.',
  quota_exceeded: 'Đã hết dung lượng 1 GB.',
  locked: 'Nhập sai quá nhiều lần. Thử lại sau.',
  device_code_invalid: 'Mã không đúng hoặc đã hết hạn. Hãy kiểm tra lại mã trên trình duyệt.',
};

export function errorMessage(e: unknown) {
  if (e instanceof FolderError) return folderErrorMessages[e.code];
  if (e instanceof ApiError) return messages[e.code] ?? 'Đã có lỗi xảy ra. Thử lại nhé.';
  return 'Đã có lỗi xảy ra. Thử lại nhé.';
}
