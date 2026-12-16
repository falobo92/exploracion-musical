import type { AiPick, AiPlan, Popularity } from './types';

/**
 * Lo que se le pide a cualquier IA (Claude, ChatGPT, Gemini, Ollama, Gemini con clave o la IA de
 * Vercel) y cómo se lee lo que responde. Cuatro tareas, cada una con su prompt:
 *
 *  · picks: canciones concretas, en líneas JSON (una por línea) para mostrarlas mientras llegan.
 *  · note:  la nota sobre el estilo o el lugar, en texto. Depende solo del tema: no cambia con la
 *           popularidad ni con «otra selección», así que se guarda aparte y se reutiliza.
 *  · info:  información y curiosidades de una canción, su álbum y su artista.
 *  · ask:   una pregunta libre sobre una canción.
 *
 * El escritorio y el servidor web arman los prompts aquí, a partir de datos validados: la interfaz
 * nunca manda un prompt libre.
 */

/** Sube cuando cambian las instrucciones: así no se reutilizan respuestas guardadas con las anteriores. */
export const AI_PROMPT_VERSION = 4;

export const SYSTEM_PROMPT =
  'Eres el curador musical de Atlas Sónico, una app personal para descubrir música de todo el mundo. Sabes de escenas, épocas, sellos, caras B, música de series, cine, comerciales y videojuegos. Respondes en español, exactamente en el formato pedido, sin texto adicional. No uses herramientas.';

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
  any: 'Cualquier nivel: mezcla referentes con descubrimientos.',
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
  return Math.max(6, Math.min(Math.round(count) + 4, 34));
}

export function buildPicksPrompt(input: PicksInput): string {
  const n = picksToAsk(input.count);
  const request = input.surprise || !input.text.trim() ? SURPRISE_TEXT : input.text.trim();
  const lines = [
    `Petición: «${request}»`,
    ...placeLines(input),
    `Popularidad: ${POPULARITY_HINT[input.popularity]}`,
    input.angle ? `Enfoque para esta selección: ${input.angle}.` : '',
    input.variant ? `Es la selección alternativa n.º ${input.variant}: propone canciones y artistas distintos de los más obvios.` : '',
    input.avoidArtists?.length ? `NO incluyas a estos artistas (ya los conoce o ya salieron): ${input.avoidArtists.slice(0, 80).join(', ')}.` : '',
    '',
    'Cómo leer la petición (puede combinar varias cosas):',
    '- Estilo + lugar o idioma («punk escocés», «rap japonés», «cumbia en finlandés»): artistas de ese lugar o que cantan en ese idioma, del estilo pedido.',
    '- Novedades o lanzamientos recientes: canciones de los años más recientes que conozcas bien (pon el año).',
    '- Descubrimientos, joyas, rarezas: artistas fuera del radar, caras B, sellos pequeños.',
    '- «Conocidas sin saberlo»: melodías que casi todos han oído (series, dibujos animados, comerciales, cortinas de radio o TV, deportes, videojuegos, memes, música de librería, samples famosos) pero cuyo nombre o autor casi nadie sabe. Da la grabación original y en "why" di dónde se escuchó. Ejemplo: «The Elephant Never Forgets» de Jean-Jacques Perrey, la música de El Chavo del 8.',
    '- Una serie, película, juego, comercial o programa concreto: las canciones que sonaron ahí.',
    '- «Parecido a X»: otros artistas con ese sonido (no el mismo artista).',
    '- Instrumento, ausencia («rock sin guitarras»: que de verdad no tenga guitarras), ánimo, actividad o momento del día: elige por cómo suena.',
    '',
    'Reglas:',
    '- Canciones REALES, en su grabación original (sin covers, karaokes, en vivo ni remixes salvo que se pidan), con artista y título tal como aparecen en YouTube.',
    '- NUNCA repitas un artista (salvo que la petición sea sobre un artista concreto). Varía épocas, ciudades y subestilos.',
    '- Si la petición nombra un lugar (país, región, ciudad) o un idioma, TODOS los artistas deben ser de ese lugar o cantar en ese idioma: nada de vecinos ni de artistas que solo se parecen.',
    input.placeName
      ? `- Todos los artistas deben ser de ${input.placeName} (nacidos o formados allí), con "country": "${input.country ?? ''}". Nada de artistas extranjeros aunque sean famosos allí.`
      : '',
    '- Si dudas de que una canción exista o de quién es, elige otra de la que estés seguro. No inventes.',
    '',
    'Formato: responde SOLO con líneas JSON (una por línea), sin markdown ni texto antes o después.',
    'Primera línea:',
    '{"t":"meta","title":"…","interpretation":"…","queries":["…"],"tags":["…"],"countries":["XX"],"avoid":[]}',
    '  title: título corto en español (máx. 6 palabras). interpretation: una frase con lo que entendiste. queries: 3 búsquedas cortas para YouTube Music que encuentren más música así. tags: 1–3 géneros en inglés al estilo de MusicBrainz ("post-punk", "andean"). countries: códigos ISO alfa-2 de los países principales (o vacío). avoid: palabras en minúsculas que no deben aparecer en los títulos (p. ej. ["guitar","guitarra"] para «sin guitarras»; si no aplica, vacío).',
    `Después, exactamente ${n} líneas, una por canción, de la más representativa a la más sorprendente:`,
    '{"t":"pick","artist":"…","title":"…","country":"XX","year":"1979","why":"…"}',
    '  country: ISO alfa-2 del país de origen del artista. year: 4 dígitos o "". why: en español, máx. 20 palabras: de dónde es, cómo suena, por qué encaja o dónde se escuchó.',
  ];
  return lines.filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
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
  const extra = [t.album && `álbum «${t.album}»`, t.year, t.place].filter(Boolean).join(', ');
  return `«${t.title}» de ${t.artist}${extra ? ` (${extra})` : ''}`;
}

