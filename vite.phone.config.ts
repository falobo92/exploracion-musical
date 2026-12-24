// La app de iPhone por dentro: la misma interfaz, con su capa nativa en vez de servidor. Sale a
// ios/Atlas/Web, que Xcode copia tal cual. Con `--mode agent`, el reproductor que vive en YouTube Music.
import { resolve } from 'node:path';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const at = (path: string) => resolve(import.meta.dirname, path);
const outDir = at('ios/Atlas/Web');

/** Aquí no hay servidor: todo sale de `atlas:` y la red la lleva el teléfono, con su propia lista de sitios. */
const policy = "default-src 'none'; script-src 'self' atlas:; style-src 'self' atlas: 'unsafe-inline'; img-src 'self' atlas: data: blob: https:; media-src 'self' atlas: blob: https:; font-src 'self' atlas: data:; connect-src 'self' atlas: data: blob:; worker-src 'self' atlas: blob:";

const phonePage: Plugin = {
  name: 'atlas-phone-page',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => {
      const next = html.replace(/(http-equiv="Content-Security-Policy"\s+content=")[^"]*"/, `$1${policy}"`).replace(/ crossorigin(?=[ >])/g, '');
      if (!next.includes(policy)) throw new Error('No encontré la política de seguridad en index.html.');
      return next;
    },
  },
};

const alias = {
  // Antes que «@»: aquí sí hay capa nativa.
  '@/platform/phone': at('src/renderer/src/platform/phone/phoneBridge.ts'),
  '@': at('src/renderer/src'),
  '@shared': at('src/shared'),
  // El código de las IA con clave es el del servidor: solo usa huellas de texto.
  'node:crypto': at('src/phone/crypto.ts'),
};

/**
 * En iPhone no existe Upstash Redis: el almacén del servidor se cambia por uno en memoria, sin clientes HTTP ni
 * scripts Lua. Un alias no sirve: compara el texto del import («./store»), no el archivo al que lleva.
 */
const phoneStore: Plugin = {
  name: 'atlas-phone-store',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!source.endsWith('store')) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    return found?.id === normalizePath(at('server/store.ts')) ? normalizePath(at('src/renderer/src/platform/phone/memoryStore.ts')) : null;
  },
};

export default defineConfig(({ mode }) =>
  mode === 'agent'
    ? {
        resolve: { alias },
        plugins: [phoneStore],
        publicDir: false,
        define: { 'process.env.NODE_ENV': '"production"' },
        // El iPhone 11 llega hasta iOS 17 como mínimo admitido.
        build: { outDir, emptyOutDir: false, target: 'safari17', lib: { entry: at('src/phone/agent.entry.ts'), formats: ['iife'], name: 'AtlasAgent', fileName: () => 'agent.js' } },
      }
    : {
        root: at('src/renderer'),
        base: './',
        define: { 'import.meta.env.ATLAS_WEB': 'true', 'process.env': '{}' },
        resolve: { alias },
        plugins: [phoneStore, react(), tailwindcss(), phonePage],
        build: { outDir, emptyOutDir: true, target: 'safari17', chunkSizeWarningLimit: 1500, modulePreload: { polyfill: false } },
      },
);
