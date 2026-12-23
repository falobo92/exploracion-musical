import type { Track } from '@shared/types';
import { angle, type Vec } from './worldGeometry';

/** Un sitio del mapa con las canciones que vienen de ahí. */
export interface Stop { id: string; name: string; place: string; at: Vec; tracks: Track[] }

/**
 * Los sitios que a esta escala se taparían van juntos en uno. Se mide en ángulos sobre la Tierra, no en la
 * pantalla: girar el mundo no cambia nada, solo acercarse. El de `front` manda sobre sus vecinos y los demás, por cantidad.
 */
export function gather(stops: Stop[], radius: number, front?: string | null, size = 50): Stop[] {
  const gap = size / Math.max(1, radius);
  const has = (s: Stop) => Boolean(front && s.tracks.some((t) => t.id === front));
  const out: Stop[] = [];
  for (const stop of [...stops].sort((a, b) => Number(has(b)) - Number(has(a)) || b.tracks.length - a.tracks.length || a.id.localeCompare(b.id))) {
    const near = out.find((s) => angle(s.at, stop.at) < gap);
    if (near) near.tracks.push(...stop.tracks);
    else out.push({ ...stop, tracks: [...stop.tracks] });
  }
  return out;
}
