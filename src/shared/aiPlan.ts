import type { AiPick, AiPlan, AiPlanRequest, Popularity } from './types';

/**
 * Lo que se le pide a cualquier IA (Claude, ChatGPT, Gemini u Ollama) y cómo se lee su respuesta.
 * Un solo formato para todas: así cambiar de proveedor no cambia nada más en la app.
 */

/** Sube cuando cambian las instrucciones: así no se reutilizan respuestas guardadas con las anteriores. */
export const PLAN_VERSION = 2;

export const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    interpretation: { type: 'string' },
    story: { type: 'string' },
    queries: { type: 'array', items: { type: 'string' } },
    tags: { type: 'array', items: { type: 'string' } },
    countries: { type: 'array', items: { type: 'string' } },
    avoid: { type: 'array', items: { type: 'string' } },
    picks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          artist: { type: 'string' },
          title: { type: 'string' },
          country: { type: 'string' },
          year: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['artist', 'title', 'country', 'year', 'why'],
      },
    },
  },
  required: ['title', 'interpretation', 'story', 'queries', 'tags', 'countries', 'avoid', 'picks'],
} as const;

const POPULARITY_HINT: Record<Popularity, string> = {
  hidden:
    'MUY POCO CONOCIDA: artistas de nicho, regionales o olvidados, con pocas reproducciones (idealmente menos de 50 mil en YouTube). Nada de éxitos ni nombres famosos.',
  cult: 'DE CULTO: artistas respetados en su nicho pero fuera del radar masivo (entre 50 mil y 1 millón de reproducciones aprox.). Evita los grandes éxitos.',
  any: 'Cualquier nivel de popularidad; mezcla clásicos con descubrimientos.',
  known: 'CONOCIDA: clásicos y referentes del estilo, canciones fáciles de reconocer.',
};

export interface PlanPromptContext {
  /** Nombre en español del país elegido, si lo hay. */
  countryName?: string;
}

