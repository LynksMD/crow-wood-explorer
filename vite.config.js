import { defineConfig } from 'vite';
import { fastAssets } from './scripts/vite-fast-assets.mjs';

export default defineConfig({
  // Relative base so the built game works from any folder or static host.
  base: './',
  // /room/* is the online lobby server (npm run server, port 8787)
  server: { open: true, proxy: { '/room': { target: 'ws://localhost:8787', ws: true } } },
  preview: { proxy: { '/room': { target: 'ws://localhost:8787', ws: true } } },
  build: { chunkSizeWarningLimit: 1200 },
  // gzipped twins of the .glb models, WebP character portraits (scripts/vite-fast-assets.mjs)
  plugins: [fastAssets()],
});
