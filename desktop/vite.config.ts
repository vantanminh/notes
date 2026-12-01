import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  tsconfig: fileURLToPath(new URL('./tsconfig.json', import.meta.url)),
  clearScreen: false,
  resolve: {
    alias: {
      '@shared/crypto': fileURLToPath(new URL('../app/src/lib/crypto.ts', import.meta.url)),
      '@shared/folders': fileURLToPath(new URL('../app/src/lib/folderStore.ts', import.meta.url)),
      '@shared/markdown': fileURLToPath(new URL('../app/src/lib/markdown.ts', import.meta.url)),
    },
    dedupe: ['@noble/ciphers', '@noble/hashes', '@scure/base', 'marked', 'node-html-markdown', 'preact'],
  },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  server: { host: '127.0.0.1', port: 1420, strictPort: true },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
});
