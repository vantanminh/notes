import { useEffect } from 'preact/hooks';

export function Guide() {
  useEffect(() => {
    document.title = 'Hướng dẫn dùng Dymini Notes';
  }, []);
  return (
    <main class="guide">
      <nav class="landing-nav">
        <a class="brand" href="/"><span class="logo small-logo">N</span><b>Dymini Notes</b></a>
        <div class="landing-links">
          <a href="/">Trang chủ</a>
          <a class="nav-cta" href="/app">Mở web app</a>
        </div>
      </nav>

      <header class="guide-header">
        <p class="eyebrow">Hướng dẫn sử dụng</p>
        <h1>Cài đặt và dùng Dymini Notes</h1>
        <p>Hướng dẫn này áp dụng cho Linux, web và iPhone. Ghi chú đồng bộ cùng một định dạng mã hoá trên cả ba nền tảng.</p>
      </header>

      <section id="linux" class="guide-section">
        <h2>1. Cài đặt app Linux</h2>
        <h3>Debian, Ubuntu và các bản dựa trên nền này</h3>
        <pre><code>{'curl -L -o dymini-notes.deb https://notes.dymini.com/download/linux/deb\nsudo apt install ./dymini-notes.deb'}</code></pre>
        <h3>Fedora, RHEL và các bản dùng rpm</h3>
        <pre><code>{'curl -L -o dymini-notes.rpm https://notes.dymini.com/download/linux/rpm\nsudo dnf install ./dymini-notes.rpm'}</code></pre>
        <h3>AppImage</h3>
        <pre><code>{'curl -L -o Dymini-Notes.AppImage https://notes.dymini.com/download/linux/appimage\nchmod +x Dymini-Notes.AppImage\n./Dymini-Notes.AppImage'}</code></pre>
        <p>Sau khi cài, mở <b>Dymini Notes</b> từ menu ứng dụng. Bản deb/rpm có thể hỏi quyền quản trị khi cập nhật vì package manager cần quyền ghi vào hệ thống.</p>
      </section>

      <section class="guide-section">
        <h2>2. Đăng nhập và tạo khoá mã hoá</h2>
        <ol>
          <li>Chọn <b>Dùng email</b> để nhận mã 6 số qua email, hoặc <b>Dùng điện thoại</b> để hiện mã rồi xác nhận trong app iPhone.</li>
          <li>Nếu là thiết bị đầu tiên, tạo <b>mã bảo mật 6 số</b>. Mã này bọc khoá mã hoá chính của tài khoản.</li>
          <li>Trên thiết bị tiếp theo, đăng nhập cùng email rồi nhập đúng mã bảo mật để giải mã ghi chú.</li>
        </ol>
        <p class="warning">Không có cách nào khôi phục dữ liệu nếu quên mã bảo mật và không còn bản sao khoá. Hãy ghi nhớ mã này.</p>
      </section>

      <section class="guide-section">
        <h2>3. Tạo, đọc và chỉnh sửa ghi chú</h2>
        <ul>
          <li>Bấm biểu tượng <b>ghi chú mới</b> ở đầu danh sách. Dòng đầu tiên sẽ trở thành tiêu đề.</li>
          <li>Chạm vào nội dung hoặc bấm <b>Chỉnh sửa</b> để lấy quyền sửa. Nếu thiết bị khác đang sửa, bạn có thể gửi yêu cầu nhường quyền.</li>
          <li>Thanh công cụ hỗ trợ tiêu đề, đậm, nghiêng, gạch ngang, danh sách, checklist, trích dẫn và khối mã.</li>
          <li>Dùng nút ghim để giữ ghi chú quan trọng lên đầu danh sách.</li>
          <li>Nội dung được lưu và đồng bộ tự động sau khi bạn ngừng gõ; bấm <b>Xong</b> để lưu ngay và nhường quyền chỉnh sửa.</li>
        </ul>
      </section>

      <section class="guide-section">
        <h2>4. Ảnh và tệp đính kèm</h2>
        <ul>
          <li>Bấm biểu tượng ảnh để chèn ảnh, hoặc kéo/dán ảnh trực tiếp vào editor.</li>
          <li>Bấm biểu tượng kẹp giấy để đính kèm tệp bất kỳ (tối đa 50 MB mỗi tệp).</li>
          <li>Tệp được mã hoá trước khi tải lên. Khi tải xuống trên Linux, ứng dụng hỏi vị trí lưu và giải mã cục bộ.</li>
        </ul>
      </section>

      <section class="guide-section">
        <h2>5. Thư mục và khoá riêng tư</h2>
        <ul>
          <li>Mở thanh thư mục, bấm <b>+</b> để tạo thư mục. Kéo ghi chú vào thư mục hoặc dùng menu chuyển thư mục trong ghi chú.</li>
          <li>Menu <b>⋯</b> của thư mục cho phép đổi tên, xoá, đặt mật khẩu, mở khoá hoặc khoá lại ngay.</li>
          <li>Bạn cũng có thể đặt mật khẩu riêng cho một ghi chú từ menu của ghi chú đó. Tiêu đề vẫn hiện trong danh sách, nội dung chỉ mở được sau khi nhập mật khẩu.</li>
        </ul>
      </section>

      <section class="guide-section">
        <h2>6. Cập nhật tự động trên Linux</h2>
        <ol>
          <li>Ứng dụng tự kiểm tra bản mới khi khởi động và định kỳ trong lúc chạy.</li>
          <li>Khi có bản mới, thông báo hiện ở góc phải dưới. Bấm <b>Cập nhật</b>.</li>
          <li>Gói cập nhật được tải từ GitHub Releases và xác minh chữ ký trước khi cài. Với deb/rpm, hệ thống có thể hỏi mật khẩu quản trị.</li>
          <li>Ứng dụng tự mở lại sau khi cập nhật.</li>
        </ol>
        <p><b>Trên Fedora 45:</b> nếu bạn đang dùng bản 1.6.0 hoặc 1.6.1 và cập nhật tự động báo lỗi "Failed to install package", hãy cập nhật thủ công một lần (do updater nằm trong bản cũ không tự vá được):</p>
        <pre><code>{'curl -L -o dymini-notes.rpm https://notes.dymini.com/download/linux/rpm\nsudo rpm -U --nosignature ./dymini-notes.rpm'}</code></pre>
        <p>Fedora 45 bắt buộc chữ ký OpenPGP nội bộ của gói rpm, trong khi gói đã được xác minh bằng chữ ký riêng của ứng dụng trước khi cài. Từ bản 1.6.2 trở đi, cập nhật tự động xử lý việc này cho bạn.</p>
      </section>

      <section class="guide-section">
        <h2>7. Dùng web và iPhone cùng lúc</h2>
        <ul>
          <li>Web luôn ở <a href="/app">/app</a>. Đăng nhập bằng email hoặc mã hiển thị rồi xác nhận trên iPhone.</li>
          <li>Trên web, khoá chính chỉ nằm trong bộ nhớ tab; tải lại trang sẽ cần nhập lại mã bảo mật.</li>
          <li>Cùng một ghi chú chỉ có một phiên chỉnh sửa tại một thời điểm, nhưng mọi thiết bị khác vẫn đọc được bản mới nhất.</li>
        </ul>
      </section>

      <footer class="landing-footer">
        <a href="/">← Về trang chủ</a>
        <a href="/app">Mở web app</a>
      </footer>
    </main>
  );
}
