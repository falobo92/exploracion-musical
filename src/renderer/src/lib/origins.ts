import type { Track } from '@shared/types';
import { artistKey } from '@/stores/library';

/**
 * De dónde es cada artista cuando hubo que averiguarlo a pedido («Buscar los datos que faltan»). Se recuerda
 * por su canal de YouTube Music, que distingue a dos que se llaman igual; sin canal, por el nombre.
 */
export interface Origin {
  countryCode: string;
  city?: string;
  /** Sin fuente: lo dijo la IA. */
  source?: Track['countrySource'];
  about?: string;
  aboutUrl?: string;
}

const KEY = 'atlas.origins.v1';
const MOST = 3000;
let known: Map<string, Origin> | null = null;

function all(): Map<string, Origin> {
  if (known) return known;
  try {
    known = new Map(JSON.parse(localStorage.getItem(KEY) ?? '[]') as Array<[string, Origin]>);
  } catch {
    known = new Map();
  }
  return known;
}

export const originKey = (t: Pick<Track, 'artist' | 'artistId'>): string => t.artistId ?? artistKey(t.artist);

export function rememberOrigins(found: ReadonlyMap<string, Origin>): void {
  const map = all();
  for (const [key, origin] of found) {
    map.delete(key);
    map.set(key, origin);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify([...map].slice(-MOST)));
  } catch {
    // Sin espacio, vale para esta sesión.
  }
}

export function originPatch(origin: Origin): Partial<Track> {
  return {
    countryCode: origin.countryCode,
    countryUnchecked: undefined,
    countrySource: origin.source,
    ...(origin.city ? { city: origin.city, cityUnchecked: undefined } : {}),
    ...(origin.about && origin.source && origin.source !== 'youtube' ? { about: origin.about, aboutSource: origin.source, aboutUrl: origin.aboutUrl } : {}),
    ...(origin.source ? {} : { aboutSource: 'ai' as const }),
  };
}

/** El país lo dijo la IA y ningún catálogo lo ha confirmado: si uno lo sabe, manda. */
export const countryByAi = (t: Pick<Track, 'countryCode' | 'countrySource' | 'aboutSource'>): boolean => Boolean(t.countryCode && !t.countrySource && t.aboutSource === 'ai');

/** Lo mismo, contando las canciones que propuso la IA, que traen su país sin decir de dónde salió. */
export const countryGuessed = (t: Pick<Track, 'countryCode' | 'countrySource' | 'aboutSource' | 'origin'>): boolean => Boolean(t.countryCode && !t.countrySource && (t.aboutSource === 'ai' || t.origin === 'ai'));

/** Pone el país que ya se averiguó a las canciones que no lo traen. */
export function withOrigins(tracks: Track[]): Track[] {
  const map = all();
  return map.size ? tracks.map((t) => {
    const origin = t.countryCode ? undefined : map.get(originKey(t));
    return origin ? { ...t, ...originPatch(origin) } : t;
  }) : tracks;
}
