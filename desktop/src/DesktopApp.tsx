import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { useEffect, useRef, useState } from 'preact/hooks';
import { App as NotesApp } from '../../web/src/App';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

type UpdateState = {
  update: Update;
  status: 'available' | 'downloading' | 'installing' | 'error';
  downloaded: number;
  total: number;
  error?: string;
};

export function DesktopApp() {
  const [state, setState] = useState<UpdateState | null>(null);
  const [currentVersion, setCurrentVersion] = useState('');
  const installing = useRef(false);

  useEffect(() => {
    void getVersion().then(setVersionSafe, () => {});
    function setVersionSafe(version: string) {
      setCurrentVersion(version);
    }
    let stopped = false;
    const run = async () => {
      if (installing.current) return;
      try {
        const update = await check();
        if (!stopped && update) {
          setState((current) => (current?.update.version === update.version ? current : { update, status: 'available', downloaded: 0, total: 0 }));
        }
      } catch {
        // Update checks must never prevent the notes app from opening.
      }
    };
    void run();
    const timer = setInterval(() => void run(), CHECK_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  const install = async () => {
    if (!state || installing.current) return;
    installing.current = true;
    const update = state.update;
    let downloaded = 0;
    let total = state.total;
    setState({ ...state, status: 'downloading', error: undefined });
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') total = event.data.contentLength ?? 0;
        if (event.event === 'Progress') downloaded += event.data.chunkLength;
        setState({ update, status: event.event === 'Finished' ? 'installing' : 'downloading', downloaded, total });
      });
      await relaunch();
    } catch (error) {
      installing.current = false;
      setState({ update, status: 'error', downloaded, total, error: error instanceof Error ? error.message : String(error) });
    }
  };

  const percent = state?.total ? Math.min(100, Math.round((state.downloaded / state.total) * 100)) : 0;
  return (
    <>
      <NotesApp />
      {state && (
        <div class="update-toast" role="status" aria-live="polite">
          {state.status === 'available' && (
            <>
              <div>
                <b>Dymini Notes {state.update.version} đã sẵn sàng</b>
                <p class="muted small">Bạn đang dùng {currentVersion || state.update.currentVersion}. Bản cập nhật đã được ký và xác minh.</p>
              </div>
              <div class="update-actions">
                <button class="note-action primary" onClick={() => void install()}>Cập nhật</button>
                <button class="note-action" onClick={() => (void state.update.close(), setState(null))}>Để sau</button>
              </div>
            </>
          )}
          {state.status === 'downloading' && (
            <>
              <b>Đang tải bản cập nhật… {state.total ? `${percent}%` : ''}</b>
              <div class="update-progress"><span style={{ width: `${state.total ? percent : 35}%` }} /></div>
            </>
          )}
          {state.status === 'installing' && (
            <>
              <b>Đang cài đặt bản cập nhật…</b>
              <p class="muted small">Nếu hệ thống hỏi quyền quản trị, hãy xác nhận để hoàn tất. Ứng dụng sẽ tự mở lại.</p>
            </>
          )}
          {state.status === 'error' && (
            <>
              <div>
                <b>Chưa cập nhật được</b>
                <p class="error small">{state.error || 'Đã có lỗi xảy ra.'}</p>
              </div>
              <div class="update-actions">
                <button class="note-action primary" onClick={() => void install()}>Thử lại</button>
                <button class="note-action" onClick={() => (void state.update.close(), setState(null))}>Đóng</button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
