# Notes – agent guide

Monorepo: `app/` (Expo SDK 58 iOS app, see `app/AGENTS.md` for Expo rules), `web/` (Preact + Vite web editor, served as Worker static assets) and `server/` (Cloudflare Worker).

## Verify
- Web: `cd web && npm run build` (typecheck + Vite build into `web/dist`, which the Worker serves).
- Server: `cd server && npm run typecheck`; end-to-end: `npm run db:migrate:local && npm run dev` then `npm run e2e`.
- App: `cd app && npx tsc --noEmit && CI=1 npx expo lint && npx expo-doctor`; bundle check: `npx expo export --platform ios --output-dir /tmp/x`.
- Markdown round-trip lives in `app/src/lib/markdown.ts` (HTML from TipTap <-> stored Markdown); keep it lossless.

## Notes
- npm installs in `app/` need `npx expo install` (react-dom is pinned to match react to avoid peer conflicts).
- After changing `server/wrangler.jsonc`, run `npm run types`.
- Local email sending is simulated by wrangler; messages are written under `server/.wrangler/tmp/email`.
- `web/` imports `app/src/lib/crypto.ts` and `app/src/lib/markdown.ts` via the `@shared/crypto` and `@shared/markdown` aliases (deps deduped to web/node_modules).
- New API path prefixes must be added to `assets.run_worker_first` in `server/wrangler.jsonc` and to the Vite proxy in `web/vite.config.ts`.
- Crypto format is shared by app and e2e test (`app/src/lib/crypto.ts`); changing it breaks existing data.
