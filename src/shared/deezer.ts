/**
 * Tempo y duración según Deezer, la única cifra real de BPM que tiene la app. Su buscador no trae el tempo:
 * hay que abrir la ficha de cada canción. Sirve solo si artista y título son los pedidos.
 */
import { cleanTitle } from './text';
import { leadArtist, songKey, titleKey } from './trackMatch';

export interface SongRef {
  artist: string;
  title: string;
}

/** Sin `bpm`: Deezer tiene la canción pero no publica su tempo. */
export interface SongTempo {
  id?: number;
  url?: string;
  bpm?: number;
  seconds?: number;
  /** Deezer no contestó por esta: se puede volver a preguntar. */
  failed?: true;
}

type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const MAX_TEMPO_SONGS = 60;
const TIMEOUT_MS = 8_000;
const CONCURRENCY = 4;
const MAX_CARDS = 2;
const RETRY_MS = 1_500;
/** Deezer admite 50 peticiones cada 5 s por conexión; se deja un margen. */
const WINDOW_MS = 5_000;
const PER_WINDOW = 45;
const QUOTA = 4;

const sent: number[] = [];
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Con cuatro a la vez la cuota se pasa igual en una lista larga: aquí se espera antes de chocar. */
async function turn(): Promise<void> {
  for (;;) {
    const now = Date.now();
    while (sent.length && now - sent[0] >= WINDOW_MS) sent.shift();
    if (sent.length < PER_WINDOW) {
      sent.push(now);
      return;
    }
    await sleep(sent[0] + WINDOW_MS - now);
  }
}

/** Recorta lo que llega por IPC. Conserva el lugar de cada canción: una que no sirve queda en `null`. */
export function cleanTempoSongs(raw: unknown): Array<SongRef | null> {
  if (!Array.isArray(raw)) return [];
  const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 200) : '');
  return raw.map((entry, i) => {
    const song = (entry ?? {}) as Record<string, unknown>;
    const artist = text(song.artist);
    const title = text(song.title);
    return i < MAX_TEMPO_SONGS && artist && title ? { artist, title } : null;
  });
}

interface RawTrack {
  id?: number;
  title?: string;
  bpm?: number;
  duration?: number;
  artist?: { name?: string };
}

export async function deezerTempos(fetchFn: FetchLike, raw: unknown, userAgent?: string): Promise<Array<SongTempo | null>> {
  const songs = cleanTempoSongs(raw);
  const headers: Record<string, string> = userAgent ? { 'User-Agent': userAgent } : {};
  let answered = false;
  let failure: Error | undefined;

  const ask = async <T>(path: string, retry = true): Promise<T> => {
    await turn();
    const res = await fetchFn(`https://api.deezer.com/${path}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    // La cuota llega como un 200 con el error dentro.
    const data = res.ok ? ((await res.json()) as { error?: { code?: number; message?: string } }) : undefined;
    if (res.status === 429 || data?.error?.code === QUOTA) {
      if (!retry) throw new Error('Deezer pide ir más despacio.');
      await sleep(RETRY_MS);
      return ask<T>(path, false);
    }
    if (!data) throw new Error(`Deezer no respondió (${res.status}).`);
    if (data.error) throw new Error(`Deezer rechazó la consulta: ${data.error.message ?? 'sin detalle'}.`);
    answered = true;
    return data as T;
  };

  const lookUp = async ({ artist, title }: SongRef): Promise<SongTempo | null> => {
    const wanted = songKey(title);
    if (!wanted) return null;
    const quoted = (value: string) => `"${value.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim()}"`;
    const params = new URLSearchParams({ limit: '5', q: `artist:${quoted(artist)} track:${quoted(cleanTitle(title))}` });
    const found = await ask<{ data?: RawTrack[] }>(`search?${params}`);
    const exact = (track: RawTrack) => Number(titleKey(track.title ?? '') === titleKey(title));
    const matches = (found.data ?? [])
      .filter((track) => {
        const name = track.artist?.name ?? '';
        // Deezer nombra solo al artista principal: en una colaboración pedida, vale el primero.
        return Boolean(track.id) && songKey(track.title ?? '') === wanted && (leadArtist(artist, name) || leadArtist(name, artist));
      })
      // La versión en vivo o remasterizada puede tener otro tempo: primero la del título tal cual.
      .sort((a, b) => exact(b) - exact(a))
      .slice(0, MAX_CARDS);
    let best: SongTempo | null = null;
    let broken: unknown;
    for (const match of matches) {
      try {
        const card = await ask<RawTrack>(`track/${Number(match.id)}`);
        const id = Number(card.id ?? match.id);
        const link = Number.isFinite(id) && id > 0 ? { id, url: `https://www.deezer.com/track/${id}` } : {};
        const seconds = Number(card.duration) > 0 ? { seconds: Number(card.duration) } : {};
        if (Number(card.bpm) > 0) return { bpm: Number(card.bpm), ...seconds, ...link };
        best ??= { ...seconds, ...link };
      } catch (error) {
        broken = error;
      }
    }
    if (!best && broken) throw broken;
    return best;
  };

  const results: Array<SongTempo | null> = songs.map(() => null);
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < songs.length) {
      const i = next++;
      const song = songs[i];
      if (!song) continue;
      try {
        results[i] = await lookUp(song);
      } catch (error) {
        failure = error as Error;
        // Un tropiezo no es «Deezer no la tiene»: quien guarda la respuesta debe poder distinguirlos.
        results[i] = { failed: true };
      }
    }
  }));
  // Ni una respuesta: no es que las canciones no estén, es que el servicio no contesta.
  if (failure && !answered) throw failure;
  return results;
}
