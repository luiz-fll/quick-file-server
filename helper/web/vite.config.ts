import { fileURLToPath } from 'node:url';
import { gjsifyBrowser } from '@gjsify/vite-plugin-gjsify';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const webRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: webRoot,
  base: '/_assets/',
  plugins: [react(), ...gjsifyBrowser()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
  },
});
