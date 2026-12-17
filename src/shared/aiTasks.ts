import { emergingYears, searchIntent, yearLabel } from './searchIntent';
import type { AiPick, AiPlan, ExploreDescription, Popularity, TrackInfoData, TrackInfoSimilar } from './types';

/**
 * Lo que se le pide a cualquier IA (Claude, ChatGPT, Gemini, Ollama, Gemini con clave o la IA de
 * Vercel) y cómo se lee lo que responde. Cuatro tareas, cada una con su prompt:
 *
 *  · picks: un único objeto JSON fijo con ubicación, búsquedas, canciones (con ciudad y subgénero)
 *           y descripción en tres bloques. Se lee en streaming conforme llegan los campos y cada pick.
 *  · note:  la nota sobre el estilo o el lugar, en texto.
 *  · info:  ficha estructurada (JSON fijo) de una canción: historia, álbum, artista, origen, curiosidades
 *           y 3 canciones parecidas con motivo.
 *  · ask:   una pregunta libre sobre una canción.
 *
 * El escritorio y el servidor web arman los prompts aquí, a partir de datos validados: la interfaz
 * nunca manda un prompt libre.
 */

/** Sube cuando cambian las instrucciones: así no se reutilizan respuestas guardadas con las anteriores. */
export const AI_PROMPT_VERSION = 6;

export const SYSTEM_PROMPT =
  'Eres el curador e investigador musical de Atlas Sónico. Dominas escenas locales de todo el mundo, sellos independientes, épocas, créditos de estudio, bandas sonoras y caras B. Respondes en español, estrictamente en el JSON o formato exacto pedido, sin markdown ni texto fuera de la respuesta. Nunca inventes títulos, fechas ni lugares, ni uses herramientas.';

export type AiTaskId = 'picks' | 'note' | 'info' | 'ask';

export interface PicksInput {
  text: string;
  country?: string;
  placeName?: string;
  scene?: string;
  decade?: string;
  popularity: Popularity;
  count: number;
  /** Enfoque para variar la selección («caras B», «escenas fuera de la capital»…). */
  angle?: string;
  /** Artistas que no deben aparecer (ya los conoces o ya salieron). */
  avoidArtists?: string[];
  /** Otra selección para la misma petición (1, 2, 3…). */
  variant?: number;
  /** Al azar: la IA elige una escena rara. */
  surprise?: boolean;
}

export interface NoteInput {
  text: string;
  country?: string;
  placeName?: string;
  scene?: string;
  decade?: string;
}

export interface TrackRef {
  artist: string;
  title: string;
  album?: string;
  year?: string;
  /** País del artista (nombre legible). */
  place?: string;
  city?: string;
  style?: string;
}

export type AskInput = TrackRef & { question: string };

export type AiJob =
  | { task: 'picks'; input: PicksInput }
  | { task: 'note'; input: NoteInput }
  | { task: 'info'; input: TrackRef }
  | { task: 'ask'; input: AskInput };

/** Modelo y nivel de razonamiento elegidos para una IA ('' = el de la herramienta). */
export interface AiChoice {
  model?: string;
  effort?: string;
}

/* ───────────────────────── Esquemas JSON fijos ───────────────────────── */

const stringProp = { type: 'string' } as const;
const stringList = { type: 'array', items: stringProp } as const;

export const PICKS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'interpretation', 'location', 'queries', 'tags', 'avoid', 'picks', 'description'],
  properties: {
    title: stringProp,
    interpretation: stringProp,
    location: {
      type: 'object',
      additionalProperties: false,
      required: ['countries', 'regions'],
      properties: {
        countries: stringList,
        regions: stringList,
      },
    },
    queries: stringList,
    tags: stringList,
    avoid: stringList,
    picks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['artist', 'title', 'album', 'year', 'debut', 'country', 'city', 'genre', 'why'],
        properties: {
          artist: stringProp,
          title: stringProp,
          album: stringProp,
          year: stringProp,
          debut: stringProp,
          country: stringProp,
          city: stringProp,
          genre: stringProp,
          why: stringProp,
        },
      },
    },
    description: {
      type: 'object',
      additionalProperties: false,
      required: ['summary', 'sound', 'context'],
      properties: {
        summary: stringProp,
        sound: stringProp,
        context: stringProp,
      },
    },
  },
};

