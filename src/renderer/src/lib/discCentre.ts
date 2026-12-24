import { useEffect, useState } from 'react';
import type { ArchiveArt } from '@shared/archiveOrg';
import { coverSources } from './cover';

/** Dónde tiene el agujero la foto de un disco, medido desde su centro en partes del ancho. */
export interface DiscCentre { x: number; y: number }

/** Lado al que se reduce la foto para medirla. */
export const CENTRE_PX = 120;
/** Hasta dónde se busca: más lejos, no es un disco mal encuadrado. */
const REACH = 0.09;
/** Los bordes más cercanos al agujero apuntan a cualquier lado: no cuentan. */
const NEAR = 0.1;
/** Cuánto debe sobresalir el centro frente al resto de puntos probados. */
const CLEAR = 1.5;
/** Bastan estos bordes para acertar; con todos tarda el triple. */
const EDGES = 1800;

/**
 * El borde de la etiqueta, los surcos y el canto son círculos con un mismo centro, y el cambio de luz en cada uno apunta
 * a él. Cada borde vota por los puntos que tiene enfrente y gana el más votado; las letras votan a todos lados y se
 * anulan. `null` si ninguno destaca: no es la foto de un disco, o no se distingue.
 */
export function centreOf(light: ArrayLike<number>, size = CENTRE_PX): DiscCentre | null {
  const middle = (size - 1) / 2;
  const edges: number[][] = [];
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
    const i = y * size + x;
    const gx = light[i + 1] - light[i - 1] + (light[i + 1 - size] - light[i - 1 - size] + light[i + 1 + size] - light[i - 1 + size]) / 2;
    const gy = light[i + size] - light[i - size] + (light[i + size - 1] - light[i - size - 1] + light[i + size + 1] - light[i - size + 1]) / 2;
    const force = Math.hypot(gx, gy);
    // Con la raíz, un surco tenue también cuenta y una letra blanca no manda sobre todos.
    if (force > 6 && Math.hypot(x - middle, y - middle) > NEAR * size) edges.push([x, y, gx / force, gy / force, Math.sqrt(force)]);
  }
  if (edges.length < size) return null;
  const every = Math.ceil(edges.length / EDGES);
  const voters = edges.filter((_, i) => i % every === 0);
  const votes = (cx: number, cy: number) => {
    let sum = 0;
    for (const [x, y, nx, ny, weight] of voters) {
      // Lo que se desvía del centro la línea que sale de ese borde.
      const miss = (cx - x) * ny - (cy - y) * nx;
      if (miss < 4 && miss > -4) sum += weight / (1 + miss * miss);
    }
    return sum;
  };
  let best = { x: middle, y: middle, votes: 0 };
  let total = 0;
  let tried = 0;
  const reach = Math.round(REACH * size);
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    const v = votes(middle + dx, middle + dy);
    total += v;
    tried++;
    if (v > best.votes) best = { x: middle + dx, y: middle + dy, votes: v };
  }
  if (best.votes < CLEAR * (total / tried)) return null;
  const rough = best;
  for (let dy = -0.75; dy <= 0.75; dy += 0.25) for (let dx = -0.75; dx <= 0.75; dx += 0.25) {
    const v = votes(rough.x + dx, rough.y + dy);
    if (v > best.votes) best = { x: rough.x + dx, y: rough.y + dy, votes: v };
  }
  return { x: (best.x - middle) / size, y: (best.y - middle) / size };
}

async function measure(url: string): Promise<DiscCentre | null> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.referrerPolicy = 'no-referrer';
  image.src = url;
  await image.decode();
  // La foto de un disco es cuadrada; la de una carpeta, casi nunca.
  if (Math.abs(image.naturalWidth / image.naturalHeight - 1) > 0.05) return null;
  // El mismo recorte con que se ve: cuadrado y centrado.
  const scale = CENTRE_PX / Math.min(image.naturalWidth, image.naturalHeight);
  const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CENTRE_PX;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  // Se corre el destino y no el origen: un SVG sin medidas se recorta mal por el origen.
  context.drawImage(image, (CENTRE_PX - width) / 2, (CENTRE_PX - height) / 2, width, height);
  const { data } = context.getImageData(0, 0, CENTRE_PX, CENTRE_PX);
  return centreOf(Float32Array.from({ length: CENTRE_PX * CENTRE_PX }, (_, i) => 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2]));
}

const MAX_CACHE = 200;
const cache = new Map<string, DiscCentre | null>();

/** Lo medido en una foto: `null` si no se le ve agujero, `undefined` mientras se mide. */
function useMeasured(src?: string): DiscCentre | null | undefined {
  const [, setRead] = useState(0);
  useEffect(() => {
    if (!src || cache.has(src)) return;
    let alive = true;
    void (async () => {
      let found: DiscCentre | null = null;
      // La miniatura llega antes, pero en la web el archivo no deja leerla; la foto grande sí.
      for (const url of [...new Set([src, coverSources(src, undefined, 1080)[0]])]) {
        try {
          found = await measure(url);
          break;
        } catch {
          // Sin permiso o sin conexión: se prueba la siguiente.
        }
      }
      if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
      cache.set(src, found);
      if (alive) setRead((n) => n + 1);
    })();
    return () => {
      alive = false;
    };
  }, [src]);
  return src ? cache.get(src) : null;
}

/** El agujero de la foto de un disco del archivo. `null` si no se sabe: gira por la mitad de la foto. */
export const useDiscCentre = (src?: string): DiscCentre | null => useMeasured(src) ?? null;

/** En The Great 78 Project, la letra final es la cara del disco. Sin ella puede ser la caja de un álbum, con su portada. */
const ONE_SIDE = /_gbia\d+[a-z]$/;

/** Si la imagen es un disco o una portada, mirándola cuando el identificador no basta. `undefined` mientras se mira. */
export function useDiscArt(art: ArchiveArt, src?: string): ArchiveArt | undefined {
  const doubt = art === 'label' && Boolean(src) && !ONE_SIDE.test(src!);
  const seen = useMeasured(doubt ? src : undefined);
  if (!doubt) return art;
  return seen === undefined ? undefined : seen ? 'label' : 'cover';
}

/** Pone el agujero en el eje y agranda la foto lo justo para que siga llenando el círculo. */
export function onSpindle(centre: DiscCentre | null, least = 1): { transform: string } {
  const { x, y } = centre ?? { x: 0, y: 0 };
  const scale = Math.max(least, 1 / (1 - 2 * Math.max(Math.abs(x), Math.abs(y))));
  return { transform: `scale(${scale.toFixed(4)}) translate(${(-x * 100).toFixed(2)}%, ${(-y * 100).toFixed(2)}%)` };
}
