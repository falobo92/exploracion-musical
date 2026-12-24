import type { Years } from '@shared/searchIntent';
import { countryByCode } from '@/data/countries';
import { ERAS } from '@/data/sceneTraits';
import { SCENES, type Scene } from '@/data/scenes';

/**
 * Dial de época (1920–hoy): cruza las ventanas temporales declaradas en `ERAS` con `SCENES`
 * para mostrar qué escenas y países estaban activos en un año dado y la densidad histórica.
 */

export const TIME_DIAL_MIN_YEAR = 1920;

export function timeDialMaxYear(now: Date = new Date()): number {
  return Math.max(TIME_DIAL_MIN_YEAR, now.getFullYear());
}

export interface ActiveScene {
  countryCode: string;
  countryName: string;
  label: string;
  query: string;
  tags: string[];
  /** Rango `[desde, hasta?]` tomado de `ERAS`; ausente si la escena se considera tradicional/atemporal. */
  era?: readonly [number, number?];
  timeless: boolean;
}

export interface ActiveCountry {
  countryCode: string;
  name: string;
  scenes: ActiveScene[];
}

export interface TimeDialSnapshot {
  year: number;
  countries: ActiveCountry[];
  scenes: ActiveScene[];
  countryCount: number;
  sceneCount: number;
}

export interface YearBin {
  from: number;
  to: number;
  mid: number;
  sceneCount: number;
  countryCount: number;
  /** Densidad normalizada entre 0 y 1 respecto al bloque con más escenas activas. */
  density: number;
}

export interface TimeDialOptions {
  /** Si es `true`, incluye escenas sin rango en `ERAS` (tradicionales/folclóricas). */
  includeTimeless?: boolean;
  /** Techo de año para mantener resultados deterministas en pruebas y vistas congeladas. */
  maxYear?: number;
}

const isSceneActive = (scene: Scene, year: number, includeTimeless: boolean): boolean => {
  const era = ERAS[scene.label];
  if (!era) return includeTimeless;
  const [from, to] = era;
  return year >= from && (to === undefined || year <= to);
};

export function clampDialYear(year: number, maxYear: number = timeDialMaxYear()): number {
  if (!Number.isFinite(year)) return TIME_DIAL_MIN_YEAR;
  return Math.min(maxYear, Math.max(TIME_DIAL_MIN_YEAR, Math.round(year)));
}

/** Países y escenas activas en `year` (entre 1920 y `maxYear`). */
export function activeScenesInYear(year: number, options: TimeDialOptions = {}): TimeDialSnapshot {
  const includeTimeless = options.includeTimeless ?? false;
  const maxYear = options.maxYear ?? timeDialMaxYear();
  const targetYear = clampDialYear(year, maxYear);

  const countries: ActiveCountry[] = [];
  const scenes: ActiveScene[] = [];

  for (const [code, list] of Object.entries(SCENES)) {
    const country = countryByCode(code);
    if (!country || !list.length) continue;

    const matched: ActiveScene[] = [];
    for (const scene of list) {
      if (!isSceneActive(scene, targetYear, includeTimeless)) continue;
      const era = ERAS[scene.label];
      const item: ActiveScene = {
        countryCode: country.code,
        countryName: country.name,
        label: scene.label,
        query: scene.query,
        tags: scene.tags,
        era,
        timeless: !era,
      };
      matched.push(item);
      scenes.push(item);
    }

    if (matched.length) {
      countries.push({
        countryCode: country.code,
        name: country.name,
        scenes: matched,
      });
    }
  }

  countries.sort((a, b) => a.name.localeCompare(b.name, 'es'));

  return {
    year: targetYear,
    countries,
    scenes,
    countryCount: countries.length,
    sceneCount: scenes.length,
  };
}

const byPlace = new Map<number, Map<string, string[]>>();

/** Lo que el globo escribe en cada país ese año: sus escenas vivas y, si no las hubo, las tradiciones de siempre. */
export function scenesByPlace(year: number): Map<string, string[]> {
  let found = byPlace.get(year);
  if (!found) {
    found = new Map(activeScenesInYear(year, { includeTimeless: true }).countries.map((c) => [c.countryCode, [...c.scenes].sort((a, b) => Number(a.timeless) - Number(b.timeless)).map((s) => s.label)]));
    byPlace.set(year, found);
    // Al arrastrar el dial se pasa por muchos.
    if (byPlace.size > 40) byPlace.delete(byPlace.keys().next().value!);
  }
  return found;
}