export const INFO_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['song', 'album', 'artist', 'origin', 'facts', 'similar'],
  properties: {
    song: stringProp,
    album: stringProp,
    artist: stringProp,
    origin: {
      type: 'object',
      additionalProperties: false,
      required: ['country', 'city'],
      properties: {
        country: stringProp,
        city: stringProp,
      },
    },
    facts: stringList,
    similar: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['artist', 'title', 'country', 'why'],
        properties: {
          artist: stringProp,
          title: stringProp,
          country: stringProp,
          why: stringProp,
        },
      },
    },
  },
};

/** Esquema JSON de salida estructurada para las tareas que devuelven JSON fijo. */
export function schemaFor(job: AiJob): Record<string, unknown> | undefined {
  if (job.task === 'picks') return PICKS_SCHEMA;
  if (job.task === 'info') return INFO_SCHEMA;
  return undefined;
}

/* ───────────────────────── Variedad ───────────────────────── */

/** Enfoques para que dos selecciones de la misma petición no se parezcan. */
export const ANGLES = [
  'joyas poco difundidas y caras B',
  'debuts y primeros singles',
  'escenas locales fuera de las capitales',
  'voces femeninas y proyectos menos difundidos',
  'sellos independientes y autoediciones',
  'un recorrido por décadas, del origen a hoy',
  'cruces con otros géneros y rarezas',
  'lo más reciente que conozcas bien',
  'proyectos paralelos, colaboraciones y bandas de culto',
  'canciones que en su momento sonaron en radios locales',
] as const;

export function randomAngle(random: () => number = Math.random): string {
  return ANGLES[Math.floor(random() * ANGLES.length)];
}

/* ───────────────────────── Prompts ───────────────────────── */

const POPULARITY_HINT: Record<Popularity, string> = {
  hidden:
    'MUY POCO CONOCIDA: artistas de nicho, regionales, olvidados o recién empezando (idealmente menos de 50 mil reproducciones en YouTube). Nada de éxitos ni nombres famosos.',
  cult: 'DE CULTO: artistas respetados en su nicho pero fuera del radar masivo (entre 50 mil y 1 millón de reproducciones aprox.). Evita los grandes éxitos.',
  any: 'Sin filtro de popularidad. Respeta la petición aunque todos sean poco conocidos.',
  known: 'CONOCIDA: clásicos y referentes, canciones fáciles de reconocer.',
};

function placeLines(input: { country?: string; placeName?: string; scene?: string; decade?: string }): string[] {
  return [
    input.placeName ? `Lugar elegido: ${input.placeName}${input.country ? ` (${input.country})` : ''}.` : '',
    input.scene ? `Escena elegida: ${input.scene}.` : '',
    input.decade ? `Época elegida: años ${input.decade.slice(2)} (${input.decade}–${Number(input.decade) + 9}).` : '',
  ].filter(Boolean);
}

const SURPRISE_TEXT =
  'Sorpréndeme: elige tú una escena musical concreta, poco conocida y con carácter, de cualquier lugar del mundo (p. ej. punk escocés, rap japonés, surf rock turco, cumbia psicodélica peruana, city pop indonesio, highlife ghanés), y arma la selección con ella. En "title" di cuál elegiste.';

/** Cuántas canciones pedir: unas pocas de más, porque algunas no se encuentran en YouTube Music. */
export function picksToAsk(count: number): number {
  return Math.max(6, Math.min(Math.round(count) + 3, 24));
}

