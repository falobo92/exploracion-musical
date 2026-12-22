import type { CreatedPlaylist, Track } from '@shared/types';
import { bridge } from '@/platform/bridge';
import { musicAccounts } from '@/stores/desk';
import { resolveOnYouTube } from './discovery';

/** Pasar una lista a la app de YouTube Music o de Spotify, que siguen sonando con la pantalla apagada. */
export type PassService = 'youtube' | 'spotify';

/** Cuántas canciones admite un enlace de lista temporal de YouTube. */
const LINK_MAX = 50;

/** Listas ya creadas en esta sesión: volver a pulsar abre la misma, no crea otra igual. */
const made = new Map<string, CreatedPlaylist>();

export async function ensureVideoIds(tracks: Track[], onProgress: (done: number) => void): Promise<string[]> {
  const ids: string[] = [];
  let done = 0;
  for (const t of tracks) {
    let id = t.videoId;
    if (!id) {
      const found = await resolveOnYouTube(bridge, t.artist, t.title).catch(() => null);
      id = found?.videoId;
    }
    if (id) ids.push(id);
    onProgress(++done);
  }
  return [...new Set(ids)];
}

/** Sin cuenta a mano, YouTube arma una lista de paso con solo abrir este enlace. */
export const temporaryList = (ids: string[]) => `https://www.youtube.com/watch_videos?video_ids=${ids.slice(0, LINK_MAX).map(encodeURIComponent).join(',')}`;

export async function passTo(service: PassService, title: string, tracks: Track[], onProgress: (done: number) => void): Promise<CreatedPlaylist> {
  const key = `${service}|${tracks.map((t) => t.id).join('|')}`;
  const before = made.get(key);
  if (before) return before;
  const description = `Creada con Atlas Sónico, ${new Date().toLocaleDateString('es-CL')}`;
  let list: CreatedPlaylist;
  if (service === 'spotify') list = await bridge.spotify.createPlaylist(title, description, tracks);
  else {
    const ids = await ensureVideoIds(tracks, onProgress);
    if (!ids.length) throw new Error('No encontré estas canciones en YouTube Music.');
    list = musicAccounts()
      ? { ...(await bridge.ytm.createPlaylist(title, description, ids)), total: tracks.length }
      : { id: '', url: temporaryList(ids), added: Math.min(ids.length, LINK_MAX), total: tracks.length };
  }
  // Una lista a medias se puede volver a intentar.
  if (!list.partial) made.set(key, list);
  return list;
}
