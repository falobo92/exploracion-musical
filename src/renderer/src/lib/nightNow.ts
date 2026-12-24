import { COUNTRIES, countryByCode, type Country } from '@/data/countries';

/**
 * Estimación solar de la hora local media por país a partir de su longitud (`lng / 15` respecto a UTC).
 * Es una aproximación astronómica continua para filtrar el globo por momento del día sin tablas de husos cambiantes.
 */

export type DayPart = 'night' | 'late' | 'dusk' | 'day';

const wrapHour = (hours: number): number => ((hours % 24) + 24) % 24;

/** Hora solar local estimada (0–24, con decimales) para un país en el instante `now`. */
export function localHourOf(countryCode: string, now: Date = new Date()): number | null {
  const country = countryByCode(countryCode);
  if (!country) return null;
  const utcHours = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
  return wrapHour(utcHours + country.lng / 15);
}

/**
 * Clasifica la hora local estimada en una franja más específica:
 * - `'late'`: madrugada (00:00–05:00)
 * - `'night'`: noche cerrada (20:00–24:00)
 * - `'dusk'`: atardecer (17:00–20:00)
 * - `'day'`: día (05:00–17:00)
 */
export function dayPartOf(countryCode: string, now: Date = new Date()): DayPart | null {
  const hour = localHourOf(countryCode, now);
  if (hour === null) return null;
  if (hour >= 0 && hour < 5) return 'late';
  if (hour >= 20) return 'night';
  if (hour >= 17) return 'dusk';
  return 'day';
}

/** `true` si la hora solar estimada cae entre las 20:00 y las 05:00. */
export function isNightNow(countryCode: string, now: Date = new Date()): boolean {
  const hour = localHourOf(countryCode, now);
  if (hour === null) return false;
  return hour >= 20 || hour < 5;
}

/**
 * Países que se encuentran en la franja pedida:
 * - `'night'`: 20:00–05:00 (incluye la madrugada `'late'`)
 * - `'late'`: 00:00–05:00
 * - `'dusk'`: 17:00–20:00
 * - `'day'`: 05:00–17:00
 */
export function countriesInDayPart(part: DayPart, now: Date = new Date()): Country[] {
  return COUNTRIES.filter((country) => {
    const hour = localHourOf(country.code, now);
    if (hour === null) return false;
    switch (part) {
      case 'night':
        return hour >= 20 || hour < 5;
      case 'late':
        return hour >= 0 && hour < 5;
      case 'dusk':
        return hour >= 17 && hour < 20;
      case 'day':
        return hour >= 5 && hour < 17;
    }
  });
}
