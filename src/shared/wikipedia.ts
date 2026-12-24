import { normalize, overlap, tokens } from './text';
import type { KnowledgeSummary } from './types';

/**
 * Resúmenes de Wikipedia, sin claves y con validación estricta:
 * solo devuelve artículos cuyo título y contenido correspondan al tema musical buscado.
 */
export type WikiKind = 'artist' | 'country' | 'music' | 'instrument';

export interface WikiOptions {
  lang?: string;
  kind?: WikiKind;
  /** Pista opcional (p. ej. nombre del país) para desempatar homónimos. */
  hint?: string;
  signal?: AbortSignal;
}

type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface WikiPage {
  title?: string;
  missing?: boolean;
  description?: string;
  extract?: string;
  pageprops?: { disambiguation?: string };
}

const SKIP_TITLE_RE = /^(anexo|categor[ií]a|wikipedia|archivo|plantilla|discograf[ií]a de|category|list of|discography of)\b/i;
const DISAMBIG_TEXT_RE = /\b(puede referirse a|hace referencia a|may refer to|can refer to)\b/i;

const MUSIC_DOMAIN_RE =
  /\b(m[uú]sic[ao]?s?|banda|grupo(?: musical)?|cantante|cantautor(?:a)?|compositor(?:a)?|int[eé]rprete|raper[ao]|vocalista|guitarrista|baterista|bajista|pianista|saxofonista|acordeonista|trompetista|violinista|dj|disc[ -]?jockey|productor(?:a)? musical|d[uú]o|tr[ií]o|cuarteto|quinteto|orquesta|ensamble|solista|g[eé]nero(?: musical)?|subg[eé]nero|estilo(?: musical)?|ritmo|baile|danza|folclor(?:e)?|folkl[oó]ric[ao]|canci[oó]n|canciones|discograf[ií]a|[aá]lbum(?:es)?|sencillo|single|ep|sello discogr[aá]fico|rock|pop|punk|jazz|blues|cumbia|salsa|tango|bolero|samba|bossa|hip[ -]?hop|rap|metal|electr[oó]nic[ao]|folk|reggae|ska|soul|funk|indie|trova|rumba|flamenco|fado|band|musician|singer|songwriter|rapper|composer|genre|music)\b/i;

const INSTRUMENT_DOMAIN_RE =
  /\b(instrumento(?: musical)?|aer[oó]fono|cord[oó]fono|membran[oó]fono|idi[oó]fono|electr[oó]fono|flauta|zampo[nñ]a|charango|guitarra|percusi[oó]n|viento|cuerda|teclado|sintetizador|acorde[oó]n|arpa|tambores?|musical instrument)\b/i;

const NON_MUSIC_PAREN_RE =
  /\((?:[^)]*\b(pel[ií]cula|film|novela|libro|[aá]lbum|album|canci[oó]n|song|sencillo|single|ep|ciudad|municipio|localidad|comuna|departamento|provincia|regi[oó]n|r[ií]o|lago|isla|monte|cerro|futbolista|footballer|actor|actriz|pol[ií]tic[oa]|escritor(?:a)?|pintor(?:a)?|serie|videojuego|empresa|marca|estrella|planeta|constelaci[oó]n|mito|mitolog[ií]a|bot[aá]nica|planta|animal|municipio de)\b[^)]*)\)/i;

const MUSIC_PAREN_RE = /\((?:[^)]*\b(banda|grupo|grupo musical|cantante|m[uú]sico|m[uú]sica|d[uú]o|tr[ií]o|rapero|cantautor|band|musician|singer)\b[^)]*)\)/i;

