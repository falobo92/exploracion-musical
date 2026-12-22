import { CONTINENTS, COUNTRIES, countryByCode, type ContinentCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { shuffle } from '@shared/text';
import type { Criteria } from './discovery';
import type { Interpretation } from './interpret';

/**
 * De qué países pueden ser los artistas: solo de estos («África», «Perú y Bolivia») o de cualquiera
 * menos estos («todos menos Chile»). Es distinto de dónde es el estilo: una cueca chilena puede
 * tocarla alguien de Japón.
 */
export interface PlaceFilter {
  mode: 'only' | 'except';
  /** ISO alfa-2, en orden alfabético y sin repetir. */
  codes: string[];
}

/** Todos los países donde puede haber música. */
export const LAND_CODES: string[] = COUNTRIES.filter((c) => c.continent !== 'AN').map((c) => c.code);
const LANDS = new Set(LAND_CODES);

export const continentCodes = (continent: ContinentCode): string[] => COUNTRIES.filter((c) => c.continent === continent).map((c) => c.code);

export interface Area {
  label: string;
  en: string;
  codes: string[];
  /** Cómo se nombra, ya sin tildes y en minúsculas. */
  pattern: string;
}

const area = (label: string, en: string, codes: string[] | string, pattern: string): Area => ({ label, en, codes: typeof codes === 'string' ? codes.split(' ') : codes, pattern });
const SOUTH = continentCodes('SA');
const CENTRAL = 'BZ CR GT HN NI PA SV'.split(' ');
const LATIN = [...new Set([...'AR BO BR CL CO EC PE PY UY VE'.split(' '), 'MX', ...CENTRAL.filter((c) => c !== 'BZ'), 'CU', 'DO', 'PR'])];

/** Zonas que se pueden nombrar en una frase, de la más concreta a la más amplia. */
export const AREAS: Area[] = [
  area('Centroamérica', 'Central America', CENTRAL, 'centro ?america|america central|centroamerican[oa]s?|central americans?'),
  area('el Caribe', 'Caribbean', 'AG AI AW BB BL BM BQ BS CU CW DM DO GD GP HT JM KN KY LC MF MQ MS PR SX TC TT VC VG VI', 'caribe|caribe(?:n|ñ)[oa]s?|caribbean|antillas|antillan[oa]s?'),
  area('Oriente Medio', 'Middle East', 'AE BH EG IL IQ IR JO KW LB OM PS QA SA SY TR YE', 'oriente medio|medio oriente|oriente proximo|middle east(?:ern)?'),
  area('el Magreb', 'Maghreb', 'DZ LY MA MR TN', 'magreb|magrebi(?:es)?|maghreb'),
  area('los Balcanes', 'Balkans', 'AL BA BG GR HR ME MK RO RS SI XK', 'balcanes|balcanic[oa]s?|balkans?'),
  area('los países nórdicos', 'Nordic', 'DK FI FO IS NO SE', 'paises nordicos|nordic[oa]s?|escandinavia|escandinav[oa]s?|scandinavian?|nordic'),
  area('el Sudeste Asiático', 'Southeast Asia', 'BN ID KH LA MM MY PH SG TH TL VN', 'sudeste asiatico|sureste asiatico|southeast asian?'),
  area('Latinoamérica', 'Latin America', LATIN, 'latinoamerica|latino america|america latina|latinoamerican[oa]s?|latin americans?'),
  area('Sudamérica', 'South America', SOUTH, 'sudamerica|suramerica|america del sur|sudamerican[oa]s?|suramerican[oa]s?|south americans?'),
  area('Norteamérica y Caribe', 'North America', continentCodes('NA'), 'norte ?america|america del norte|north america'),
  area('Oceanía', 'Oceania', continentCodes('OC'), 'oceania|oceanic[oa]s?'),
  area('Europa', 'Europe', continentCodes('EU'), 'europa|europe[oa]s?|european?'),
  area('Asia', 'Asia', continentCodes('AS'), 'asia|asiatic[oa]s?|asian'),
  area('África', 'Africa', continentCodes('AF'), 'africa|african[oa]s?|african'),
];

export const filterOf = (mode: PlaceFilter['mode'], codes: Iterable<string>): PlaceFilter => ({ mode, codes: [...new Set(codes)].filter((c) => LANDS.has(c)).sort() });

/** Lo guardado o importado puede venir de otra versión: un filtro vacío o mal formado es «cualquier país». */
export function cleanFilter(value: unknown): PlaceFilter | undefined {
  const raw = value as Partial<PlaceFilter> | null | undefined;
  if (!raw || (raw.mode !== 'only' && raw.mode !== 'except') || !Array.isArray(raw.codes)) return undefined;
  const filter = filterOf(raw.mode, raw.codes.filter((c): c is string => typeof c === 'string'));
  return filter.codes.length && filter.codes.length < LAND_CODES.length ? filter : undefined;
}

export const allowedCodes = (filter: PlaceFilter): string[] => {
  const named = new Set(filter.codes);
  return LAND_CODES.filter((code) => named.has(code) === (filter.mode === 'only'));
};

const list = (names: string[]): string => {
  if (names.length < 2) return names.join('');
  const last = names.at(-1)!;
  return `${names.slice(0, -1).join(', ')} ${/^h?i(?!e)/i.test(last) ? 'e' : 'y'} ${last}`;
};
const nameOf = (code: string) => (countryByCode(code)?.name ?? code).replace(/\s*\([^)]*\)/g, '');

