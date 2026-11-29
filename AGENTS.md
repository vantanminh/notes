# Notes – agent guide

Monorepo: `app/` (Expo SDK 58 iOS app, see `app/AGENTS.md` for Expo rules) and `server/` (Cloudflare Worker).

## Verify
- Server: `cd server && npm run typecheck`; end-to-end: `npm run db:migrate:local && npm run dev` then `npm run e2e`.
- App: `cd app && npx tsc --noEmit && CI=1 npx expo lint && npx expo-doctor`; bundle check: `npx expo export --platform ios --output-dir /tmp/x`.
- Markdown round-trip lives in `app/src/lib/markdown.ts` (HTML from TipTap <-> stored Markdown); keep it lossless.

## Notes
- npm installs in `app/` need `npx expo install` (react-dom is pinned to match react to avoid peer conflicts).
- After changing `server/wrangler.jsonc`, run `npm run types`.
- Local email sending is simulated by wrangler; messages are written under `server/.wrangler/tmp/email`.
- Crypto format is shared by app and e2e test (`app/src/lib/crypto.ts`); changing it breaks existing data.
