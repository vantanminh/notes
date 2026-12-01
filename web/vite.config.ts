import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const api = 'http://127.0.0.1:8787';
const apiPaths = ['/auth', '/keys', '/sync', '/folders', '/me', '/files', '/device', '/download'];

export default defineConfig({
  tsconfig: fileURLToPath(new URL('./tsconfig.json', import.meta.url)),
  resolve: {
    // Crypto format is shared with the iOS app; it is imported from there so both can never drift.
    alias: {
      '@shared/crypto': fileURLToPath(new URL('../app/src/lib/crypto.ts', import.meta.url)),
      '@shared/folders': fileURLToPath(new URL('../app/src/lib/folderStore.ts', import.meta.url)),
      '@shared/markdown': fileURLToPath(new URL('../app/src/lib/markdown.ts', import.meta.url)),
    },
    // ...but its dependencies must resolve from web/node_modules, not app/.
    dedupe: ['@noble/ciphers', '@noble/hashes', '@scure/base', 'marked', 'node-html-markdown'],
  },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  server: { proxy: Object.fromEntries(apiPaths.map((p) => [p, api])) },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
});
