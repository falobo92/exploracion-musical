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
  const base = `https://${lang}.wikipedia.org`;
  const search = await fetchFn(
    `${base}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&srnamespace=0&format=json&origin=*`,
    { headers },
  );
  if (!search.ok) return null;
  const found = (await search.json()) as { query?: { search?: Array<{ title: string }> } };
  const title = found.query?.search?.[0]?.title;
  if (!title) return null;
  const res = await fetchFn(`${base}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, { headers });
  if (!res.ok) return null;
  const data = (await res.json()) as { title?: string; extract?: string; type?: string; content_urls?: { desktop?: { page?: string } } };
  if (!data.extract || data.type === 'disambiguation') return null;
  return {
    title: data.title ?? title,
    extract: data.extract,
    url: data.content_urls?.desktop?.page ?? `${base}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
    lang,
  };
}
