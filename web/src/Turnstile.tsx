import { useEffect, useRef } from 'preact/hooks';
import { Api } from './api';

type RenderOptions = {
  sitekey: string;
  action: string;
  theme: 'auto';
  size: 'flexible';
  callback: (token: string) => void;
  'expired-callback': () => void;
  'error-callback': () => void;
};
type TurnstileApi = { render: (el: HTMLElement, options: RenderOptions) => string; reset: (id: string) => void; remove: (id: string) => void };
declare global {
  interface Window { turnstile?: TurnstileApi }
}

let ready: Promise<{ api: TurnstileApi; siteKey: string }> | null = null;
const load = () => (ready ??= Promise.all([
  Api.authConfig(),
  new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile')));
    script.onerror = () => reject(new Error('turnstile'));
    document.head.appendChild(script);
  }),
]).then(([config, api]) => ({ api, siteKey: config.turnstileSiteKey })).catch((e) => {
  ready = null;
  throw e;
}));

/**
 * Explicitly rendered Turnstile widget. Tokens are single-use: bump `resetKey` after each request that spent one
 * so the widget issues a fresh token for the next attempt.
 */
export function Turnstile({ action, resetKey, onToken, onError }: { action: string; resetKey: number; onToken: (token: string | null) => void; onError: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: TurnstileApi; id: string } | null>(null);
  const handlers = useRef({ onToken, onError });
  handlers.current = { onToken, onError };

  useEffect(() => {
    let alive = true;
    load().then(({ api, siteKey }) => {
      if (!alive || !box.current) return;
      const id = api.render(box.current, {
        sitekey: siteKey,
        action,
        theme: 'auto',
        size: 'flexible',
        callback: (token) => handlers.current.onToken(token),
        'expired-callback': () => handlers.current.onToken(null),
        'error-callback': () => {
          handlers.current.onToken(null);
          handlers.current.onError();
        },
      });
      widget.current = { api, id };
    }, () => alive && handlers.current.onError());
    return () => {
      alive = false;
      if (widget.current) widget.current.api.remove(widget.current.id);
      widget.current = null;
    };
  }, [action]);

  useEffect(() => {
    if (!resetKey || !widget.current) return;
    handlers.current.onToken(null);
    widget.current.api.reset(widget.current.id);
  }, [resetKey]);

  return <div class="turnstile" ref={box} />;
}
