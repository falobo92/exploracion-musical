import { cleanYears, type Years } from '@shared/searchIntent';
import { normalize } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { RELIEF_CATEGORIES, type ReliefKind } from '@/data/relief';
import { SCENES } from '@/data/scenes';
import { ERAS, FAMILIES, PSYCHEDELIC, RARE, type Family } from '@/data/sceneTraits';
import { isNightNow } from './nightNow';
import { countriesForRelief } from './reliefDrift';

/**
 * La mezcla personalizada: qué familias, estilos, años y carácter entran. Es puro (sin red ni DOM):
 * de aquí salen las tarjetas que recorren el mapa limpio y el mazo de «Tu mezcla».
 */
export type Mood = 'rare' | 'psych' | 'chaos';
export interface Mix {
  families: Family[];
  /** Escritos a mano. */
  styles: string[];
  years: Years | null;
  moods: Mood[];
  /** Solo países donde es de noche ahora mismo (20:00–05:00 hora solar). */
  nightOnly?: boolean;
  /** Solo países pertenecientes a una geografía concreta (islas, desiertos, puertos, montañas, selvas). */
  relief?: ReliefKind;
}

export const EMPTY_MIX: Mix = { families: [], styles: [], years: null, moods: [] };
export const FIRST_YEAR = 1920;
export const LAST_YEAR = new Date().getFullYear();
const MAX_STYLES = 6;
const MAX_STYLE_LENGTH = 40;
const MOODS: Array<[Mood, string]> = [['rare', 'raro'], ['psych', 'psicodélico'], ['chaos', 'caótico']];
/** Con menos escenas propias, un país no tiene de dónde sacar un cruce. */
const HOST_SCENES = 3;

export interface Card {
  place: string;
  style: string;
  query: string;
  tags: string[];
  families: Family[];
  cross?: boolean;
}

const familiesOfScene = (label: string): Family[] => FAMILIES.filter((f) => (f.scenes as readonly string[]).includes(label)).map((f) => f.id);

const CARDS: Card[] = Object.entries(SCENES)
  .filter(([code]) => countryByCode(code) && countryByCode(code)!.continent !== 'AN')
  .flatMap(([place, scenes]) => scenes.map((s) => ({ place, style: s.label, query: s.query, tags: s.tags, families: familiesOfScene(s.label) })));

interface Traveller {
  label: string;
  tag: string;
  homes: string;
  families: Family[];
  /** Desde cuándo puede sonar en cualquier parte. */
  from?: number;
  psych?: boolean;
}

const t = (label: string, tag: string, homes: string, families: Family[], from?: number, psych?: boolean): Traveller => ({ label, tag, homes, families, from, psych });

/** Estilos con patria, para proponerlos lejos de ella. */
const TRAVELLERS: Traveller[] = [
  t('Cumbia', 'cumbia', 'CO AR PE MX CL EC BO PA VE UY PY SV', ['cumbia'], 1940, true),
  t('Dub', 'dub', 'JM GB', ['reggae'], 1969, true),
  t('Reggae', 'reggae', 'JM', ['reggae'], 1968),
  t('Ska', 'ska', 'JM GB US', ['reggae'], 1959),
  t('Surf', 'surf', 'US AU', ['rock'], 1961),
  t('Bossa nova', 'bossa nova', 'BR', ['jazz', 'song'], 1957),
  t('Tango', 'tango', 'AR UY', ['song']),
  t('Salsa', 'salsa', 'CU PR CO VE US PA DO', ['cumbia'], 1966),
  t('Ethio-jazz', 'ethio jazz', 'ET', ['jazz'], 1963, true),
  t('Krautrock', 'krautrock', 'DE', ['rock'], 1968, true),
  t('City pop', 'city pop', 'JP', ['pop', 'funk'], 1975),
  t('Afrobeat', 'afrobeat', 'NG GH BJ TG', ['funk', 'highlife'], 1967, true),
  t('Highlife', 'highlife', 'GH NG', ['highlife'], 1930),
  t('Flamenco', 'flamenco', 'ES', ['song']),
  t('Fado', 'fado', 'PT', ['song']),
  t('Forró', 'forro', 'BR', ['cumbia', 'folk'], 1940),
  t('Gamelán', 'gamelan', 'ID', ['folk', 'voices'], undefined, true),
  t('Música andina', 'andean', 'PE BO EC CL AR CO', ['folk']),
];

