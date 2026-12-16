// Build solo-navegador (modo demo / futuro PWA o móvil). La app completa es la de escritorio.
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared'),
    },
  },
  plugins: [react(), tailwindcss()],
  server: { port: 5180 },
  build: { outDir: resolve(__dirname, 'out/web'), emptyOutDir: true },
});
