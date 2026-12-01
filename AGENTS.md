# Notes – agent guide

Monorepo: `app/` (Expo SDK 58 iOS app, see `app/AGENTS.md` for Expo rules), `web/` (Preact + Vite web editor and public landing/guide, served as Worker static assets), `desktop/` (Linux Tauri/Rust app sharing the web editor UI) and `server/` (Cloudflare Worker).

## Verify
- Web: `cd web && npm run build` (typecheck + Vite build into `web/dist`, which the Worker serves).
- Server: `cd server && npm run typecheck`; end-to-end: `npm run db:migrate:local && npm run dev` then `npm run e2e`.
- Desktop: `cd desktop && npm run build`; full Rust/bundle build needs WebKitGTK system packages (use `.github/workflows/linux-release.yml` or an Ubuntu 22.04 container). Run root `npm ci` first in a clean checkout: root `package.json` is only a small dependency anchor because `app/src/lib` is imported across package boundaries.
- App: `cd app && npx tsc --noEmit && CI=1 npx expo lint && npx expo-doctor`; bundle check: `npx expo export --platform ios --output-dir /tmp/x`.
- Markdown round-trip lives in `app/src/lib/markdown.ts` (HTML from TipTap <-> stored Markdown); keep it lossless.

## Notes
- npm installs in `app/` need `npx expo install` (react-dom is pinned to match react to avoid peer conflicts).
- After changing `server/wrangler.jsonc`, run `npm run types`.
- Local email sending is simulated by wrangler; messages are written under `server/.wrangler/tmp/email`.
- `web/` imports `app/src/lib/crypto.ts` and `app/src/lib/markdown.ts` via the `@shared/crypto` and `@shared/markdown` aliases (deps deduped to web/node_modules).
- New API path prefixes must be added to `assets.run_worker_first` in `server/wrangler.jsonc` and to the Vite proxy in `web/vite.config.ts`.
- The Linux app (`desktop/`) is Tauri v2. It reuses `web/src` for the editor UI; desktop-only native behavior is injected through `web/src/platform.ts` and `configureApi` in `web/src/api.ts`. Update signing uses the GitHub secret `TAURI_SIGNING_PRIVATE_KEY`; the public key is in `desktop/src-tauri/tauri.conf.json`. Never rotate it casually or existing installs stop updating. `desktop/src-tauri/vendor/tauri-plugin-updater` is a deliberate minimal patch of upstream 2.14.1: it adds rpm `--nosignature` only after Tauri has already verified the updater minisign signature, because Fedora 45 refuses otherwise-unsigned RPM files. Keep this patch in sync when upgrading the updater plugin.
- Crypto format is shared by app and e2e test (`app/src/lib/crypto.ts`); changing it breaks existing data.
- Web sign-in (`/auth/email/start`, `/auth/device/start`) is gated by Cloudflare Turnstile when the request has an `Origin` header (browsers); the iOS app sends none and is not challenged. Sitekey + allowed hostnames are `vars` in `server/wrangler.jsonc` (served to the web via `GET /auth/config`), the secret is `TURNSTILE_SECRET` (`.dev.vars` locally with `TURNSTILE_HOSTNAMES=localhost,127.0.0.1`). Headless browsers get an interactive challenge, so automated UI tests must stub `challenges.cloudflare.com`.
- The web note view uses one TipTap instance for reading and editing (`web/src/NoteEditor.tsx`), like the iOS editor.
- iOS app lock (`app/src/lib/appLock.ts`, overlay in `app/src/components/AppLockScreen.tsx`): 6-digit app passcode checked against a value bound to the master key, optional Face ID/Touch ID via `expo-local-authentication` (native: needs a new dev build), stored in the Keychain and wiped on sign-out. Wrap anything that opens a system picker in `withoutAppLock` so returning from it doesn't lock the app.
