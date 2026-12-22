// Versión web (la que se despliega en Vercel). En desarrollo, `/api/*` lo atiende el mismo
// código de servidor que corre en Vercel (server/node.ts), cargado al vuelo por Vite.
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function atlasApi(): Plugin {
  return {
    name: 'atlas-api',
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (!req.url?.startsWith('/api/')) return next();
        const mod = (await server.ssrLoadModule(resolve(import.meta.dirname, 'server/node.ts'))) as {
          default: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
        };
        await mod.default(req, res);
      });
    },
  };
}

export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  base: '/',
  // Los datos grandes se sirven como texto con su propia caché, sin analizarlos como JavaScript.
  define: { 'import.meta.env.ATLAS_WEB': 'true' },
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src/renderer/src'),
      '@shared': resolve(import.meta.dirname, 'src/shared'),
    },
  },
  plugins: [react(), tailwindcss(), atlasApi()],
  server: { port: 5180 },
  build: { outDir: resolve(import.meta.dirname, 'out/web'), emptyOutDir: true, chunkSizeWarningLimit: 900 },
});
