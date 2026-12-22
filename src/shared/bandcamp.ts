import { COUNTRY_GEONAME } from './geonames';
import { normalize } from './text';

/**
 * Discos publicados por los propios artistas en Bandcamp: de donde son, qué estilo dicen hacer y cuándo
 * salió cada uno. Es lo que falta en Wikidata y MusicBrainz, que tardan años en fichar a una banda nueva
 * o no la fichan nunca. Se usa solo la consulta de descubrimiento, que su robots.txt permite.
 */
type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** `new`: lo recién salido. `top`: lo más vendido. `rand`: cualquier cosa, el fondo del cajón. */
export type IndieOrder = 'new' | 'top' | 'rand';

export interface IndieQuery {
  countryCode?: string;
  /** Un solo estilo por consulta: Bandcamp exige todas las etiquetas a la vez. */
  tag?: string;
  order: IndieOrder;
}

export interface IndieRelease {
  artist: string;
  title: string;
  /** La canción que el artista eligió para presentar el disco. */
  track?: string;
  /** AAAA-MM-DD. En una reedición es la fecha de la reedición. */
  date?: string;
  /** «Valdivia, Chile»: lo escribe quien publica. */
  place?: string;
  /** Si lo publica un sello, su nombre: el lugar es entonces el del sello. */
  label?: string;
  url: string;
  image?: string;
}

const API = 'https://bandcamp.com/api/discover/1/discover_web';
const SIZE = 60;
const TIMEOUT_MS = 6000;
const KEEP_MS = 3 * 60 * 60_000;
const PAUSE_MS = 5 * 60_000;
const MAX_ACTIVE = 2;
const COMPILATION = /^(?:v\.?\s?a\.?|vv\.?\s?aa\.?|various(?: artists?)?|varios(?: artistas)?|compilad[oa]|compilation)$/i;

export const indieTag = (name: string): string => name.toLowerCase().replace(/&/g, ' ').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

export function cleanIndieQuery(raw: unknown): IndieQuery | null {
  const q = (raw ?? {}) as Record<string, unknown>;
  const countryCode = typeof q.countryCode === 'string' && COUNTRY_GEONAME.has(q.countryCode.toUpperCase()) ? q.countryCode.toUpperCase() : undefined;
  const tag = typeof q.tag === 'string' ? indieTag(q.tag.slice(0, 60)) || undefined : undefined;
  const order = q.order === 'new' || q.order === 'rand' ? q.order : 'top';
  // Un país que no conocemos no se convierte en «todo el mundo».
  if ((q.countryCode && !countryCode) || (!countryCode && !tag)) return null;
  return { countryCode, tag, order };
}

interface Row {
  title?: string;
  itemUrl?: string;
  albumArtist?: string | null;
  bandName?: string;
  bandLocation?: string | null;
  releaseDate?: string | null;
  primaryImage?: { imageId?: number } | null;
  playerData?: { title?: string } | null;
}

export function parseIndie(data: unknown): IndieRelease[] {
  const rows = (data as { results?: Row[] } | null)?.results;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row): IndieRelease[] => {
    const page = row.bandName?.trim();
    const artist = (row.albumArtist?.trim() || page || '').slice(0, 120);
    const title = row.title?.trim().slice(0, 160);
    const url = row.itemUrl?.split('?')[0] ?? '';
    if (!artist || !title || COMPILATION.test(artist) || !/^https:\/\/[^/]+\//.test(url)) return [];
    const own = !page || normalize(page) === normalize(artist);
    const image = row.primaryImage?.imageId;
    return [{
      artist,
      title,
      track: row.playerData?.title?.trim().slice(0, 160) || undefined,
      date: row.releaseDate?.match(/^\d{4}-\d{2}-\d{2}/)?.[0],
      place: row.bandLocation?.trim() || undefined,
      ...(own ? {} : { label: page }),
      url,
      image: image ? `https://f4.bcbits.com/img/a${image}_9.jpg` : undefined,
    }];
  });
}

export class BandcampClient {
  readonly #cache = new Map<string, { at: number; list: Promise<IndieRelease[]> }>();
  readonly #waiting: Array<() => void> = [];
  #active = 0;
  #pausedUntil = 0;

  constructor(private readonly fetcher: FetchLike, private readonly userAgent?: string) {}

  releases(raw: unknown): Promise<IndieRelease[]> {
    const query = cleanIndieQuery(raw);
    if (!query) return Promise.resolve([]);
    const key = JSON.stringify(query);
    const hit = this.#cache.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS) return hit.list;
    const list = this.#ask(query);
    this.#cache.set(key, { at: Date.now(), list });
    if (this.#cache.size > 200) this.#cache.delete(this.#cache.keys().next().value!);
    list.catch(() => { if (this.#cache.get(key)?.list === list) this.#cache.delete(key); });
    return list;
  }

  async #ask(query: IndieQuery): Promise<IndieRelease[]> {
    if (this.#active >= MAX_ACTIVE) await new Promise<void>((resolve) => this.#waiting.push(resolve));
    else this.#active++;
    try {
      if (Date.now() < this.#pausedUntil) throw new Error('Bandcamp pidió esperar unos minutos.');
      const response = await this.fetcher(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(this.userAgent ? { 'User-Agent': this.userAgent } : {}) },
        body: JSON.stringify({
          category_id: 0,
          tag_norm_names: query.tag ? [query.tag] : [],
          geoname_id: query.countryCode ? COUNTRY_GEONAME.get(query.countryCode) : 0,
          slice: query.order,
          time_facet_id: null,
          cursor: '*',
          size: SIZE,
          include_result_types: ['a', 's'],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 429 || response.status === 403 || response.status === 503) this.#pausedUntil = Date.now() + PAUSE_MS;
      if (!response.ok) throw new Error(`Bandcamp respondió ${response.status}.`);
      return parseIndie(await response.json());
    } finally {
      // El turno pasa directo al siguiente.
      const next = this.#waiting.shift();
      if (next) next();
      else this.#active--;
    }
  }
}