export function buildPicksPrompt(input: PicksInput): string {
  const request = input.surprise || !input.text.trim() ? SURPRISE_TEXT : input.text.trim();
  const intent = searchIntent(input.text);
  const period = intent.released ?? (input.decade && !intent.formed ? { from: +input.decade, to: +input.decade + 9 } : undefined);
  const debut = intent.formed ?? (intent.emerging ? emergingYears(period) : undefined);
  const ask = picksToAsk(input.count);
  return [
    `Petición: «${request}»`,
    ...placeLines({ ...input, decade: undefined }),
    input.country ? `Todos los artistas nacieron o se formaron en ${input.placeName ?? input.country} (${input.country}).` : '',
    period ? `Primera publicación de cada canción en ${yearLabel(period)} inclusive. Excluye reediciones, remasterizaciones y años dudosos.` : '',
    intent.bands ? 'Solo bandas, sin solistas.' : '',
    debut ? `Solo proyectos iniciados en ${yearLabel(debut)}. Indica en "debut" el año de formación o inicio musical. Excluye veteranos aunque tengan discos nuevos.` : '',
    `Popularidad: ${POPULARITY_HINT[input.popularity]}`,
    input.angle ? `Enfoque si es compatible: ${input.angle}.` : '',
    input.variant ? `Selección alternativa ${input.variant}. Varía los artistas.` : '',
    input.avoidArtists?.length ? `Excluye artistas: ${input.avoidArtists.slice(0, 80).join(', ')}.` : '',
    '',
    'Reglas de precisión:',
    '- Solo canciones reales con títulos y artistas exactos de catálogo (sin «Official Video», «Remaster», ni inventar temas).',
    '- Una canción por artista salvo que pidan un artista concreto. Si dudas de un dato, deja ese campo como "" (nunca inventes).',
    '- En "location": códigos ISO-3166 alfa-2 en "countries" y ciudades/regiones relevantes en "regions".',
    period || debut
      ? '- En "queries": deja [] porque la búsqueda por fecha se verifica contra catálogo.'
      : '- En "queries": incluye 2 o 3 búsquedas precisas para YouTube Music (en el idioma nativo de la escena cuando mejore los resultados).',
    '- En "tags": 2 a 4 etiquetas de género en inglés estilo MusicBrainz.',
    `- En "picks": hasta ${ask} canciones reales ordenadas por pertinencia, con "album", "year" (AAAA original), ${debut ? '"debut" (AAAA inicio del proyecto), ' : '"debut" ("" si no aplica), '}"country" (ISO-2 real del artista), "city" (ciudad o región real de origen, "" si no consta), "genre" (subgénero concreto) y "why" (10–20 palabras útiles sobre su sonido, sello, época o escena).`,
    '- En "description": tres párrafos claros y sustanciosos en español (sin enumerar los picks, los ejemplos se agregan tras verificar): "summary" (qué define a esta escena/criterio y dónde nació), "sound" (instrumentación, ritmo, producción, idiomas o timbres) y "context" (evolución histórica, escenas/ciudades clave o un dato curioso real).',
    '',
    'Devuelve ÚNICAMENTE este objeto JSON con las claves en este orden exacto, sin texto antes ni después:',
    '{"title":"…","interpretation":"…","location":{"countries":["XX"],"regions":["…"]},"queries":[],"tags":[],"avoid":[],"picks":[{"artist":"…","title":"…","album":"…","year":"AAAA","debut":"","country":"XX","city":"…","genre":"…","why":"…"}],"description":{"summary":"…","sound":"…","context":"…"}}',
  ]
    .filter((l, i, all) => l !== '' || all[i - 1] !== '')
    .join('\n');
}

export function buildNotePrompt(input: NoteInput): string {
  const topic = input.text.trim() || [input.scene, input.placeName].filter(Boolean).join(' de ') || 'música poco conocida del mundo';
  return [
    'Escribe la nota que acompaña una selección musical.',
    `Tema: «${topic}»`,
    ...placeLines(input),
    '',
    '3 o 4 párrafos (150 a 260 palabras en total), separados por una línea en blanco. Texto plano: sin títulos, viñetas ni markdown.',
    '- Si es un estilo, una escena o un lugar: de dónde viene y cómo evolucionó, en qué ciudades o regiones, cómo suena (instrumentos, ritmos, idioma), sus épocas y figuras clave, y qué lo distingue.',
    '- Si es una idea más abierta («canciones de comerciales», «novedades», «para hacer aseo», «sin guitarras»): explica el criterio y da contexto con ejemplos concretos.',
    '- Termina con un dato curioso.',
    'Nombres, años y lugares solo si estás seguro. Tono cercano y preciso, sin adjetivos vacíos.',
  ]
    .filter((l, i, all) => l !== '' || all[i - 1] !== '')
    .join('\n');
}

function describeTrack(t: TrackRef): string {
  const extra = [t.album && `álbum «${t.album}»`, t.year, t.city, t.place, t.style].filter(Boolean).join(', ');
  return `«${t.title}» de ${t.artist}${extra ? ` (${extra})` : ''}`;
}

/** Secciones de la ficha de una canción (respaldo si algún modelo responde en texto). */
export const INFO_SECTIONS = ['La canción', 'El álbum', 'El artista', 'Curiosidades', 'Si te gusta'] as const;

