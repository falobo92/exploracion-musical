import type { KnowledgeSummary } from './types';

/**
 * Resúmenes de Wikipedia, sin claves: busca el artículo más cercano a un tema
 * («cumbia amazónica», «música de Bolivia») y devuelve su introducción.
 */
type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export async function wikipediaSummary(fetchFn: FetchLike, topic: string, lang = 'es', userAgent?: string): Promise<KnowledgeSummary | null> {
  const q = topic.trim();
  if (!q) return null;
  const headers: Record<string, string> = userAgent ? { 'User-Agent': userAgent, 'Api-User-Agent': userAgent } : {};
  // Sin respuesta en 5 s, la nota sigue sin Wikipedia (nunca deja una petición colgada).
  const raw = fetchFn;
  fetchFn = (url, init) => raw(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(5000) });
  const base = `https://${lang}.wikipedia.org`;
  const search = await fetchFn(
    `${base}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&srnamespace=0&format=json&origin=*`,
    { headers },
  );
  if (!search.ok) return null;
  const found = (await search.json()) as { query?: { search?: Array<{ title: string }> } };
  const title = found.query?.search?.[0]?.title;
  if (!title) return null;
  const url = `${base}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  // La introducción completa (varios párrafos), no solo el resumen de una línea.
  const intro = await articleText(fetchFn, base, title, headers, true).catch(() => '');
  const text = intro.length >= 700 ? intro : await articleText(fetchFn, base, title, headers, false).catch(() => intro);
  if (text) return { title, extract: trimParagraphs(text, 2200), url, lang };
  const res = await fetchFn(`${base}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, { headers });
  if (!res.ok) return null;
  const data = (await res.json()) as { title?: string; extract?: string; type?: string; content_urls?: { desktop?: { page?: string } } };
  if (!data.extract || data.type === 'disambiguation') return null;
  return { title: data.title ?? title, extract: data.extract, url: data.content_urls?.desktop?.page ?? url, lang };
}

async function articleText(fetchFn: FetchLike, base: string, title: string, headers: Record<string, string>, introOnly: boolean): Promise<string> {
  const params = new URLSearchParams({
    action: 'query',
    prop: 'extracts',
    explaintext: '1',
    exsectionformat: 'plain',
    redirects: '1',
    titles: title,
    format: 'json',
    formatversion: '2',
    origin: '*',
  });
  if (introOnly) params.set('exintro', '1');
  const res = await fetchFn(`${base}/w/api.php?${params}`, { headers });
  if (!res.ok) return '';
  const data = (await res.json()) as { query?: { pages?: Array<{ extract?: string; missing?: boolean }> } };
  return data.query?.pages?.[0]?.extract?.trim() ?? '';
}

/**
 * Párrafos completos hasta ~`max` caracteres: sin títulos de sección, sin listas sueltas
 * ni líneas cortas (pies de foto, referencias).
 */
export function trimParagraphs(text: string, max: number): string {
  const paragraphs = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 80 && !/^=+.*=+$/.test(p));
  const out: string[] = [];
  let total = 0;
  for (const p of paragraphs) {
    if (total > 0 && total + p.length > max) break;
    out.push(p);
    total += p.length;
  }
  return out.join('\n\n');
}
