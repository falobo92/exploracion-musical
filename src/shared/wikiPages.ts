/**
 * Páginas de Wikipedia con su texto, para comprobar en ellas lo que se pide. Solo se leen artículos y
 * categorías por la API pública; nunca direcciones arbitrarias.
 */
export type WikiLang = 'es' | 'en' | 'pt' | 'fr' | 'it' | 'de';

export interface WikiPageQuery {
  lang: WikiLang;
  /** Búsqueda con la sintaxis de Wikipedia. */
  search?: string;
  /** Artículos por su título exacto (sigue las redirecciones). */
  titles?: string[];
  /** 0: artículos. 14: categorías. */
  namespace?: 0 | 14;
  limit?: number;
  offset?: number;
  /** Trae el texto del artículo. */
  text?: boolean;
}

export interface WikiDoc {
  title: string;
  lang: WikiLang;
  url: string;
  description?: string;
  /** Texto con el formato de Wikipedia. */
  text?: string;
  /** El mismo artículo o categoría en otros idiomas. */
  links?: Partial<Record<WikiLang, string>>;
}

type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const LANGS = new Set<string>(['es', 'en', 'pt', 'fr', 'it', 'de']);
const TIMEOUT_MS = 12_000;
/** Un artículo enorme no aporta más: la lista de canciones está antes. */
const MAX_TEXT = 160_000;

export const wikiUrl = (lang: string, title: string, section = ''): string =>
  `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%3A/g, ':').replace(/%2C/g, ',')}${section ? `#${encodeURIComponent(section.replace(/ /g, '_'))}` : ''}`;

/** Recorta lo que llega por IPC. `null` si no hay nada que pedir. */
export function cleanWikiQuery(raw: unknown): WikiPageQuery | null {
  const q = (raw ?? {}) as Record<string, unknown>;
  if (typeof q.lang !== 'string' || !LANGS.has(q.lang)) return null;
  const search = typeof q.search === 'string' ? q.search.replace(/\s+/g, ' ').trim().slice(0, 290) : '';
  const titles = Array.isArray(q.titles)
    ? q.titles.filter((t): t is string => typeof t === 'string').map((t) => t.replace(/[|#<>[\]{}\n]/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, 40)
    : [];
  if (!search && !titles.length) return null;
  const int = (v: unknown, max: number, fallback: number) => (Number.isInteger(v) ? Math.max(0, Math.min(Number(v), max)) : fallback);
  return {
    lang: q.lang as WikiLang,
    ...(titles.length ? { titles } : { search }),
    namespace: q.namespace === 14 ? 14 : 0,
    limit: Math.max(1, int(q.limit, 50, 20)),
    offset: int(q.offset, 500, 0),
    text: q.text === true,
  };
}

interface RawPage {
  title?: string;
  missing?: boolean;
  index?: number;
  description?: string;
  langlinks?: Array<{ lang: string; title: string }>;
  revisions?: Array<{ slots?: { main?: { content?: string } } }>;
}

export async function wikiPages(fetchFn: FetchLike, raw: unknown, userAgent?: string): Promise<WikiDoc[]> {
  const q = cleanWikiQuery(raw);
  if (!q) return [];
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*', redirects: '1',
    prop: ['description', q.namespace === 14 ? 'langlinks' : '', q.text ? 'revisions' : ''].filter(Boolean).join('|'),
    ...(q.namespace === 14 ? { lllimit: 'max' } : {}),
    ...(q.text ? { rvprop: 'content', rvslots: 'main' } : {}),
    ...(q.titles
      ? { titles: q.titles.join('|') }
      : { generator: 'search', gsrsearch: q.search!, gsrnamespace: String(q.namespace), gsrlimit: String(q.limit), gsroffset: String(q.offset) }),
  });
  const headers: Record<string, string> = userAgent ? { 'User-Agent': userAgent, 'Api-User-Agent': userAgent } : {};
  const ask = () => fetchFn(`https://${q.lang}.wikipedia.org/w/api.php?${params}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  let res = await ask();
  if (res.status === 429 || res.status >= 500) {
    await new Promise((done) => setTimeout(done, 900));
    res = await ask();
  }
  if (!res.ok) throw new Error(`Wikipedia no respondió (${res.status}).`);
  const data = (await res.json()) as { error?: { info?: string }; query?: { pages?: RawPage[] } };
  if (data.error) throw new Error(`Wikipedia rechazó la consulta: ${data.error.info ?? 'sin detalle'}.`);
  return (data.query?.pages ?? [])
    .filter((p) => p.title && !p.missing)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((p) => ({
      title: p.title!,
      lang: q.lang,
      url: wikiUrl(q.lang, p.title!),
      description: p.description,
      text: p.revisions?.[0]?.slots?.main?.content?.slice(0, MAX_TEXT),
      links: p.langlinks && Object.fromEntries(p.langlinks.filter((l) => LANGS.has(l.lang)).map((l) => [l.lang, l.title])),
    }));
}
