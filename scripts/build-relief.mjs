#!/usr/bin/env node
/**
 * Convierte los mapas equirectangulares de la Tierra en los activos WebP de
 * src/renderer/src/assets/globe/:
 * - relieve.webp (2048×1024, grises, mar = 0) desde earth-topology.png
 * - albedo.webp (4096×2048, color) desde earth-blue-marble.jpg
 *
 * Fuente original: ejemplos de three-globe / NASA Blue Marble (licencia MIT / dominio público).
 *
 * alturas.avif (8192×4096, grises, con fondo marino) no sale de este script: se armó uniendo las
 * teselas «srtm» nivel 3 de Marble (/usr/share/digikam/marble/maps/earth/srtm/3, 16×8 de 675 px;
 * dominio público, Natural Earth), reducidas a 8192×4096 y guardadas con:
 *   magick alturas.png -quality 65 alturas.avif
 *
 * Uso: node scripts/build-relief.mjs <ruta/a/earth-topology.png> [ruta/a/earth-blue-marble.jpg]
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const reliefInput = process.argv[2];
const albedoInput = process.argv[3];
const reliefOutput = resolve('src/renderer/src/assets/globe/relieve.webp');
const albedoOutput = resolve('src/renderer/src/assets/globe/albedo.webp');

if (!reliefInput && !albedoInput) {
  console.error('Uso: node scripts/build-relief.mjs <ruta/a/earth-topology.png> [ruta/a/earth-blue-marble.jpg]');
  process.exit(1);
}

/** Con pérdida y sin canal alfa: entre las dos imágenes no deben pasar de 600 KB. */
function encodeWebp(input, output, quality, resize) {
  if (!existsSync(input)) {
    console.error(`No existe el archivo: ${input}`);
    process.exit(1);
  }
  const cwebpArgs = ['-q', String(quality), '-m', '6'];
  if (resize) cwebpArgs.push('-resize', String(resize[0]), String(resize[1]));
  cwebpArgs.push(input, '-o', output);

  const ffmpegArgs = ['-v', 'error', '-y', '-i', input];
  if (resize) ffmpegArgs.push('-vf', `scale=${resize[0]}:${resize[1]}:flags=lanczos`);
  ffmpegArgs.push('-pix_fmt', 'yuv420p', '-c:v', 'libwebp', '-compression_level', '6', '-quality', String(quality), output);

  try {
    execFileSync('cwebp', cwebpArgs, { stdio: 'inherit' });
  } catch {
    execFileSync('ffmpeg', ffmpegArgs, { stdio: 'inherit' });
  }
}

if (reliefInput) {
  encodeWebp(reliefInput, reliefOutput, 90);
  console.log(`Relieve generado en ${reliefOutput}`);
}

if (albedoInput) {
  encodeWebp(albedoInput, albedoOutput, 72, [4096, 2048]);
  console.log(`Albedo generado en ${albedoOutput}`);
}