/** Un año suelto casi no tiene canciones fechadas: se buscan las de su alrededor. */
const AROUND = 4;

/** Con qué años se piden las canciones de un tramo del dial. */
export function songYears({ from, to }: Years, maxYear: number = timeDialMaxYear()): Years {
  return from === to ? { from: from - AROUND, to: Math.min(maxYear, to + AROUND) } : { from, to };
}

export const spanLabel = ({ from, to }: Years): string => (from === to ? String(from) : `${from}\u2013${to}`);

export interface DialFilter {
  country?: string;
  style?: string;
}

/** Las escenas vivas en algún momento del tramo, contando las tradiciones de siempre. */
export function scenesIn({ from, to }: Years, { country, style }: DialFilter = {}): ActiveScene[] {
  const out: ActiveScene[] = [];
  for (const [code, list] of Object.entries(SCENES)) {
    const place = countryByCode(code);
    if (!place || (country && code !== country)) continue;
    for (const scene of list) {
      if (style && scene.label !== style) continue;
      const era = ERAS[scene.label];
      if (era && (era[0] > to || (era[1] !== undefined && era[1] < from))) continue;
      out.push({ countryCode: code, countryName: place.name, label: scene.label, query: scene.query, tags: scene.tags, era, timeless: !era });
    }
  }
  return out;
}

/**
 * Unas pocas escenas de ese momento, repartidas por el mundo: una por continente cada vuelta, sin repetir país
 * mientras queden otros, y las que nacieron cerca primero.
 */
export function scenesToHear(when: number | Years, count: number, filter: DialFilter = {}): ActiveScene[] {
  const span = typeof when === 'number' ? { from: when, to: when } : when;
  const middle = (span.from + span.to) / 2;
  const lands = new Map<string, ActiveScene[]>();
  const age = (s: ActiveScene) => (s.era ? Math.abs(middle - s.era[0]) : 1000);
  for (const scene of scenesIn(span, filter).sort((a, b) => age(a) - age(b) || a.label.localeCompare(b.label, 'es'))) {
    const continent = countryByCode(scene.countryCode)!.continent;
    lands.set(continent, [...(lands.get(continent) ?? []), scene]);
  }
  const out: ActiveScene[] = [];
  const used = new Set<string>();
  while (out.length < count) {
    const before = out.length;
    for (const list of lands.values()) {
      const at = list.findIndex((s) => !used.has(s.countryCode));
      if (at < 0 || out.length >= count) continue;
      const [scene] = list.splice(at, 1);
      used.add(scene.countryCode);
      out.push(scene);
    }
    if (out.length === before) {
      if (!used.size) break;
      used.clear();
    }
  }
  return out;
}

/**
 * Densidad de escenas activas por bloques de `step` años para pintar el mini-histograma
 * sobre el control del dial. Toma el punto máximo observado dentro de cada bloque.
 */
export function yearHistogram(
  step = 5,
  options: { from?: number; to?: number; includeTimeless?: boolean } = {},
): YearBin[] {
  const size = Math.max(1, Math.round(step));
  const fromYear = options.from ?? TIME_DIAL_MIN_YEAR;
  const toYear = Math.max(fromYear, options.to ?? timeDialMaxYear());
  const includeTimeless = options.includeTimeless ?? false;

  const raw: Array<Omit<YearBin, 'density'>> = [];
  for (let start = fromYear; start <= toYear; start += size) {
    const end = Math.min(toYear, start + size - 1);
    const seenScenes = new Set<string>();
    const seenCountries = new Set<string>();
    for (let y = start; y <= end; y++) {
      const snap = activeScenesInYear(y, { includeTimeless, maxYear: toYear });
      for (const s of snap.scenes) {
        seenScenes.add(`${s.countryCode}:${s.label}`);
        seenCountries.add(s.countryCode);
      }
    }
    raw.push({
      from: start,
      to: end,
      mid: Math.round((start + end) / 2),
      sceneCount: seenScenes.size,
      countryCount: seenCountries.size,
    });
  }

  const peak = raw.reduce((max, bin) => Math.max(max, bin.sceneCount), 0);
  return raw.map((bin) => ({
    ...bin,
    density: peak > 0 ? bin.sceneCount / peak : 0,
  }));
}
