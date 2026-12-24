/**
 * Canciones que la comunidad de MusicBrainz etiquetó con un estilo o un tema («anarcho-punk», «protest»).
 * API pública de ListenBrainz, sin clave. A veces tarda o corta la conexión: quien la usa sigue sin ella.
 */
export interface TagQuery {
  tags: string[];
  /** Todas las etiquetas a la vez, y no cualquiera. */
  all?: boolean;
  limit?: number;
}

export interface TaggedSong {
  artist: string;
  title: string;
  year?: string;
  /** El lugar del artista, en inglés: un país casi siempre, a veces una ciudad. */
  area?: string;
  /** De las pedidas, las que lleva. */
  tags: string[];
  /** Quién lleva la etiqueta: la grabación, su disco o el artista. */
  on: 'recording' | 'release' | 'artist';
  url: string;
}

type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
const ROOT = 'https://api.listenbrainz.org/1';
const TIMEOUT_MS = 9000;
const MBID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Recorta lo que llega por IPC o por el puente. */
export function cleanTagQuery(raw: unknown): TagQuery | null {
  const q = (raw ?? {}) as Record<string, unknown>;
  const tags = Array.isArray(q.tags) ? [...new Set(q.tags.filter((t): t is string => typeof t === 'string').map((t) => t.toLowerCase().replace(/[^\p{L}\p{N}&'! -]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)).filter(Boolean))].slice(0, 5) : [];
  if (!tags.length) return null;
  return { tags, all: q.all === true, limit: Math.max(1, Math.min(Number(q.limit) || 40, 50)) };
}

interface Meta {
  artist?: { name?: string; artists?: Array<{ area?: string; artist_mbid?: string }> };
  recording?: { name?: string; first_release_date?: string };
  release?: { year?: number };
  tag?: { artist?: Array<{ tag: string }>; recording?: Array<{ tag: string }>; release_group?: Array<{ tag: string }> };
}

export async function taggedSongs(fetchFn: FetchLike, raw: unknown, userAgent?: string, signal?: AbortSignal): Promise<TaggedSong[]> {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Consulta cancelada.', 'AbortError');
  const q = cleanTagQuery(raw);
  if (!q) return [];
  const headers: Record<string, string> = userAgent ? { 'User-Agent': userAgent } : {};
  const get = async (url: string): Promise<unknown> => {
    const ask = () => {
      if (signal?.aborted) throw signal.reason ?? new DOMException('Consulta cancelada.', 'AbortError');
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const combined = signal ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : signal) : timeout;
      return fetchFn(url, { headers, signal: combined });
    };
    // Un corte suelto es corriente; si se canceló no se reintenta.
    const res = await ask().catch((error) => {
      if (signal?.aborted) throw error;
      return ask();
    });
    if (!res.ok) throw new Error(`ListenBrainz no respondió (${res.status}).`);
    return res.json();
  };
  const params = new URLSearchParams([...q.tags.map((t) => ['tag', t]), ['operator', q.all ? 'AND' : 'OR'], ['pop_begin', '0'], ['pop_end', '100'], ['count', String(q.limit)]]);
  const found = await get(`${ROOT}/lb-radio/tags?${params}`);
  const ids = (Array.isArray(found) ? found : []).map((r: { recording_mbid?: string }) => r?.recording_mbid ?? '').filter((id) => MBID.test(id)).slice(0, q.limit);
  if (!ids.length) return [];
  const data = (await get(`${ROOT}/metadata/recording/?recording_mbids=${ids.join(',')}&inc=artist+tag+release`)) as Record<string, Meta> | null;
  return ids.flatMap((id): TaggedSong[] => {
    const m = data?.[id];
    const artist = m?.artist?.name?.trim();
    const title = m?.recording?.name?.trim();
    if (!m || !artist || !title) return [];
    const has = (list?: Array<{ tag: string }>) => q.tags.filter((t) => list?.some((x) => x.tag.toLowerCase() === t));
    const of = [['recording', has(m.tag?.recording)], ['release', has(m.tag?.release_group)], ['artist', has(m.tag?.artist)]] as const;
    const [on, tags] = of.find(([, list]) => list.length && (!q.all || list.length === q.tags.length)) ?? of.find(([, list]) => list.length) ?? ['recording', []];
    if (!tags.length) return [];
    const first = m.artist?.artists?.[0];
    return [{
      artist, title, tags: [...tags], on,
      year: m.recording?.first_release_date?.slice(0, 4) || undefined,
      area: first?.area,
      url: on === 'artist' && first?.artist_mbid ? `https://musicbrainz.org/artist/${first.artist_mbid}/tags` : `https://musicbrainz.org/recording/${id}`,
    }];
  });
}
