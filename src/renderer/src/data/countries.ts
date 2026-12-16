import { normalize } from '@shared/text';
import { COUNTRY_ROWS, type ContinentCode } from './countries.generated';

export type { ContinentCode };

export interface Country {
  code: string;
  numeric: string;
  name: string;
  nameEn: string;
  flag: string;
  lat: number;
  lng: number;
  continent: ContinentCode;
}

export interface ContinentInfo {
  code: ContinentCode;
  label: string;
  short: string;
  color: string;
}

/** Continentes (el color ya no se usa en la interfaz; se conserva por compatibilidad). */
export const CONTINENTS: ContinentInfo[] = [
  { code: 'AF', label: 'África', short: 'AF', color: '#ffb547' },
  { code: 'EU', label: 'Europa', short: 'EU', color: '#7aa2ff' },
  { code: 'AS', label: 'Asia', short: 'AS', color: '#ff6b8b' },
  { code: 'NA', label: 'Norte, Centroamérica y Caribe', short: 'NA', color: '#b48cff' },
  { code: 'SA', label: 'Sudamérica', short: 'SA', color: '#3cf0a6' },
  { code: 'OC', label: 'Oceanía', short: 'OC', color: '#4fd8ff' },
  { code: 'AN', label: 'Antártida', short: 'AN', color: '#cbd5e1' },
];

export const COUNTRIES: Country[] = COUNTRY_ROWS.map(([code, numeric, name, nameEn, flag, lat, lng, continent]) => ({
  code,
  numeric,
  name,
  nameEn,
  flag,
  lat,
  lng,
  continent,
}));

const byCode = new Map(COUNTRIES.map((c) => [c.code, c]));
const byNumeric = new Map(COUNTRIES.filter((c) => c.numeric).map((c) => [c.numeric, c]));
const byName = new Map<string, Country>();
for (const c of COUNTRIES) {
  byName.set(normalize(c.name), c);
  byName.set(normalize(c.nameEn), c);
}
// Alias frecuentes en títulos, búsquedas y respuestas de servicios.
const ALIASES: Record<string, string> = {
  usa: 'US', eeuu: 'US', 'ee uu': 'US', 'estados unidos de america': 'US', uk: 'GB', inglaterra: 'GB', england: 'GB',
  escocia: 'GB', scotland: 'GB', gales: 'GB', wales: 'GB', 'corea': 'KR', 'korea': 'KR', holanda: 'NL',
  'republica checa': 'CZ', chequia: 'CZ', 'costa de marfil': 'CI', 'ivory coast': 'CI', persia: 'IR', birmania: 'MM',
  'congo kinshasa': 'CD', 'republica democratica del congo': 'CD', zaire: 'CD', 'cabo verde': 'CV', tuva: 'RU',
  'emiratos arabes': 'AE', 'puerto rico': 'PR', 'trinidad': 'TT', 'bosnia': 'BA', 'macedonia': 'MK',
};

export function countryByCode(code?: string | null): Country | undefined {
  return code ? byCode.get(code.toUpperCase()) : undefined;
}

export function countryByNumeric(numeric?: string | number | null): Country | undefined {
  if (numeric === undefined || numeric === null) return undefined;
  return byNumeric.get(String(numeric).padStart(3, '0'));
}

export function countryByName(name?: string | null): Country | undefined {
  if (!name) return undefined;
  const key = normalize(name);
  const alias = ALIASES[key];
  return alias ? byCode.get(alias) : byName.get(key);
}

export function continentInfo(code?: ContinentCode | null): ContinentInfo | undefined {
  return CONTINENTS.find((c) => c.code === code);
}

export function countriesIn(continent?: ContinentCode | ''): Country[] {
  const list = continent ? COUNTRIES.filter((c) => c.continent === continent) : COUNTRIES;
  return list.filter((c) => c.continent !== 'AN');
}

/** Coordenadas legibles: 33.4°S 70.6°O */
export function formatCoords(lat: number, lng: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const eo = lng >= 0 ? 'E' : 'O';
  return `${Math.abs(lat).toFixed(1)}°${ns} ${Math.abs(lng).toFixed(1)}°${eo}`;
}

/** Desplazamiento determinista para que pistas del mismo país no se encimen en el mapa. */
export function jitterFor(id: string, spread = 1.6): [number, number] {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  const a = ((hash >>> 0) % 1000) / 1000;
  const b = (((hash >>> 10) >>> 0) % 1000) / 1000;
  const angle = a * Math.PI * 2;
  const radius = Math.sqrt(b) * spread;
  return [Math.sin(angle) * radius, Math.cos(angle) * radius];
}