export function buildPlanPrompt(req: AiPlanRequest, ctx: PlanPromptContext = {}): string {
  const count = Math.max(5, Math.min(req.count, 30));
  const request = req.text.trim() || 'Sorpréndeme con algo poco conocido.';
  const place = req.placeName ?? ctx.countryName;
  const lines = [
    'Eres curador musical y etnomusicólogo. Ayudas a una persona a descubrir música de todo el mundo.',
    '',
    `Petición: «${request}»`,
    (req.placeName ?? ctx.countryName) ? `Lugar elegido: ${req.placeName ?? ctx.countryName}${req.country ? ` (${req.country})` : ''}.` : '',
    req.scene ? `Escena elegida: ${req.scene}.` : '',
    req.decade ? `Época elegida: años ${req.decade.slice(2)} (${req.decade}–${Number(req.decade) + 9}).` : '',
    `Popularidad: ${POPULARITY_HINT[req.popularity]}`,
    '',
    'Interpreta la petición con cuidado: puede ser un estilo, un instrumento («rock con zampoñas»), una ausencia («rock sin guitarras»: canciones donde de verdad no hay guitarras), una actividad («para hacer aseo»: música con energía y ritmo), un ánimo, un idioma o un lugar.',
    '',
    `Devuelve SOLO un objeto JSON (sin texto antes ni después, sin markdown) con:`,
    '- "title": título corto en español para esta selección (máx. 6 palabras).',
    '- "interpretation": una frase en español con lo que entendiste y cómo lo resolviste.',
    '- "story": 3 a 5 párrafos en español (en total 180–320 palabras), separados por una línea en blanco. Si hay un estilo o un país: de dónde viene y cómo evolucionó, en qué ciudades o regiones se desarrolló, cómo suena (instrumentos, ritmos, idioma), sus épocas y figuras clave, y qué lo distingue de lo de los países vecinos. Cierra con un párrafo sobre cómo elegiste estas canciones. Si es una actividad o una condición («sin guitarras»), explica el criterio con ejemplos concretos. Nombres, años y lugares solo si estás seguro; tono cercano y preciso, sin adjetivos vacíos.',
    '- "queries": 3 a 5 búsquedas cortas para YouTube Music que encuentren más música así (en el idioma más útil).',
    '- "tags": 1 a 4 géneros en inglés al estilo de MusicBrainz (p. ej. "andean", "post-punk").',
    '- "countries": códigos ISO-3166 alfa-2 de los países principales (puede ir vacío).',
    '- "avoid": palabras en minúsculas que NO deberían aparecer en los títulos (p. ej. ["guitar","guitarra"] para «sin guitarras»; vacío si no aplica).',
    `- "picks": exactamente ${count} canciones REALES que existan en YouTube, de artistas distintos, cada una con "artist", "title" (nombres originales, tal como aparecen en YouTube), "country" (ISO alfa-2 del país de origen del artista), "year" (año de la canción, 4 dígitos, o "") y "why": 1 o 2 frases en español (20–35 palabras) que describan la canción: de qué ciudad o región es el artista, el estilo, cómo suena y qué la hace especial o por qué encaja con la petición.`,
    '',
    place
      ? `MUY IMPORTANTE: todos los artistas deben ser de ${place} (nacidos o formados allí), y "country" debe ser ${req.country ?? 'ese país'}. No incluyas artistas extranjeros aunque sean famosos o muy escuchados allí, ni bandas de países vecinos.`
      : '',
    'Si no estás seguro de que una canción exista o de dónde es su artista, elige otra de la que sí lo estés. No inventes.',
    req.avoidArtists?.length
      ? `La persona ya conoce a estos artistas: NO los incluyas, busca otros que nunca haya escuchado: ${req.avoidArtists.slice(0, 60).join(', ')}.`
      : '',
    req.variant ? `Esta es la selección alternativa n.º ${req.variant}: propone canciones y artistas distintos de los más obvios para esta petición.` : '',
  ];
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Saca el primer objeto JSON de un texto (tolera ```json … ``` y texto alrededor). */
export function extractJson(raw: string): unknown {
  const text = raw.trim();
  try {
    return JSON.parse(text);
  } catch {
    // sigue
  }
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      // sigue
    }
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return JSON.parse(text.slice(start, end + 1));
  }
  throw new Error('La IA no devolvió JSON.');
}

const str = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v: unknown, max = 8): string[] =>
  Array.isArray(v) ? v.map((x) => str(x, 120)).filter(Boolean).slice(0, max) : [];
const iso = (v: unknown): string | undefined => {
  const s = str(v, 8).toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? s : undefined;
};

/** Valida y normaliza la respuesta de cualquier IA. Lanza si no sirve. */
export function parsePlan(raw: string | unknown): AiPlan {
  const data = (typeof raw === 'string' ? extractJson(raw) : raw) as Record<string, unknown> | null;
  if (!data || typeof data !== 'object') throw new Error('La IA devolvió un formato inválido.');
  const picks: AiPick[] = (Array.isArray(data.picks) ? data.picks : [])
    .map((p) => {
      const o = (p ?? {}) as Record<string, unknown>;
      return {
        artist: str(o.artist, 120),
        title: str(o.title, 160),
        countryCode: iso(o.country ?? o.country_code ?? o.countryCode),
        year: str(o.year, 12).match(/\d{4}/)?.[0],
        why: str(o.why ?? o.note, 400) || undefined,
      };
    })
    .filter((p) => p.artist && p.title)
    .slice(0, 40);
  const plan: AiPlan = {
    title: str(data.title, 80) || 'Selección',
    interpretation: str(data.interpretation, 400),
    story: str(data.story, 2400),
    queries: strList(data.queries, 6),
    tags: strList(data.tags, 6).map((t) => t.toLowerCase()),
    countries: (Array.isArray(data.countries) ? data.countries : []).map(iso).filter((c): c is string => Boolean(c)).slice(0, 6),
    avoid: strList(data.avoid, 10).map((t) => t.toLowerCase()),
    picks,
  };
  if (!plan.picks.length && !plan.queries.length) throw new Error('La IA no propuso canciones ni búsquedas.');
  return plan;
}
