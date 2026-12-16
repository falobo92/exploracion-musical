import type { AiStatus, AiSuggestion } from './types';

/**
 * IA opcional y local: si tienes Ollama abierto (https://ollama.com), la app lo detecta sola.
 * No hay claves ni variables de entorno; si no está, la app funciona igual sin IA.
 */
type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const BASE = 'http://127.0.0.1:11434';

export async function ollamaStatus(fetchFn: FetchLike): Promise<AiStatus> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetchFn(`${BASE}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { available: false, models: [], error: `Ollama respondió ${res.status}` };
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    const models = (data.models ?? []).map((m) => m.name);
    return { available: models.length > 0, models, error: models.length ? undefined : 'Ollama no tiene modelos descargados.' };
  } catch {
    return { available: false, models: [] };
  }
}

const SCHEMA = {
  type: 'object',
  properties: {
    tracks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          artist: { type: 'string' },
          title: { type: 'string' },
          country_code: { type: 'string' },
          year: { type: 'string' },
          style: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['artist', 'title'],
      },
    },
  },
  required: ['tracks'],
};

export function buildAiPrompt(intent: string, count: number): string {
  return [
    'Eres un etnomusicólogo y DJ experto en rarezas y música del mundo.',
    `Propón exactamente ${count} canciones REALES y verificables en YouTube que respondan a esta búsqueda:`,
    `"${intent}"`,
    'Reglas: evita lo obvio y masivo; varía artistas (máximo una canción por artista);',
    'artist y title con su nombre original; country_code = código ISO-3166 alfa-2 del país del artista;',
    'year = año de publicación (4 dígitos); style y note en español (note: máximo 12 palabras explicando por qué encaja).',
    'Responde solo con JSON.',
  ].join('\n');
}

export async function ollamaSuggest(
  fetchFn: FetchLike,
  intent: string,
  count: number,
  model: string,
): Promise<AiSuggestion[]> {
  const res = await fetchFn(`${BASE}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      format: SCHEMA,
      options: { temperature: 0.9 },
      messages: [{ role: 'user', content: buildAiPrompt(intent, count) }],
    }),
  });
  if (!res.ok) throw new Error(`Ollama respondió ${res.status}`);
  const data = (await res.json()) as { message?: { content?: string } };
  let parsed: { tracks?: Array<Record<string, unknown>> };
  try {
    parsed = JSON.parse(data.message?.content ?? '{}');
  } catch {
    throw new Error('La IA local devolvió un formato inválido.');
  }
  return (parsed.tracks ?? [])
    .map((t) => ({
      artist: String(t.artist ?? '').trim(),
      title: String(t.title ?? '').trim(),
      countryCode: typeof t.country_code === 'string' ? t.country_code.trim().toUpperCase().slice(0, 2) : undefined,
      year: typeof t.year === 'string' ? t.year.match(/\d{4}/)?.[0] : undefined,
      style: typeof t.style === 'string' ? t.style.trim() : undefined,
      note: typeof t.note === 'string' ? t.note.trim() : undefined,
    }))
    .filter((t) => t.artist && t.title);
}
