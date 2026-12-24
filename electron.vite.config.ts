import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const shared = resolve(__dirname, 'src/shared');

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
    build: {
      // Los preloads corren con sandbox: deben ser CommonJS autocontenidos.
      isolatedEntries: true,
      externalizeDeps: false,
      rolldownOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          player: resolve(__dirname, 'src/preload/player.ts'),
        },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    // Permite descartar los puentes web/teléfono del bundle de escritorio.
    define: { 'import.meta.env.ATLAS_DESKTOP': 'true' },
    // En file:// los píxeles de las imágenes del globo deben poder leerse desde el canvas.
    build: { assetsInlineLimit: (file) => /[\\/]globe[\\/].+\.(webp|avif)$/.test(file) ? true : undefined },
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': shared,
      },
    },
    plugins: [react(), tailwindcss()],
  },
});