export function buildInfoPrompt(track: TrackRef): string {
  return [
    `Canción: ${describeTrack(track)}.`,
    '',
    'Investiga y devuelve ÚNICAMENTE este objeto JSON en español (sin markdown ni texto fuera del JSON):',
    '{"song":"…","album":"…","artist":"…","origin":{"country":"XX","city":"…"},"facts":["…"],"similar":[{"artist":"…","title":"…","country":"XX","why":"…"}]}',
    '',
    'Instrucciones de cada campo:',
    '- "song": de qué trata, sonido, grabación, producción, instrumentos y contexto (2–4 frases precisas). Si no conoces bien esta pista, dilo en una frase honesta.',
    '- "album": disco al que pertenece, año, sello o lugar dentro de su obra ("" si es sencillo suelto o no consta).',
    '- "artist": quién es, origen, trayectoria breve y escena musical en la que se mueve.',
    '- "origin": "country" en ISO-3166 alfa-2 ("" si no consta) y "city" con su ciudad/región de origen ("" si no consta).',
    '- "facts": 3 a 5 datos concretos y verificables (cine, series, comerciales, videojuegos, samples, versiones, historia de grabación o escena). Si no hay datos seguros, pon pocos pero reales.',
    '- "similar": 3 canciones reales parecidas de otros artistas (título exacto de catálogo, "country" ISO-2 y "why" con una frase breve explicando la conexión musical).',
    'Máximo 360 palabras entre todos los campos. Cero relleno ni especulaciones.',
  ].join('\n');
}

export function buildAskPrompt(input: AskInput): string {
  return [
    `Sobre la canción ${describeTrack(input)}.`,
    `Pregunta: «${input.question.trim()}»`,
    '',
    'Responde en español en 1 a 3 párrafos de texto plano. Solo lo que sepas con certeza; si no lo sabes, dilo sin rodeos.',
  ].join('\n');
}

export function buildPrompt(job: AiJob): string {
  switch (job.task) {
    case 'picks':
      return buildPicksPrompt(job.input);
    case 'note':
      return buildNotePrompt(job.input);
    case 'info':
      return buildInfoPrompt(job.input);
    case 'ask':
      return buildAskPrompt(job.input);
  }
}

/* ───────────────────────── Validación ───────────────────────── */

const POPULARITY = new Set<Popularity>(['hidden', 'cult', 'any', 'known']);
const s = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max) : '');
const opt = (v: unknown, max: number): string | undefined => s(v, max) || undefined;
const iso2 = (v: unknown): string | undefined => {
  const c = s(v, 4).toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? c : undefined;
};

function trackRef(r: Record<string, unknown>): TrackRef | null {
  const artist = s(r.artist, 160);
  const title = s(r.title, 200);
  if (!artist || !title) return null;
  return {
    artist,
    title,
    album: opt(r.album, 160),
    year: opt(r.year, 12),
    place: opt(r.place, 80),
    city: opt(r.city, 80),
    style: opt(r.style, 80),
  };
}

/** Comprueba y recorta lo que llega por IPC o por la red: nada de campos libres ni enormes. */
export function sanitizeJob(raw: unknown): AiJob | null {
  const job = (raw ?? {}) as { task?: unknown; input?: unknown };
  const r = (job.input ?? {}) as Record<string, unknown>;
  switch (job.task) {
    case 'picks': {
      const count = Math.max(5, Math.min(Number(r.count) || 20, 30));
      return {
        task: 'picks',
        input: {
          text: s(r.text, 300),
          country: iso2(r.country),
          placeName: opt(r.placeName, 80),
          scene: opt(r.scene, 120),
          decade: /^\d{4}$/.test(s(r.decade, 4)) ? s(r.decade, 4) : undefined,
          popularity: POPULARITY.has(r.popularity as Popularity) ? (r.popularity as Popularity) : 'any',
          count,
          angle: opt(r.angle, 120),
          variant: Number.isInteger(r.variant) ? Math.min(Math.max(Number(r.variant), 0), 50) : undefined,
          surprise: r.surprise === true || undefined,
          avoidArtists: Array.isArray(r.avoidArtists)
            ? r.avoidArtists.filter((a): a is string => typeof a === 'string').map((a) => s(a, 80)).filter(Boolean).slice(0, 80)
            : undefined,
        },
      };
    }
    case 'note':
      return {
        task: 'note',
        input: {
          text: s(r.text, 300),
          country: iso2(r.country),
          placeName: opt(r.placeName, 80),
          scene: opt(r.scene, 120),
          decade: /^\d{4}$/.test(s(r.decade, 4)) ? s(r.decade, 4) : undefined,
        },
      };
    case 'info': {
      const ref = trackRef(r);
      return ref ? { task: 'info', input: ref } : null;
    }
    case 'ask': {
      const ref = trackRef(r);
      const question = s(r.question, 400);
      return ref && question ? { task: 'ask', input: { ...ref, question } } : null;
    }
    default:
      return null;
  }
}

