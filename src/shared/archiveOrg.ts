/**
 * Cliente abierto para Internet Archive y The Great 78 Project (sin claves de API).
 * Permite descubrir y reproducir discos de 78 RPM, grabaciones de campo y cintas históricas.
 */

type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export const ARCHIVE_COLLECTIONS = [
  'georgeblood',
  '78rpm',
  'audio_music',
  'unlockedrecordings',
  'folkscanomy_music',
] as const;

export type ArchiveCollection = (typeof ARCHIVE_COLLECTIONS)[number];

/** Qué es la imagen de un ítem: la foto de la etiqueta del disco, que gira entera, o una portada. */
export type ArchiveArt = 'label' | 'cover';

/**
 * Solo The Great 78 Project (ids `78_`, colección georgeblood) garantiza que la imagen es la etiqueta. En la colección
 * «78rpm» también suben recopilaciones con portada: ante la duda, portada, que nunca se recorta.
 */
export const archiveArt = (id: string, collections: readonly string[] = []): ArchiveArt => (id.startsWith('78_') || collections.includes('georgeblood') ? 'label' : 'cover');

export interface ArchiveQuery {
  query?: string;
  country?: string;
  /** Quién toca: se busca solo en los créditos, no en cualquier parte de la ficha. */
  creators?: string[];
  yearFrom?: number;
  yearTo?: number;
  collections?: ArchiveCollection[];
  rows?: number;
  page?: number;
  signal?: AbortSignal;
}

export interface ArchiveSummary {
  id: string;
  title: string;
  artist: string;
  /** Todos los que figuran: intérpretes y, a menudo delante, los autores. */
  creators?: string[];
  year?: number;
  label?: string;
  collection: string;
  subject?: string[];
  imageUrl: string;
  detailsUrl: string;
  /** Falta en respuestas de un servidor anterior: se deduce con `archiveArt`. */
  art?: ArchiveArt;
}

export interface ArchiveItem extends ArchiveSummary {
  description?: string;
  streamUrl?: string;
  durationSec?: number;
  format?: string;
  matrixNumber?: string;
}

interface SearchDoc {
  identifier?: string;
  title?: string | string[];
  creator?: string | string[];
  year?: string | number;
  date?: string | string[];
  publisher?: string | string[];
  collection?: string | string[];
  subject?: string | string[];
}

interface MetaFile {
  name?: string;
  format?: string;
  length?: string | number;
}

const SEARCH_URL = 'https://archive.org/advancedsearch.php';
const META_URL = 'https://archive.org/metadata';
const TIMEOUT_MS = 9000;
const KEEP_MS = 60 * 60_000;
const SAFE_ID = /^[\w.-]{2,140}$/;

const first = (v: string | string[] | undefined): string => {
  if (typeof v === 'string') return v.trim();
  if (Array.isArray(v)) return v.find((x) => typeof x === 'string' && x.trim())?.trim() ?? '';
  return '';
};

/** Las bibliotecas firman «Bismillah Khan, 1916-2006»: los años son del catálogo, no del nombre. */
const withoutDates = (name: string): string => name.replace(/,\s*(?:b\.\s*)?\d{4}\s*-?\s*(?:\d{4})?\.?$/, '').trim();

const listOf = (v: string | string[] | undefined): string[] => {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).map((x) => x.trim()).slice(0, 8);
  if (typeof v === 'string' && v.trim()) return [v.trim()];
  return [];
};