const names = (items: string[]) => items.map(normalize);
const travellerNamed = (style: string) => TRAVELLERS.find((x) => names([x.label, x.tag]).includes(normalize(style)));
const answers = (card: Card, style: string) => names([card.style, ...card.tags]).includes(normalize(style));
/** Los escritos a mano que ninguna escena del atlas conoce: no son de ningún país. */
export const freeStyles = (mix: Mix): string[] => mix.styles.filter((style) => !CARDS.some((c) => answers(c, style)));

export const familiesOf = (style: string): Family[] => {
  const own = familiesOfScene(style);
  return own.length ? own : travellerNamed(style)?.families ?? [];
};

/** El relieve y la hora son del lugar: valen igual para las escenas propias y para los cruces. */
function placeAllowed(mix: Mix, place: string, now?: Date): boolean {
  if (mix.relief && !countriesForRelief(mix.relief).includes(place)) return false;
  return !mix.nightOnly || isNightNow(place, now);
}

const overlaps = (era: readonly [number, number?] | undefined, years: Years | null) => !years || !era || (era[0] <= years.to && (era[1] ?? LAST_YEAR) >= years.from);

export function cardsOf(mix: Mix, now?: Date): Card[] {
  const chosen = mix.families.length || mix.styles.length
    ? CARDS.filter((c) => c.families.some((f) => mix.families.includes(f)) || mix.styles.some((s) => answers(c, s)))
    : CARDS;
  let timely = chosen.filter((c) => overlaps(ERAS[c.style], mix.years));
  // Lo pedido no se descarta en silencio: si nada lo cumple, la mezcla queda vacía y se dice.
  timely = timely.filter((c) => placeAllowed(mix, c.place, now));
  const tests = [...(mix.moods.includes('rare') ? [RARE] : []), ...(mix.moods.includes('psych') ? [PSYCHEDELIC] : [])];
  if (!tests.length) return timely;
  const both = timely.filter((c) => tests.every((set) => set.has(c.style)));
  // Pedidas las dos cosas y sin nada que cumpla ambas, vale cualquiera antes que quedarse en silencio.
  return both.length ? both : timely.filter((c) => tests.some((set) => set.has(c.style)));
}

export function reach(mix: Mix): { styles: number; countries: string[] } {
  const cards = cardsOf(mix);
  return { styles: new Set(cards.map((c) => c.style)).size, countries: [...new Set(cards.map((c) => c.place))] };
}

/** Nada filtra. El caos cambia cómo se salta, no lo que entra. */
export function isPlain(mix: Mix): boolean {
  return !mix.families.length && !mix.styles.length && !mix.years && !mix.nightOnly && !mix.relief && !mix.moods.some((m) => m !== 'chaos');
}
/** Hay algo que cambie el recorrido de siempre. */
export const isActive = (mix: Mix): boolean => !isPlain(mix) || mix.moods.includes('chaos');

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function namesText(mix: Mix): string {
  const all = [...mix.families.map((id) => FAMILIES.find((f) => f.id === id)!.label), ...mix.styles];
  const items = all.map((n, i) => (i ? lower(n) : upper(n)));
  const shown = items.length > 3 ? [...items.slice(0, 2), `${items.length - 2} más`] : items;
  // «Cumbia y salsa y reggae y dub» no se entiende: con nombres compuestos se separa de otro modo.
  if (shown.length > 1 && shown.some((n) => n.includes(' y '))) return `${shown.slice(0, -1).join(', ')}, más ${shown.at(-1)!.replace(/ más$/, ' estilos')}`;
  return new Intl.ListFormat('es').format(shown);
}

function yearsText({ from, to }: Years): string {
  if (from === to) return `de ${from}`;
  if (from <= FIRST_YEAR) return `hasta ${to}`;
  return to >= LAST_YEAR ? `desde ${from}` : `de ${from} a ${to}`;
}

const moodNames = (mix: Mix) => MOODS.filter(([id]) => mix.moods.includes(id)).map(([, label]) => label);

