import { useEffect } from 'preact/hooks';
import { Icon } from './icons';

export function Landing() {
  useEffect(() => {
    document.title = 'Dymini Notes — Ghi chú mã hoá đầu cuối';
  }, []);
  return (
    <main class="landing">
      <nav class="landing-nav">
        <a class="brand" href="/"><span class="logo small-logo">N</span><b>Dymini Notes</b></a>
        <div class="landing-links">
          <a href="/huong-dan">Hướng dẫn</a>
          <a href="https://github.com/vantanminh/notes" target="_blank" rel="noreferrer">Mã nguồn</a>
          <a class="nav-cta" href="/app">Mở web app</a>
        </div>
      </nav>

      <section class="hero">
        <div class="hero-copy">
          <p class="eyebrow">Mã hoá đầu cuối · Đồng bộ tức thì · Mã nguồn mở</p>
          <h1>Ghi chú nhanh, riêng tư và luôn sẵn sàng trên mọi thiết bị.</h1>
          <p class="hero-text">
            Dymini Notes giữ giao diện tối giản quen thuộc trên iOS, web và Linux. Nội dung được mã hoá ngay trên thiết bị của bạn trước khi đồng bộ.
          </p>
          <div class="hero-actions">
            <a class="btn download" href="/download/linux/deb">Tải cho Debian/Ubuntu (.deb)</a>
            <a class="btn download secondary" href="/download/linux/rpm">Tải cho Fedora/RHEL (.rpm)</a>
          </div>
          <div class="alt-downloads">
            <a href="/download/linux/appimage">Tải AppImage</a>
            <span>·</span>
            <a href="/app">Dùng trên web</a>
            <span>·</span>
            <a href="/huong-dan#linux">Xem hướng dẫn cài đặt</a>
          </div>
        </div>
        <div class="hero-preview" aria-hidden="true">
          <div class="preview-window">
            <div class="preview-sidebar">
              <b>Notes</b>
              <span class="preview-item on">Kế hoạch hôm nay</span>
              <span class="preview-item">Ý tưởng dự án</span>
              <span class="preview-item">Công thức cà phê</span>
            </div>
            <div class="preview-note">
              <h2>Kế hoạch hôm nay</h2>
              <p>Hoàn thành bản nháp và đồng bộ với mọi thiết bị.</p>
              <div class="preview-check"><Icon name="checklist" size={18} /> Kiểm tra bản cập nhật Linux</div>
              <div class="preview-line" />
              <div class="preview-line short" />
            </div>
          </div>
        </div>
      </section>

      <section class="feature-grid">
        <article>
          <Icon name="padlock" size={24} />
          <h3>Riêng tư theo mặc định</h3>
          <p>Ghi chú, thư mục và tệp đính kèm được mã hoá bằng XChaCha20-Poly1305 trước khi rời thiết bị.</p>
        </article>
        <article>
          <Icon name="notes" size={24} />
          <h3>Đầy đủ như bản di động</h3>
          <p>Định dạng, checklist, ảnh, tệp, ghim, thư mục, khoá ghi chú và khoá thư mục đồng bộ với iOS/web.</p>
        </article>
        <article>
          <Icon name="sidebar" size={24} />
          <h3>UI quen thuộc</h3>
          <p>Bố cục ba cột, chế độ sáng/tối và trình soạn thảo giống web/iOS nên không phải học lại.</p>
        </article>
        <article>
          <Icon name="redo" size={24} />
          <h3>Tự cập nhật an toàn</h3>
          <p>Bản Linux kiểm tra GitHub Releases, xác minh chữ ký cập nhật rồi cài đặt gói deb, rpm hoặc AppImage phù hợp.</p>
        </article>
      </section>

      <section class="platform-section">
        <div>
          <p class="eyebrow">Ứng dụng Linux native</p>
          <h2>Nhẹ, nhanh và viết bằng Rust.</h2>
          <p>
            Phần lõi Linux dùng Rust/Tauri: networking chạy native, khoá phiên đăng nhập được cất trong Secret Service/keyring của hệ thống,
            các phép mã hoá nặng chạy native và gói cài đặt được build tự động bằng GitHub Actions.
          </p>
          <a class="text-link" href="/huong-dan#linux">Cài đặt trong vài phút →</a>
        </div>
        <div class="install-card">
          <span>Debian / Ubuntu</span>
          <code>sudo apt install ./dymini-notes.deb</code>
          <span>Fedora / RHEL</span>
          <code>sudo dnf install ./dymini-notes.rpm</code>
        </div>
      </section>

      <footer class="landing-footer">
        <span>Dymini Notes</span>
        <a href="/huong-dan">Hướng dẫn sử dụng</a>
        <a href="/app">Đăng nhập web</a>
      </footer>
    </main>
  );
}