/** Clave estable de un trabajo (para la caché). */
export function jobKey(job: AiJob): string {
  return JSON.stringify([AI_PROMPT_VERSION, job.task, job.input]);
}

/* ───────────────────────── Lectura en vivo ───────────────────────── */

/**
 * Saca objetos JSON completos de un texto que llega por partes. Sirve para líneas JSON, para
 * objetos con saltos de línea y hasta para un único objeto grande (se lee al cerrarse).
 */
export class JsonObjectStream {
  #buf = '';
  #pos = 0;
  #depth = 0;
  #start = -1;
  #inString = false;
  #escape = false;
  /** Justo después de un «{» de primer nivel: lo siguiente debe ser «"» o «}». */
  #opening = false;

  /** Un objeto roto no arrastra a los siguientes: se descarta y se sigue leyendo. */
  #reset() {
    this.#depth = 0;
    this.#start = -1;
    this.#inString = false;
    this.#escape = false;
    this.#opening = false;
  }

  push(chunk: string): unknown[] {
    this.#buf += chunk;
    const out: unknown[] = [];
    for (; this.#pos < this.#buf.length; this.#pos++) {
      const c = this.#buf[this.#pos];
      if (this.#opening && !/\s/.test(c)) {
        this.#opening = false;
        // «…la selección { en formato JSON:» no abre un objeto.
        if (c !== '"' && c !== '}') {
          this.#reset();
          continue;
        }
      }
      if (this.#inString) {
        // Una cadena JSON no admite saltos de línea: una comilla sin escapar («12" version») rompió el objeto.
        if (c === '\n') {
          this.#reset();
          continue;
        }
        if (this.#escape) this.#escape = false;
        else if (c === '\\') this.#escape = true;
        else if (c === '"') this.#inString = false;
        continue;
      }
      if (c === '"') {
        if (this.#depth > 0) this.#inString = true;
      } else if (c === '{') {
        if (this.#depth === 0) {
          this.#start = this.#pos;
          this.#opening = true;
        }
        this.#depth++;
      } else if (c === '}' && this.#depth > 0) {
        this.#depth--;
        if (this.#depth === 0 && this.#start >= 0) {
          try {
            out.push(JSON.parse(this.#buf.slice(this.#start, this.#pos + 1)));
          } catch {
            // objeto roto: se ignora
          }
          this.#start = -1;
        }
      }
    }
    if (this.#depth === 0) {
      this.#buf = '';
      this.#pos = 0;
    } else if (this.#start > 0) {
      this.#buf = this.#buf.slice(this.#start);
      this.#pos -= this.#start;
      this.#start = 0;
    }
    return out;
  }
}

const str = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v: unknown, max = 8): string[] => (Array.isArray(v) ? v.map((x) => str(x, 120)).filter(Boolean).slice(0, max) : []);
const iso = (v: unknown): string | undefined => {
  const c = str(v, 8).toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? c : undefined;
};

export interface PicksMeta {
  title: string;
  interpretation: string;
  queries: string[];
  tags: string[];
  countries: string[];
  regions?: string[];
  avoid: string[];
}

export function formatDescription(desc?: ExploreDescription): string {
  if (!desc) return '';
  return [cleanNote(desc.summary), cleanNote(desc.sound), cleanNote(desc.context)].filter(Boolean).join('\n\n');
}

function toDescription(raw: unknown): ExploreDescription | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const summary = cleanNote(str(o.summary, 1200));
  const sound = cleanNote(str(o.sound, 1200));
  const context = cleanNote(str(o.context, 1200));
  if (!summary && !sound && !context) return undefined;
  return { summary, sound, context };
}

function toPick(o: Record<string, unknown>): AiPick | null {
  const artist = str(o.artist, 120);
  const title = str(o.title ?? o.song, 160);
  if (!artist || !title) return null;
  return {
    artist,
    title,
    album: str(o.album, 160) || undefined,
    countryCode: iso(o.country ?? o.country_code ?? o.countryCode),
    city: str(o.city ?? o.region, 80) || undefined,
    genre: str(o.genre ?? o.style, 80) || undefined,
    year: str(String(o.year ?? ''), 12).match(/\d{4}/)?.[0],
    debut: str(String(o.debut ?? ''), 4).match(/^(?:19|20)\d\d$/)?.[0],
    why: str(o.why ?? o.note, 400) || undefined,
  };
}

function toMeta(o: Record<string, unknown>): PicksMeta {
  const loc = o.location && typeof o.location === 'object' ? (o.location as Record<string, unknown>) : undefined;
  const rawCountries = Array.isArray(loc?.countries) ? loc.countries : Array.isArray(o.countries) ? o.countries : [];
  const rawRegions = loc?.regions ?? o.regions;
  return {
    title: str(o.title, 80),
    interpretation: str(o.interpretation, 400),
    queries: strList(o.queries, 6),
    tags: strList(o.tags, 6).map((t) => t.toLowerCase()),
    countries: rawCountries.map(iso).filter((c): c is string => Boolean(c)).slice(0, 6),
    regions: strList(rawRegions, 6),
    avoid: strList(o.avoid, 10).map((t) => t.toLowerCase()),
  };
}

/**
 * Lee la respuesta de la tarea «picks» mientras llega:
 * - En el formato nuevo (un único objeto JSON fijo), emite `onMeta` apenas se abre `"picks":[`
 *   y dispara `onPick` por cada canción en cuanto se cierra su objeto `{...}`, antes de que termine el JSON.
 * - También sigue entendiendo el formato antiguo en líneas NDJSON (`{"t":"meta"}`, `{"t":"pick"}`, `{"t":"note"}`)
 *   y respuestas truncadas.
 */
export class PicksReader {
  readonly #seen = new Set<string>();
  meta: PicksMeta | null = null;
  story = '';
  description?: ExploreDescription;
  readonly picks: AiPick[] = [];

  #buf = '';
  #pos = 0;
  #depth = 0;
  #rootStart = -1;
  #inString = false;
  #escape = false;
  #opening = false;
  #strStart = -1;
  #sawPicksKey = false;
  #expectPicksArray = false;
  #inPicksArray = false;
  #itemStart = -1;

  constructor(
    private readonly onMeta?: (meta: PicksMeta) => void,
    private readonly onPick?: (pick: AiPick, index: number) => void,
  ) {}

  #resetRoot() {
    this.#depth = 0;
    this.#rootStart = -1;
    this.#inString = false;
    this.#escape = false;
    this.#opening = false;
    this.#strStart = -1;
    this.#sawPicksKey = false;
    this.#expectPicksArray = false;
    this.#inPicksArray = false;
    this.#itemStart = -1;
  }

  #tryParse(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }

  push(chunk: string): void {
    this.#buf += chunk;
    for (; this.#pos < this.#buf.length; this.#pos++) {
      const c = this.#buf[this.#pos];
      if (this.#opening && !/\s/.test(c)) {
        this.#opening = false;
        if (c !== '"' && c !== '}') {
          this.#resetRoot();
          continue;
        }
      }
      if (this.#inString) {
        if (c === '\n' && !this.#inPicksArray && this.#depth <= 1) {
          this.#resetRoot();
          continue;
        }
        if (this.#escape) {
          this.#escape = false;
          continue;
        }
        if (c === '\\') {
          this.#escape = true;
          continue;
        }
        if (c === '"') {
          this.#inString = false;
          if (this.#depth === 1 && this.#strStart >= 0) {
            const key = this.#buf.slice(this.#strStart + 1, this.#pos);
            this.#sawPicksKey = key === 'picks';
            this.#expectPicksArray = false;
          }
          this.#strStart = -1;
        }
        continue;
      }

      if (this.#depth === 1 && !this.#inPicksArray && !/\s/.test(c)) {
        if (this.#expectPicksArray) {
          this.#expectPicksArray = false;
          if (c === '[' && this.#rootStart >= 0) {
            this.#inPicksArray = true;
            const prefix = this.#buf.slice(this.#rootStart, this.#pos).replace(/(?:,\s*)?"picks"\s*:\s*$/, '') + '}';
            const parsed = this.#tryParse(prefix);
            if (parsed && typeof parsed === 'object') this.#setMeta(parsed as Record<string, unknown>);
            continue;
          }
        } else if (this.#sawPicksKey) {
          this.#sawPicksKey = false;
          if (c === ':') {
            this.#expectPicksArray = true;
            continue;
          }
        }
      }

      if (c === '"') {
        if (this.#depth > 0) {
          this.#inString = true;
          if (this.#depth === 1) this.#strStart = this.#pos;
        }
      } else if (c === '{') {
        if (this.#depth === 0) {
          this.#rootStart = this.#pos;
          this.#opening = true;
          this.#sawPicksKey = false;
          this.#expectPicksArray = false;
          this.#inPicksArray = false;
        } else if (this.#inPicksArray && this.#depth === 1) {
          this.#itemStart = this.#pos;
        }
        this.#depth++;
      } else if (c === '}' && this.#depth > 0) {
        this.#depth--;
        if (this.#inPicksArray && this.#depth === 1 && this.#itemStart >= 0) {
          const item = this.#tryParse(this.#buf.slice(this.#itemStart, this.#pos + 1));
          this.#itemStart = -1;
          if (item && typeof item === 'object') this.#addPick(item as Record<string, unknown>);
        } else if (this.#depth === 0 && this.#rootStart >= 0) {
          const root = this.#tryParse(this.#buf.slice(this.#rootStart, this.#pos + 1));
          this.#resetRoot();
          if (root !== undefined) this.#take(root);
        }
      } else if (c === ']' && this.#inPicksArray && this.#depth === 1) {
        this.#inPicksArray = false;
        this.#itemStart = -1;
      }
    }

    if (this.#depth === 0) {
      this.#buf = '';
      this.#pos = 0;
    } else if (this.#rootStart > 0) {
      this.#buf = this.#buf.slice(this.#rootStart);
      this.#pos -= this.#rootStart;
      if (this.#strStart >= 0) this.#strStart -= this.#rootStart;
      if (this.#itemStart >= 0) this.#itemStart -= this.#rootStart;
      this.#rootStart = 0;
    }
  }

  #take(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    const o = value as Record<string, unknown>;
    const desc = toDescription(o.description);
    if (desc) {
      this.description = desc;
      this.story = formatDescription(desc) || this.story;
    } else if (o.t === 'note' || o.t === 'meta' || Array.isArray(o.picks)) {
      this.story = cleanNote(str(o.story, 2400)) || this.story;
    }
    if (Array.isArray(o.picks)) {
      // Un único objeto con todo: datos + lista + descripción.
      this.#setMeta(o);
      for (const p of o.picks) if (p && typeof p === 'object') this.#addPick(p as Record<string, unknown>);
      return;
    }
    if (o.t === 'meta' || (!o.artist && (o.queries || o.interpretation || o.location))) {
      this.#setMeta(o);
      return;
    }
    if (o.t === 'pick' || o.artist) this.#addPick(o);
  }

  #setMeta(o: Record<string, unknown>): void {
    if (this.meta) return;
    this.meta = toMeta(o);
    this.onMeta?.(this.meta);
  }

  #addPick(o: Record<string, unknown>): void {
    const pick = toPick(o);
    if (!pick) return;
    const key = `${pick.artist.toLowerCase()}::${pick.title.toLowerCase()}`;
    if (this.#seen.has(key) || this.picks.length >= 40) return;
    this.#seen.add(key);
    this.picks.push(pick);
    this.onPick?.(pick, this.picks.length - 1);
  }

  /** Todo lo leído, incluida la nota de contexto si la hay. */
  plan(model?: string): AiPlan {
    const meta = this.meta ?? { title: '', interpretation: '', queries: [], tags: [], countries: [], regions: [], avoid: [] };
    return {
      ...meta,
      title: meta.title || 'Selección',
      story: this.story,
      description: this.description,
      picks: [...this.picks],
      model,
    };
  }
}

/** Lee una respuesta completa de «picks». Lanza si no trae canciones ni búsquedas. */
export function parsePicks(text: string, model?: string): AiPlan {
  const reader = new PicksReader();
  reader.push(text);
  const plan = reader.plan(model);
  if (!plan.picks.length && !plan.queries.length) throw new Error('La IA no propuso canciones ni búsquedas.');
  return plan;
}

/** Limpia la nota: sin markdown residual ni comillas de código. */
export function cleanNote(text: string): string {
  return text
    .replace(/^```[a-z]*\s*|```\s*$/gi, '')
    .replace(/^#+\s.*$/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function unescapeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
}

function parsePartialTrackInfo(raw: string): TrackInfoData | null {
  const pickStr = (field: string, max: number) => {
    const m = raw.match(new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, 's'));
    return m ? unescapeJsonString(m[1]).trim().slice(0, max) : '';
  };
  const song = pickStr('song', 2500);
  const album = pickStr('album', 1500) || undefined;
  const artist = pickStr('artist', 1500);
  const country = iso(pickStr('country', 8));
  const city = pickStr('city', 80) || undefined;
  const facts: string[] = [];
  const factsMatch = raw.match(/"facts"\s*:\s*\[([^\]]*)/s);
  if (factsMatch) {
    for (const m of factsMatch[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
      const f = unescapeJsonString(m[1]).trim().slice(0, 400);
      if (f) facts.push(f);
    }
  }
  const similar: TrackInfoSimilar[] = [];
  const simMatch = raw.match(/"similar"\s*:\s*\[(.*)$/s);
  if (simMatch) {
    const stream = new JsonObjectStream();
    for (const obj of stream.push(simMatch[1])) {
      if (!obj || typeof obj !== 'object') continue;
      const item = obj as Record<string, unknown>;
      const sa = str(item.artist, 120);
      const st = str(item.title, 160);
      if (sa && st) similar.push({ artist: sa, title: st, countryCode: iso(item.country), why: str(item.why, 240) || undefined });
    }
  }
  if (!song && !artist && !facts.length && !similar.length) return null;
  return {
    song,
    album,
    artist,
    origin: country || city ? { countryCode: country, city } : undefined,
    facts: facts.slice(0, 8),
    similar: similar.slice(0, 5),
  };
}

/**
 * Lee la ficha estructurada de una canción (`INFO_SCHEMA`), tanto completa como en streaming parcial.
 * Devuelve `null` si el texto no corresponde a JSON (para respaldar con `parseInfo`).
 */
export function parseTrackInfo(text: string): TrackInfoData | null {
  const clean = text.replace(/^```[a-z]*\s*|```\s*$/gi, '').trim();
  const start = clean.indexOf('{');
  if (start < 0) return null;
  const end = clean.lastIndexOf('}');
  if (end > start) {
    try {
      const parsed = JSON.parse(clean.slice(start, end + 1)) as unknown;
      if (parsed && typeof parsed === 'object') {
        const o = parsed as Record<string, unknown>;
        if ('song' in o || 'facts' in o || 'similar' in o || 'origin' in o) {
          const orig = o.origin && typeof o.origin === 'object' ? (o.origin as Record<string, unknown>) : undefined;
          const countryCode = iso(orig?.country ?? orig?.countryCode);
          const city = str(orig?.city, 80) || undefined;
          const facts = Array.isArray(o.facts) ? o.facts.map((x) => str(x, 400)).filter(Boolean).slice(0, 8) : [];
          const similar: TrackInfoSimilar[] = Array.isArray(o.similar)
            ? o.similar
                .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
                .map((x) => ({
                  artist: str(x.artist, 120),
                  title: str(x.title, 160),
                  countryCode: iso(x.country ?? x.countryCode),
                  why: str(x.why, 240) || undefined,
                }))
                .filter((x) => x.artist && x.title)
                .slice(0, 5)
            : [];
          return {
            song: str(o.song, 2500),
            album: str(o.album, 1500) || undefined,
            artist: str(o.artist, 1500),
            origin: countryCode || city ? { countryCode, city } : undefined,
            facts,
            similar,
          };
        }
      }
    } catch {
      // Puede estar aún en streaming: se extraen los campos completos hasta ahora.
    }
  }
  return parsePartialTrackInfo(clean.slice(start));
}

export interface InfoSection {
  title: string;
  body: string;
}

/** Divide la ficha en secciones («## Título»). Lo que viene antes de la primera, si hay, va como introducción. */
export function parseInfo(text: string): InfoSection[] {
  const sections: InfoSection[] = [];
  let current: InfoSection | null = null;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const heading = line.match(/^\s*#{1,4}\s*(.+?)\s*$/);
    if (heading) {
      current = { title: heading[1].replace(/[*_]/g, '').replace(/\s+[—–-].*$/, '').trim(), body: '' };
      sections.push(current);
      continue;
    }
    if (!current) {
      if (!line.trim()) continue;
      current = { title: '', body: '' };
      sections.push(current);
    }
    current.body += `${line}\n`;
  }
  return sections.map((sec) => ({ title: sec.title, body: sec.body.replace(/\*\*(.+?)\*\*/g, '$1').trim() })).filter((sec) => sec.title || sec.body);
}

/** «- Artista — Canción» → { artist, title } (para «Si te gusta»). */
export function parseSuggestion(line: string): { artist: string; title: string } | null {
  const clean = line.replace(/^\s*[-*•]\s*/, '').replace(/[«»"“”]/g, '').trim();
  const match = clean.match(/^(.+?)\s+[—–-]\s+(.+?)(?:\s*\(.*\))?$/);
  if (!match) return null;
  return { artist: match[1].trim(), title: match[2].trim() };
}
