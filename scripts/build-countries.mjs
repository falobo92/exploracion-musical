// Genera src/renderer/src/data/countries.generated.ts a partir de `world-countries`
// (ISO-3166, nombres en español, bandera, centroide y continente). Uso: npm run data:countries
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const countries = require('world-countries');
const spanishNames = { IR: 'Irán', SZ: 'Esuatini' };

function continentOf(c) {
  if (c.region === 'Africa') return 'AF';
  if (c.region === 'Asia') return 'AS';
  if (c.region === 'Europe') return 'EU';
  if (c.region === 'Oceania') return 'OC';
  if (c.region === 'Americas') return c.subregion === 'South America' ? 'SA' : 'NA';
  return 'AN';
}

const rows = countries
  .filter((c) => c.cca2 && Array.isArray(c.latlng) && c.latlng.length === 2)
  .map((c) => [
    c.cca2,
    c.ccn3 || '',
    spanishNames[c.cca2] || c.translations?.spa?.common || c.name.common,
    c.name.common,
    c.flag || '',
    Math.round(c.latlng[0] * 10) / 10,
    Math.round(c.latlng[1] * 10) / 10,
    continentOf(c),
  ])
  .sort((a, b) => a[2].localeCompare(b[2], 'es'));

const header = `// Archivo generado por scripts/build-countries.mjs — no editar a mano.
// Fuente: paquete npm "world-countries" (ODbL). Columnas:
// [iso2, isoNumérico, nombreEs, nombreEn, bandera, lat, lng, continente]
export type ContinentCode = 'AF' | 'AS' | 'EU' | 'NA' | 'SA' | 'OC' | 'AN';
export type CountryRow = [string, string, string, string, string, number, number, ContinentCode];
`;
const body = `export const COUNTRY_ROWS: CountryRow[] = [\n${rows.map((r) => '  ' + JSON.stringify(r)).join(',\n')},\n];\n`;
writeFileSync(new URL('../src/renderer/src/data/countries.generated.ts', import.meta.url), header + body);
console.log(`countries: ${rows.length}`);
