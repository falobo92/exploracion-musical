// Construye la versión web para Vercel con la Build Output API v3 (.vercel/output):
//   static/            → la interfaz (Vite)
//   functions/api.func → una sola función Node con todo /api/* (youtubei.js incluido)
// Vercel despliega esa carpeta tal cual; no hace falta configurar nada más en el panel.
import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import { build as bundle } from 'rolldown';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, '.vercel/output');
const fn = resolve(out, 'functions/api.func');
const region = process.env.ATLAS_REGION || 'gru1';

const started = Date.now();
await rm(out, { recursive: true, force: true });

// 1) Interfaz
await viteBuild({
  configFile: resolve(root, 'vite.web.config.ts'),
  logLevel: 'warn',
  build: { outDir: resolve(out, 'static'), emptyOutDir: true },
});

// 2) Función: un único archivo ESM autocontenido.
await mkdir(fn, { recursive: true });
await bundle({
  input: resolve(root, 'server/node.ts'),
  platform: 'node',
  logLevel: 'warn',
  transform: {
    // Clave de sesión de respaldo, distinta en cada despliegue (si no hay Redis ni ATLAS_SECRET).
    define: { 'process.env.ATLAS_BUILD_SECRET': JSON.stringify(randomBytes(32).toString('base64url')) },
  },
  output: {
    file: resolve(fn, 'index.mjs'),
    format: 'esm',
    codeSplitting: false,
    minify: true,
  },
});
await writeFile(
  resolve(fn, '.vc-config.json'),
  JSON.stringify(
    {
      runtime: 'nodejs22.x',
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      shouldAddHelpers: false,
      supportsResponseStreaming: true,
      maxDuration: 60,
      regions: [region],
    },
    null,
    2,
  ),
);

// 3) Rutas y cabeceras
const security = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
const config = {
  version: 3,
  routes: [
    { src: '/assets/(.*)', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/(.*)', headers: security, continue: true },
    { src: '/api/(.*)', dest: '/api' },
    { handle: 'filesystem' },
    { src: '/(.*)', headers: { 'cache-control': 'public, max-age=0, must-revalidate' }, dest: '/index.html' },
  ],
};
await writeFile(resolve(out, 'config.json'), JSON.stringify(config, null, 2));

const size = (await stat(resolve(fn, 'index.mjs'))).size;
console.log(`✓ .vercel/output listo en ${((Date.now() - started) / 1000).toFixed(1)} s · función ${(size / 1024 / 1024).toFixed(2)} MB · región ${region}`);