const parseYear = (raw: unknown): number | undefined => {
  const m = String(raw ?? '').match(/\b(18\d{2}|19\d{2}|20\d{2})\b/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n >= 1880 && n <= 2030 ? n : undefined;
};

const parseLength = (raw: unknown): number | undefined => {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  if (typeof raw !== 'string') return undefined;
  if (/^\d+(?:\.\d+)?$/.test(raw.trim())) return Math.round(Number(raw.trim()));
  const parts = raw.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return undefined;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
};

/** Escapa caracteres especiales de Lucene para consultas seguras en `advancedsearch.php`. */
const cleanTerm = (raw: string): string => raw.replace(/["\\+\-!(){}[\]^~*?:\/]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

function combineSignal(caller: AbortSignal | undefined, ms: number): { signal: AbortSignal; done: () => void } {
  const local = new AbortController();
  const timer = setTimeout(() => local.abort(), ms);
  const onAbort = () => local.abort();
  caller?.addEventListener('abort', onAbort, { once: true });
  return {
    signal: local.signal,
    done: () => {
      clearTimeout(timer);
      caller?.removeEventListener('abort', onAbort);
    },
  };
}

/** El archivo rechaza algún pedido cuando está cargado y acepta el mismo un momento después: se insiste dos veces. */
const PAUSES_MS = [600, 1800];

export function cleanArchiveQuery(raw: unknown): ArchiveQuery {
  const q = (raw ?? {}) as Record<string, unknown>;
  const validCol = new Set<string>(ARCHIVE_COLLECTIONS);
  const collections = Array.isArray(q.collections)
    ? q.collections.filter((c): c is ArchiveCollection => typeof c === 'string' && validCol.has(c)).slice(0, 5)
    : undefined;
  const year = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 1880 && v <= 2030 ? v : undefined);
  return {
    query: typeof q.query === 'string' ? cleanTerm(q.query) || undefined : undefined,
    country: typeof q.country === 'string' ? cleanTerm(q.country) || undefined : undefined,
    creators: Array.isArray(q.creators) ? q.creators.filter((c): c is string => typeof c === 'string').map(cleanTerm).filter(Boolean).slice(0, 100) : undefined,
    yearFrom: year(q.yearFrom),
    yearTo: year(q.yearTo),
    collections: collections?.length ? collections : undefined,
    rows: typeof q.rows === 'number' && Number.isFinite(q.rows) ? Math.min(40, Math.max(1, Math.round(q.rows))) : 16,
    page: typeof q.page === 'number' && Number.isFinite(q.page) ? Math.min(20, Math.max(1, Math.round(q.page))) : 1,
  };
}

export function buildArchiveLucene(q: ArchiveQuery): string {
  const cols = q.collections?.length ? q.collections : [...ARCHIVE_COLLECTIONS];
  const parts = [`mediatype:audio`, `(${cols.map((c) => `collection:${c}`).join(' OR ')})`];
  if (q.query) parts.push(`(${cleanTerm(q.query)})`);
  if (q.country) parts.push(`(${cleanTerm(q.country)})`);
  if (q.creators?.length) parts.push(`creator:(${q.creators.map((name) => `(${cleanTerm(name).split(' ').join(' AND ')})`).join(' OR ')})`);
  if (q.yearFrom !== undefined || q.yearTo !== undefined) {
    const from = q.yearFrom ?? 1880;
    const to = q.yearTo ?? 2030;
    parts.push(`year:[${Math.min(from, to)} TO ${Math.max(from, to)}]`);
  }
  return parts.join(' AND ');
}

export function parseArchiveSearch(data: unknown): ArchiveSummary[] {
  const docs = (data as { response?: { docs?: SearchDoc[] } } | null)?.response?.docs;
  if (!Array.isArray(docs)) return [];
  const out: ArchiveSummary[] = [];
  for (const doc of docs) {
    const id = typeof doc.identifier === 'string' ? doc.identifier.trim() : '';
    if (!SAFE_ID.test(id)) continue;
    const title = first(doc.title) || id;
    const artist = withoutDates(first(doc.creator)) || 'Artista desconocido';
    const year = parseYear(doc.year) ?? parseYear(first(doc.date));
    const collection = first(doc.collection) || 'audio_music';
    const label = first(doc.publisher) || undefined;
    out.push({
      id,
      title: title.slice(0, 200),
      artist: artist.slice(0, 160),
      creators: listOf(doc.creator),
      year,
      label: label ? label.slice(0, 140) : undefined,
      collection,
      subject: listOf(doc.subject),
      imageUrl: `https://archive.org/services/img/${encodeURIComponent(id)}`,
      detailsUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
      art: archiveArt(id, listOf(doc.collection)),
    });
  }
  return out;
}

export function parseArchiveItem(id: string, data: unknown): ArchiveItem | null {
  if (!SAFE_ID.test(id) || !data || typeof data !== 'object') return null;
  const obj = data as { metadata?: Record<string, unknown>; files?: MetaFile[]; server?: string; dir?: string };
  const meta = obj.metadata ?? {};
  const title = first(meta.title as string | string[] | undefined) || id;
  const artist = withoutDates(first(meta.creator as string | string[] | undefined)) || 'Artista desconocido';
  const year = parseYear(meta.year) ?? parseYear(first(meta.date as string | string[] | undefined));
  const label = first(meta.publisher as string | string[] | undefined) || undefined;
  const collection = first(meta.collection as string | string[] | undefined) || 'audio_music';
  const description = first(meta.description as string | string[] | undefined).replace(/<[^>]+>/g, '').slice(0, 500) || undefined;
  const matrixNumber = first((meta.matrix_number ?? meta.matrix ?? meta.catalog_number) as string | string[] | undefined) || undefined;
  const files = Array.isArray(obj.files) ? obj.files : [];
  // Preferir VBR MP3 / MP3 directos; los derivados 78rpm evitan descargar FLAC gigantes.
  const mp3 = files.find((f) => typeof f.name === 'string' && /\.(mp3)$/i.test(f.name) && (f.format === 'VBR MP3' || f.format === 'MP3'))
    ?? files.find((f) => typeof f.name === 'string' && /\.mp3$/i.test(f.name));
  const streamUrl = mp3?.name
    ? `https://archive.org/download/${encodeURIComponent(id)}/${mp3.name.split('/').map(encodeURIComponent).join('/')}`
    : undefined;
  return {
    id,
    title: title.slice(0, 200),
    artist: artist.slice(0, 160),
    year,
    label: label ? label.slice(0, 140) : undefined,
    collection,
    subject: listOf(meta.subject as string | string[] | undefined),
    description,
    matrixNumber: matrixNumber ? matrixNumber.slice(0, 80) : undefined,
    imageUrl: `https://archive.org/services/img/${encodeURIComponent(id)}`,
    detailsUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
    art: archiveArt(id, listOf(meta.collection as string | string[] | undefined)),
    streamUrl,
    durationSec: parseLength(mp3?.length),
    format: mp3?.format ?? first(meta.format as string | string[] | undefined) ?? undefined,
  };
}

export class ArchiveOrgClient {
  readonly #cache = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(private readonly fetcher: FetchLike, private readonly userAgent?: string) {}

  #remember<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const hit = this.#cache.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS) return hit.value as Promise<T>;
    const value = loader();
    this.#cache.set(key, { at: Date.now(), value });
    if (this.#cache.size > 150) this.#cache.delete(this.#cache.keys().next().value!);
    value.catch(() => {
      if (this.#cache.get(key)?.value === value) this.#cache.delete(key);
    });
    return value;
  }

  async #ask(url: string, signal: AbortSignal) {
    for (const pause of [...PAUSES_MS, 0]) {
      const res = await this.fetcher(url, { signal, headers: this.userAgent ? { 'User-Agent': this.userAgent } : undefined }).catch((error: unknown) => {
        if (signal.aborted || !pause) throw error;
        return null;
      });
      if (res && (!pause || (res.status < 500 && res.status !== 429))) return res;
      await new Promise((done) => setTimeout(done, pause));
      if (signal.aborted) throw new Error('Internet Archive tardó demasiado.');
    }
    throw new Error('Internet Archive no respondió.');
  }

  search(raw: ArchiveQuery, signal?: AbortSignal): Promise<ArchiveSummary[]> {
    const q = cleanArchiveQuery(raw);
    const key = `s:${JSON.stringify(q)}`;
    return this.#remember(key, async () => {
      const params = new URLSearchParams({
        q: buildArchiveLucene(q),
        rows: String(q.rows ?? 16),
        page: String(q.page ?? 1),
        output: 'json',
      });
      for (const field of ['identifier', 'title', 'creator', 'year', 'date', 'publisher', 'collection', 'subject']) {
        params.append('fl[]', field);
      }
      params.append('sort[]', 'downloads desc');
      const req = combineSignal(signal ?? raw.signal, TIMEOUT_MS);
      try {
        const res = await this.#ask(`${SEARCH_URL}?${params}`, req.signal);
        if (!res.ok) throw new Error(`Internet Archive respondió ${res.status}.`);
        return parseArchiveSearch(await res.json());
      } finally {
        req.done();
      }
    });
  }

  item(rawId: string, signal?: AbortSignal): Promise<ArchiveItem | null> {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!SAFE_ID.test(id)) return Promise.resolve(null);
    return this.#remember(`i:${id}`, async () => {
      const req = combineSignal(signal, TIMEOUT_MS);
      try {
        const res = await this.#ask(`${META_URL}/${encodeURIComponent(id)}`, req.signal);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Internet Archive respondió ${res.status}.`);
        return parseArchiveItem(id, await res.json());
      } finally {
        req.done();
      }
    });
  }
}
