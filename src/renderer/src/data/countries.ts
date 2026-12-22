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
}

/** Continentes. */
export const CONTINENTS: ContinentInfo[] = [
  { code: 'AF', label: 'África', short: 'AF' },
  { code: 'EU', label: 'Europa', short: 'EU' },
  { code: 'AS', label: 'Asia', short: 'AS' },
  { code: 'NA', label: 'Norteamérica y Caribe', short: 'NA' },
  { code: 'SA', label: 'Sudamérica', short: 'SA' },
  { code: 'OC', label: 'Oceanía', short: 'OC' },
  { code: 'AN', label: 'Antártida', short: 'AN' },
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