/** Las etiquetas sueltas de la mezcla, para la nota. */
export const mixChips = (mix: Mix): string[] =>
  [
    ...mix.families.map((id) => FAMILIES.find((f) => f.id === id)!.label),
    ...mix.styles,
    ...(mix.years ? [yearsText(mix.years)] : []),
    ...(mix.relief ? [RELIEF_CATEGORIES[mix.relief].label] : []),
    ...(mix.nightOnly ? ['De noche ahora'] : []),
    ...moodNames(mix),
  ].map(upper);

export function describeMix(mix: Mix): string {
  const what = namesText(mix);
  const when = mix.years ? yearsText(mix.years) : '';
  const where = [mix.relief ? RELIEF_CATEGORIES[mix.relief].label.toLowerCase() : '', mix.nightOnly ? 'de noche ahora' : ''].filter(Boolean).join(', ');
  const moods = moodNames(mix);
  if (!what && !when && !where) return ['Todo el mundo', ...(moods.length ? moods : ['cualquier época'])].join(', ');
  return upper([what, where, when, ...moods].filter(Boolean).join(', '));
}

const RELIEF_KEYS = new Set<string>(Object.keys(RELIEF_CATEGORIES));

/** Lee lo guardado sin fiarse de nada. */
export function cleanMix(raw: unknown): Mix {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Mix, unknown>>;
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const families = FAMILIES.map((f) => f.id).filter((id) => list(data.families).includes(id));
  const styles = new Map<string, string>();
  for (const item of list(data.styles)) {
    const style = typeof item === 'string' ? item.replace(/\s+/g, ' ').trim().slice(0, MAX_STYLE_LENGTH).trim() : '';
    if (style && !styles.has(normalize(style)) && styles.size < MAX_STYLES) styles.set(normalize(style), style);
  }
  const years = cleanYears(data.years);
  const real = years && years.from >= FIRST_YEAR && years.to <= LAST_YEAR && (years.from > FIRST_YEAR || years.to < LAST_YEAR);
  const relief = typeof data.relief === 'string' && RELIEF_KEYS.has(data.relief) ? (data.relief as ReliefKind) : undefined;
  const nightOnly = data.nightOnly === true ? true : undefined;
  return {
    families,
    styles: [...styles.values()],
    years: real ? years : null,
    moods: MOODS.map(([id]) => id).filter((id) => list(data.moods).includes(id)),
    ...(relief ? { relief } : {}),
    ...(nightOnly ? { nightOnly } : {}),
  };
}

/** Un estilo lejos de su patria: es una búsqueda, no un dato de que exista allí. */
export function crossOf(mix: Mix, random: () => number, now?: Date): Card | null {
  const pick = <T>(items: T[]): T | undefined => items[Math.floor(random() * items.length)];
  const free = freeStyles(mix);
  const filtered = mix.families.length || mix.styles.length;
  const options = free.length
    ? free.map((style) => ({ style, traveller: travellerNamed(style) }))
    : TRAVELLERS
      .filter((x) => !filtered || x.families.some((f) => mix.families.includes(f)) || mix.styles.some((s) => travellerNamed(s) === x))
      .filter((x) => !mix.moods.includes('psych') || x.psych)
      .map((x) => ({ style: x.label, traveller: x }));
  const chosen = pick(options.filter((o) => overlaps(o.traveller?.from ? [o.traveller.from] : undefined, mix.years)));
  if (!chosen) return null;
  const { style, traveller } = chosen;
  const homes = traveller?.homes.split(' ') ?? [];
  const own = traveller ? [traveller.label, traveller.tag] : [style];
  const hosts = Object.keys(SCENES).filter((code) => {
    const info = countryByCode(code);
    return info && info.continent !== 'AN' && SCENES[code].length >= HOST_SCENES && !homes.includes(code) && placeAllowed(mix, code, now)
      && !CARDS.some((c) => c.place === code && own.some((name) => answers(c, name)));
  });
  const place = pick(hosts);
  if (!place) return null;
  return {
    place,
    style,
    query: `${style} ${countryByCode(place)!.name}`.toLowerCase(),
    tags: [traveller?.tag ?? style.toLowerCase()],
    families: traveller?.families ?? [],
    cross: true,
  };
}
