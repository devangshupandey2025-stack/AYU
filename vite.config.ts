import { readFileSync } from 'node:fs';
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
      generateBundle() {
        for (const name of ['VH_M_Heart.glb', 'heart.glb']) {
          this.emitFile({ type: 'asset', fileName: `models/${name}`, source: readFileSync(fromRoot(`models/${name}`)) });
        }
      },
    },
  ],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: {
    rollupOptions: {
      input: { app: fromRoot('index.html'), legacy: fromRoot('legacy.html') },
    },
  },
});