/** Secciones de la ficha de una canción (cada una empieza con «## » en la respuesta). */
export const INFO_SECTIONS = ['La canción', 'El álbum', 'El artista', 'Curiosidades', 'Si te gusta'] as const;

export function buildInfoPrompt(track: TrackRef): string {
  return [
    `Canción: ${describeTrack(track)}.`,
    '',
    'Escribe una ficha en español, en texto plano, con estas secciones. Cada sección empieza con una línea «## Nombre»:',
    '## La canción — de qué trata o qué transmite, cuándo y cómo se grabó, quién la compuso o produjo, cómo suena.',
    '## El álbum — el disco al que pertenece y su contexto (omite la sección si no lo sabes).',
    '## El artista — de dónde es, su trayectoria en pocas líneas y en qué escena se mueve.',
    '## Curiosidades — de 3 a 6 viñetas que empiecen con «- »: apariciones en películas, series, comerciales o videojuegos, samples, versiones, récords, anécdotas.',
    '## Si te gusta — 3 canciones parecidas de otros artistas, una por línea, con el formato «- Artista — Canción».',
    '',
    'Solo datos de los que estés seguro. Si no conoces bien esta canción, dilo en una frase y céntrate en el artista y su estilo. Nada de relleno. Máximo 380 palabras.',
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
  return { artist, title, album: opt(r.album, 160), year: opt(r.year, 12), place: opt(r.place, 80) };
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

  push(chunk: string): unknown[] {
    this.#buf += chunk;
    const out: unknown[] = [];
    for (; this.#pos < this.#buf.length; this.#pos++) {
      const c = this.#buf[this.#pos];
      if (this.#inString) {
        if (this.#escape) this.#escape = false;
        else if (c === '\\') this.#escape = true;
        else if (c === '"') this.#inString = false;
        continue;
      }
      if (c === '"') {
        if (this.#depth > 0) this.#inString = true;
      } else if (c === '{') {
        if (this.#depth === 0) this.#start = this.#pos;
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
  avoid: string[];
}

function toPick(o: Record<string, unknown>): AiPick | null {
  const artist = str(o.artist, 120);
  const title = str(o.title ?? o.song, 160);
  if (!artist || !title) return null;
  return {
    artist,
    title,
    countryCode: iso(o.country ?? o.country_code ?? o.countryCode),
    year: str(String(o.year ?? ''), 12).match(/\d{4}/)?.[0],
    why: str(o.why ?? o.note, 400) || undefined,
  };
}

function toMeta(o: Record<string, unknown>): PicksMeta {
  return {
    title: str(o.title, 80),
    interpretation: str(o.interpretation, 400),
    queries: strList(o.queries, 6),
    tags: strList(o.tags, 6).map((t) => t.toLowerCase()),
    countries: (Array.isArray(o.countries) ? o.countries : []).map(iso).filter((c): c is string => Boolean(c)).slice(0, 6),
    avoid: strList(o.avoid, 10).map((t) => t.toLowerCase()),
  };
}

/**
 * Lee la respuesta de la tarea «picks» mientras llega: avisa de la línea de datos y de cada
 * canción en cuanto se completa. También entiende el formato antiguo (un objeto con «picks»).
 */
export class PicksReader {
  readonly #stream = new JsonObjectStream();
  readonly #seen = new Set<string>();
  meta: PicksMeta | null = null;
  readonly picks: AiPick[] = [];

  constructor(
    private readonly onMeta?: (meta: PicksMeta) => void,
    private readonly onPick?: (pick: AiPick, index: number) => void,
  ) {}

  push(chunk: string): void {
    for (const value of this.#stream.push(chunk)) this.#take(value);
  }

  #take(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    const o = value as Record<string, unknown>;
    if (Array.isArray(o.picks)) {
      // Un único objeto con todo: datos + lista.
      this.#setMeta(o);
      for (const p of o.picks) if (p && typeof p === 'object') this.#addPick(p as Record<string, unknown>);
      return;
    }
    if (o.t === 'meta' || (!o.artist && (o.queries || o.interpretation))) {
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

  /** Todo lo leído, como plan (la nota va aparte). */
  plan(model?: string): AiPlan {
    const meta = this.meta ?? { title: '', interpretation: '', queries: [], tags: [], countries: [], avoid: [] };
    return { ...meta, title: meta.title || 'Selección', story: '', picks: [...this.picks], model };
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
