import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'preserve-heart-assets',
      // The legacy loader resolves these paths at runtime. Emit unchanged GLBs
      // so production serves the same model paths as the development server.
      // `human-body.glb` is built by scripts/build-body.mjs and may be absent in a
      // fresh checkout, so a missing file is skipped rather than failing the build.
      generateBundle() {
        for (const name of ['VH_M_Heart.glb', 'heart.glb', 'human-body.glb']) {
          const source = fromRoot(`models/${name}`);
          if (!existsSync(source)) {
            this.warn(`models/${name} not found — skipping (run scripts/build-body.mjs to generate it)`);
            continue;
          }
          this.emitFile({ type: 'asset', fileName: `models/${name}`, source: readFileSync(source) });
        }
      },
    },
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // The Worker owns /api and /ingest. Proxying them keeps the dev frontend on a
    // single origin, which is how production behaves (Worker and SPA share one),
    // so same-origin fetch paths work unchanged in both.
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
      '/ingest': { target: 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: {
    rollupOptions: {
      input: { app: fromRoot('index.html'), legacy: fromRoot('legacy.html') },
    },
  },
});
