import { ApiError } from './api';

const messages: Record<string, string> = {
  network: 'Không có kết nối mạng. Thử lại nhé.',
  invalid_email: 'Email không hợp lệ.',
  too_soon: 'Vui lòng đợi một chút trước khi gửi lại mã.',
  rate_limited: 'Bạn thao tác quá nhanh. Thử lại sau ít phút.',
  email_failed: 'Không gửi được email. Thử lại sau.',
  code_invalid: 'Mã không đúng.',
  code_expired: 'Mã đã hết hạn. Hãy gửi lại mã mới.',
  google_invalid: 'Đăng nhập Google thất bại.',
  google_email_unverified: 'Email Google chưa được xác minh.',
  wrong_pin: 'Mã bảo mật không đúng.',
  locked: 'Nhập sai quá nhiều lần. Thử lại sau.',
};

export function errorMessage(e: unknown) {
  if (e instanceof ApiError) return messages[e.code] ?? 'Đã có lỗi xảy ra. Thử lại nhé.';
  return 'Đã có lỗi xảy ra. Thử lại nhé.';
}