/** «África», «Sudamérica menos Chile», «Perú y Bolivia», «Chile, Perú, Bolivia y 4 más». */
export function describeCodes(codes: string[]): string {
  const left = new Set(codes);
  const parts: string[] = [];
  for (const zone of [...AREAS].sort((a, b) => b.codes.length - a.codes.length)) {
    const missing = zone.codes.filter((c) => !left.has(c));
    // Con pocas ausencias se entiende mejor «Sudamérica menos Chile» que la lista entera.
    if (missing.length > Math.min(3, zone.codes.length / 4)) continue;
    parts.push(missing.length ? `${zone.label} menos ${list(missing.map(nameOf))}` : zone.label);
    for (const c of zone.codes) left.delete(c);
  }
  const rest = [...left].map(nameOf).sort((a, b) => a.localeCompare(b, 'es'));
  const shown = rest.length > 4 ? [...rest.slice(0, 3), `${rest.length - 3} más`] : rest;
  return list([...parts, ...shown]);
}

/** «de África», «del Caribe», «de los Balcanes». */
export const ofPlace = (label: string): string => `de ${label}`.replace(/\bde el /g, 'del ');

export const describeFilter = (filter: PlaceFilter): string =>
  filter.mode === 'except' ? `cualquier país menos ${describeCodes(filter.codes)}` : describeCodes(filter.codes);

/** Lo mismo, como etiqueta corta. */
export const filterChip = (filter: PlaceFilter): string => (filter.mode === 'except' ? `Todos menos ${describeCodes(filter.codes)}` : capital(describeCodes(filter.codes)));
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface PlaceScope {
  /** Países de los que pueden ser los artistas (vacío: cualquiera). */
  strict: string[];
  /** El lugar pedido son varios países, o un estilo tocado desde fuera. */
  several: boolean;
  /** Cómo se dice ese lugar. */
  label: string;
  filter?: PlaceFilter;
  /** De dónde es el estilo, cuando los artistas deben ser de otra parte. */
  origin: string[];
  /** Lo mismo, si se pidió expresamente: «cueca chilena», no «cueca» a secas. */
  asked: string[];
}

/** Junta lo elegido en el filtro con lo que dice la frase. */
export function placeScope(c: Pick<Criteria, 'countryCode' | 'area'>, interp: Interpretation | null): PlaceScope {
  const typed = interp?.places ?? [];
  const chosen = c.area;
  const said = interp?.area;
  if (!chosen && !said) {
    const strict = c.countryCode ? [c.countryCode] : typed;
    const several = !c.countryCode && typed.length > 1 && !interp?.region;
    return { strict, several, label: several ? describeCodes(typed) : '', origin: [], asked: [] };
  }
  // «De África» con el filtro «todos menos Nigeria»: valen los dos. Si no tienen nada en común, manda la frase.
  let filter = said ?? chosen!;
  if (said && chosen) {
    const both = allowedCodes(said).filter((code) => allowedCodes(chosen).includes(code));
    if (both.length) filter = said.mode === 'except' && chosen.mode === 'except' ? filterOf('except', [...said.codes, ...chosen.codes]) : filterOf('only', both);
  }
  const allowed = allowedCodes(filter);
  const inside = typed.filter((code) => allowed.includes(code));
  if (inside.length) return { strict: inside, several: inside.length > 1, label: inside.length > 1 ? describeCodes(inside) : '', origin: [], asked: [] };
  // «Tango fuera de Argentina»: es de Argentina y Uruguay, pero se pide el que se hace lejos de su cuna.
  const from = interp?.countries ?? [];
  const abroad = filter.mode === 'except' ? from.length > 0 && !allowed.includes(from[0]) : !from.some((code) => allowed.includes(code));
  const origin = abroad ? from.filter((code) => !allowed.includes(code)) : [];
  return { strict: allowed, several: true, label: describeFilter(filter), filter, origin, asked: origin.filter((code) => typed.includes(code) || interp?.styleFrom?.includes(code)) };
}

/** Algunos países de la selección para buscar en ellos: con escenas conocidas y repartidos por el mapa. */
export function samplePlaces(scope: PlaceScope, count: number, random: () => number = Math.random): string[] {
  const known = shuffle(scope.strict.filter((code) => SCENES[code]?.length), random);
  const pool = known.length ? known : shuffle(scope.strict, random);
  // Un estilo sale primero a los países de al lado.
  const near = new Set(scope.origin.map((code) => countryByCode(code)?.continent));
  if (near.size) return [...pool].sort((a, b) => Number(near.has(countryByCode(b)?.continent)) - Number(near.has(countryByCode(a)?.continent))).slice(0, count);
  const groups = new Map<string, string[]>();
  for (const code of pool) {
    const key = countryByCode(code)!.continent;
    groups.set(key, [...(groups.get(key) ?? []), code]);
  }
  const out: string[] = [];
  for (let i = 0; out.length < Math.min(count, pool.length); i++) for (const g of groups.values()) if (g[i] && out.length < count) out.push(g[i]);
  return out;
}

export const continentFilter = (code: ContinentCode): PlaceFilter => filterOf('only', continentCodes(code));
export const CONTINENT_LIST = CONTINENTS.filter((c) => c.code !== 'AN');

/** Lo elegido en los filtros como selección de países: uno solo también cuenta. */
export const filterFrom = (countryCode: string, area?: PlaceFilter): PlaceFilter | undefined => area ?? (countryCode ? filterOf('only', [countryCode]) : undefined);

/** Y al revés: con un solo país se conservan sus estilos y su página. */
export function patchFrom(filter: PlaceFilter | undefined): { countryCode: string; area?: PlaceFilter } {
  return filter?.mode === 'only' && filter.codes.length === 1 ? { countryCode: filter.codes[0], area: undefined } : { countryCode: '', area: filter };
}
