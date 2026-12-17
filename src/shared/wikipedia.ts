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
): Promise<WikiPage[]> {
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
  const res = await fetchFn(`${base}/w/api.php?${params}`, { headers });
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

function pickCountry(pages: WikiPage[], countryName: string): { title: string; extract: string } | null {
  const countryNorm = normalize(countryName);
  const countryTokens = tokens(countryName);
  const valid: Array<{ title: string; extract: string; score: number }> = [];
  for (const raw of pages) {
    const p = validExtract(raw);
    if (!p) continue;
    const titleNorm = normalize(p.title);
    if (!/\bmusica\b/.test(titleNorm)) continue;
    if (!titleNorm.includes(countryNorm) && (!countryTokens.length || overlap(countryName, p.title) < 0.9)) continue;
    const sample = `${p.description} ${p.extract.slice(0, 500)}`;
    if (!MUSIC_DOMAIN_RE.test(sample)) continue;
    const score = (titleNorm === `musica de ${countryNorm}` ? 10 : titleNorm === `musica en ${countryNorm}` ? 8 : 5) + overlap(countryName, p.title);
    valid.push({ title: p.title, extract: p.extract, score });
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

function pickTopic(pages: WikiPage[], topic: string, kind: 'music' | 'instrument', hint?: string): { title: string; extract: string } | null {
  const nq = normalize(topic);
  const sig = tokens(topic).filter((t) => !STOPWORDS.has(t));
  const hintNorm = hint ? normalize(hint) : '';
  const valid: Array<{ title: string; extract: string; score: number }> = [];
  for (const raw of pages) {
    const p = validExtract(raw);
    if (!p) continue;
    const titleNorm = normalize(p.title);
    const sample = `${p.description} ${p.extract.slice(0, 500)}`;
    if (kind === 'instrument') {
      if (!INSTRUMENT_DOMAIN_RE.test(sample) && !MUSIC_DOMAIN_RE.test(sample)) continue;
    } else if (!MUSIC_DOMAIN_RE.test(sample) && !/\bmusica\b/.test(titleNorm)) {
      continue;
    }
    if (sig.length > 0) {
      const titleTokens = new Set(tokens(p.title));
      const titleDescTokens = new Set(tokens(`${p.title} ${p.description}`));
      const inTitle = sig.some((t) => titleTokens.has(t));
      const ratio = sig.filter((t) => titleDescTokens.has(t)).length / sig.length;
      if (!inTitle && ratio < 0.5) continue;
    }
    let score = titleNorm === nq ? 10 : titleNorm.includes(nq) ? 6 : 0;
    score += overlap(topic, p.title) * 4;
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
  fetchFn = (url, init) => raw(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(5000) });
  const base = `https://${lang}.wikipedia.org`;

  if (kind === 'country') {
    const countryName = q.replace(/^m[uú]sica\s+(?:de|del|en)\s+/i, '').trim();
    if (!countryName) return null;
    const direct = await fetchPages(fetchFn, base, { titles: `Música de ${countryName}|Música en ${countryName}` }, headers);
    const hit = pickCountry(direct, countryName);
    if (hit) return toSummary(hit, base, lang);
    const searched = await fetchPages(fetchFn, base, { generator: 'search', gsrsearch: `intitle:música ${countryName}`, gsrlimit: '5' }, headers);
    const found = pickCountry(searched, countryName);
    return found ? toSummary(found, base, lang) : null;
  }

  if (kind === 'artist') {
    const titles = [`${q}`, `${q} (banda)`, `${q} (grupo musical)`, `${q} (cantante)`, `${q} (músico)`].join('|');
    const direct = await fetchPages(fetchFn, base, { titles }, headers);
    const hit = pickArtist(direct, q, hint);
    if (hit) return toSummary(hit, base, lang);
    const searched = await fetchPages(fetchFn, base, { generator: 'search', gsrsearch: `intitle:"${q}"`, gsrlimit: '6' }, headers);
    const found = pickArtist(searched, q, hint);
    return found ? toSummary(found, base, lang) : null;
  }

  const searched = await fetchPages(fetchFn, base, { generator: 'search', gsrsearch: q, gsrlimit: '6' }, headers);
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
    .map((p) => p.trim())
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