const STOPWORDS = new Set(['musica', 'music', 'de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'para', 'por', 'y', 'the', 'of', 'in']);

async function fetchPages(
  fetchFn: FetchLike,
  base: string,
  extra: Record<string, string>,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<WikiPage[]> {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Consulta cancelada.', 'AbortError');
  const params = new URLSearchParams({
    action: 'query',
    prop: 'extracts|pageprops|description',
    exintro: '1',
    explaintext: '1',
    redirects: '1',
    format: 'json',
    formatversion: '2',
    origin: '*',
    ...extra,
  });
  let res = await fetchFn(`${base}/w/api.php?${params}`, { headers, signal });
  if (res.status === 429 || res.status >= 500) {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal?.reason ?? new DOMException('Consulta cancelada.', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, 700);
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    res = await fetchFn(`${base}/w/api.php?${params}`, { headers, signal });
  }
  if (!res.ok) return [];
  const data = (await res.json()) as { query?: { pages?: WikiPage[] } };
  return data.query?.pages ?? [];
}

function validExtract(page: WikiPage): { title: string; extract: string; description: string } | null {
  if (page.missing || !page.title || !page.extract) return null;
  if (page.pageprops?.disambiguation !== undefined) return null;
  if (SKIP_TITLE_RE.test(page.title)) return null;
  if (DISAMBIG_TEXT_RE.test(page.extract.slice(0, 300))) return null;
  const extract = trimParagraphs(page.extract, 1600);
  if (!extract) return null;
  return { title: page.title, extract, description: page.description ?? '' };
}

function toSummary(page: { title: string; extract: string }, base: string, lang: string): KnowledgeSummary {
  return {
    title: page.title,
    extract: page.extract,
    url: `${base}/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
    lang,
  };
}

function pickBest<T extends { score: number }>(items: T[]): T | null {
  if (!items.length) return null;
  return items.sort((a, b) => b.score - a.score)[0];
}

/** Los nombres con los que Wikipedia titula, si no son los de la app. */
const ARTICLE_NAMES: Record<string, string> = { 'Congo (Rep. Dem.)': 'República Democrática del Congo', Congo: 'República del Congo' };
const OF = ['de', 'del', 'en', 'de la', 'de los', 'de las'];

/** Solo vale «Música de X» y sus variantes: «Pro-Música Brasil» es una asociación de discográficas. */
function pickCountry(pages: WikiPage[], countryName: string): { title: string; extract: string } | null {
  const country = normalize(countryName);
  const valid: Array<{ title: string; extract: string; score: number }> = [];
  for (const raw of pages) {
    const p = validExtract(raw);
    if (!p) continue;
    const [, kind, name] = normalize(p.title).match(/^musica (?:(tradicional|folclorica|popular) )?(?:de|del|en)(?: la| el| los| las)? (.+)$/) ?? [];
    if (name !== country || !MUSIC_DOMAIN_RE.test(`${p.description} ${p.extract.slice(0, 500)}`)) continue;
    valid.push({ title: p.title, extract: p.extract, score: kind ? 1 : 2 });
  }
  return pickBest(valid);
}

function pickArtist(pages: WikiPage[], artist: string, hint?: string): { title: string; extract: string } | null {
  const nq = normalize(artist);
  const qTokens = tokens(artist);
  const hintNorm = hint ? normalize(hint) : '';
  const valid: Array<{ title: string; extract: string; score: number }> = [];
  for (const raw of pages) {
    const p = validExtract(raw);
    if (!p) continue;
    if (NON_MUSIC_PAREN_RE.test(p.title)) continue;
    const baseTitle = p.title.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const nb = normalize(baseTitle);
    const titleMatch = nb === nq || (qTokens.length >= 2 && overlap(artist, baseTitle) >= 0.9 && overlap(baseTitle, artist) >= 0.8);
    if (!titleMatch) continue;
    const sample = `${p.description} ${p.extract.slice(0, 500)}`;
    if (!MUSIC_PAREN_RE.test(p.title) && !MUSIC_DOMAIN_RE.test(sample)) continue;
    let score = nb === nq ? 4 : 2;
    if (MUSIC_PAREN_RE.test(p.title)) score += 4;
    if (hintNorm && normalize(`${p.description} ${p.extract.slice(0, 700)}`).includes(hintNorm)) score += 10;
    valid.push({ title: p.title, extract: p.extract, score });
  }
  return pickBest(valid);
}

/** «chileno» y «Chile», «escocés» y «Escocia»: la misma raíz. */
function kin(a: string, b: string): boolean {
  if (a === b) return true;
  let shared = 0;
  while (shared < a.length && a[shared] === b[shared]) shared++;
  return shared >= Math.max(4, Math.min(a.length, b.length) - 2);
}

/**
 * Artículo sobre un género, una escena o un instrumento. Su título debe nombrar todo lo buscado:
 * «Cumbia mexicana» no responde a «cumbia villera» ni «Hardcore punk» a «punk escocés». Si se llegó
 * por el título exacto (o por una redirección de Wikipedia, «Rap japonés» → «Hip hop japonés»), basta
 * con que sea de música.
 */
function pickTopic(pages: WikiPage[], topic: string, kind: 'music' | 'instrument', hint?: string, direct = false): { title: string; extract: string } | null {
  const nq = normalize(topic);
  const sig = tokens(topic).filter((t) => !STOPWORDS.has(t));
  const hintNorm = hint ? normalize(hint) : '';
  const valid: Array<{ title: string; extract: string; score: number }> = [];
  for (const raw of pages) {
    const p = validExtract(raw);
    if (!p || NON_MUSIC_PAREN_RE.test(p.title)) continue;
    const titleNorm = normalize(p.title);
    const sample = `${p.description} ${p.extract.slice(0, 500)}`;
    if (kind === 'instrument') {
      if (!INSTRUMENT_DOMAIN_RE.test(sample) && !MUSIC_DOMAIN_RE.test(sample)) continue;
    } else if (!MUSIC_DOMAIN_RE.test(sample) && !/\bmusica\b/.test(titleNorm)) {
      continue;
    }
    const titleTokens = tokens(p.title).filter((t) => !STOPWORDS.has(t));
    if (!direct && !sig.every((t) => titleTokens.some((w) => kin(t, w)))) continue;
    // Lo que el título añade por su cuenta lo aleja de lo buscado.
    const extra = titleTokens.filter((w) => !sig.some((t) => kin(t, w))).length;
    if (!direct && extra > 1) continue;
    let score = (titleNorm === nq ? 10 : 4) - extra * 2;
    if (hintNorm && normalize(`${p.title} ${sample}`).includes(hintNorm)) score += 3;
    valid.push({ title: p.title, extract: p.extract, score });
  }
  return pickBest(valid);
}

export async function wikipediaSummary(
  fetchFn: FetchLike,
  topic: string,
  langOrOptions: string | WikiOptions = 'es',
  userAgent?: string,
): Promise<KnowledgeSummary | null> {
  const q = topic.trim();
  if (!q) return null;
  const opts = typeof langOrOptions === 'string' ? { lang: langOrOptions } : (langOrOptions ?? {});
  const lang = /^[a-z]{2,3}$/.test(opts.lang ?? '') ? opts.lang! : 'es';
  const kind: WikiKind = opts.kind ?? 'music';
  const hint = opts.hint?.trim() || undefined;
  const headers: Record<string, string> = userAgent ? { 'User-Agent': userAgent, 'Api-User-Agent': userAgent } : {};
  // Sin respuesta en 5 s, la nota sigue sin Wikipedia (nunca deja una petición colgada).
  const raw = fetchFn;
  const external = opts.signal;
  fetchFn = (url, init) => {
    const timeout = AbortSignal.timeout(5000);
    const sig = init?.signal ?? external;
    const signal = sig ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([sig, timeout]) : sig) : timeout;
    return raw(url, { ...init, signal });
  };
  const base = `https://${lang}.wikipedia.org`;

  if (kind === 'country') {
    const asked = q.replace(/^m[uú]sica\s+(?:de|del|en)\s+/i, '').trim();
    if (!asked) return null;
    const countryName = ARTICLE_NAMES[asked] ?? asked;
    const direct = await fetchPages(fetchFn, base, { titles: OF.map((of) => `Música ${of} ${countryName}`).join('|') }, headers, external);
    const hit = pickCountry(direct, countryName);
    if (hit) return toSummary(hit, base, lang);
    const searched = await fetchPages(fetchFn, base, { generator: 'search', gsrsearch: `intitle:música ${countryName}`, gsrlimit: '5' }, headers, external);
    const found = pickCountry(searched, countryName);
    return found ? toSummary(found, base, lang) : null;
  }

  if (kind === 'artist') {
    const titles = [`${q}`, `${q} (banda)`, `${q} (grupo musical)`, `${q} (cantante)`, `${q} (músico)`].join('|');
    const direct = await fetchPages(fetchFn, base, { titles }, headers, external);
    const hit = pickArtist(direct, q, hint);
    if (hit) return toSummary(hit, base, lang);
    const searched = await fetchPages(fetchFn, base, { generator: 'search', gsrsearch: `intitle:"${q}"`, gsrlimit: '6' }, headers, external);
    const found = pickArtist(searched, q, hint);
    return found ? toSummary(found, base, lang) : null;
  }

  // Primero el título tal cual (Wikipedia resuelve sinónimos y redirecciones); si no, su buscador.
  const upper = q[0].toUpperCase() + q.slice(1);
  const direct = pickTopic(await fetchPages(fetchFn, base, { titles: upper }, headers, external), q, kind, hint, true);
  if (direct) return toSummary(direct, base, lang);
  const searched = await fetchPages(fetchFn, base, { generator: 'search', gsrsearch: q, gsrlimit: '6' }, headers, external);
  const found = pickTopic(searched, q, kind, hint);
  return found ? toSummary(found, base, lang) : null;
}

/**
 * Párrafos completos hasta ~`max` caracteres: sin títulos de sección, sin listas sueltas
 * ni líneas cortas (pies de foto, referencias).
 */
export function trimParagraphs(text: string, max: number): string {
  const paragraphs = text
    .split(/\n+/)
    // Wikipedia pega a veces dos frases al quitar una referencia: «brasileño.Sus».
    .map((p) => p.trim().replace(/(\p{Ll}[)»]?)\.(\p{Lu}\p{Ll})/gu, '$1. $2'))
    .filter((p) => p.length >= 40 && !/^=+.*=+$/.test(p));
  const out: string[] = [];
  let total = 0;
  for (const p of paragraphs) {
    if (total > 0 && total + p.length > max) break;
    out.push(p);
    total += p.length;
  }
  return out.join('\n\n');
}
