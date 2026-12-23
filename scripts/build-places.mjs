// Banderas (WebP) y datos de cada país para el mapa limpio, a partir de `world-countries`: nombre en su lengua,
// capital, zona horaria de la capital y lenguas. Uso: npm run data:places (necesita rsvg-convert y magick).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const countries = require('world-countries');
const data = join(dirname(require.resolve('world-countries/package.json')), 'data');

/** Capitales que en español se escriben de otra manera. */
const CAPITALS = {
  AE: 'Abu Dabi', AF: 'Kabul', AM: 'Ereván', AT: 'Viena', AZ: 'Bakú', BD: 'Daca', BE: 'Bruselas', BG: 'Sofía', BH: 'Manama', BO: 'Sucre', BR: 'Brasilia', BT: 'Timbu', BY: 'Minsk',
  CD: 'Kinsasa', CH: 'Berna', CI: 'Yamusukro', CM: 'Yaundé', CN: 'Pekín', CO: 'Bogotá', CU: 'La Habana', CV: 'Praia', CZ: 'Praga', DE: 'Berlín', DK: 'Copenhague', DO: 'Santo Domingo', DZ: 'Argel', EE: 'Tallin', EG: 'El Cairo',
  ET: 'Adís Abeba', FO: 'Tórshavn', FR: 'París', GB: 'Londres', GE: 'Tiflis', GL: 'Nuuk', GR: 'Atenas', GT: 'Ciudad de Guatemala', HR: 'Zagreb', HT: 'Puerto Príncipe', ID: 'Yakarta', IE: 'Dublín', IL: 'Jerusalén', IN: 'Nueva Delhi', IQ: 'Bagdad', IR: 'Teherán', IS: 'Reikiavik', IT: 'Roma',
  JO: 'Amán', JP: 'Tokio', KE: 'Nairobi', KG: 'Biskek', KH: 'Nom Pen', KP: 'Pionyang', KR: 'Seúl', KZ: 'Astaná', LA: 'Vientián', LB: 'Beirut', LT: 'Vilna', LU: 'Luxemburgo', LY: 'Trípoli', MA: 'Rabat', MD: 'Chisináu', MG: 'Antananarivo', ML: 'Bamako', MM: 'Naipyidó', MN: 'Ulán Bator', MT: 'La Valeta', MV: 'Malé', MX: 'Ciudad de México', MY: 'Kuala Lumpur',
  NE: 'Niamey', NL: 'Ámsterdam', NP: 'Katmandú', NZ: 'Wellington', OM: 'Mascate', PA: 'Ciudad de Panamá', PG: 'Puerto Moresby', PL: 'Varsovia', PT: 'Lisboa', PY: 'Asunción', RO: 'Bucarest', RS: 'Belgrado', RU: 'Moscú', SA: 'Riad', SD: 'Jartum', SE: 'Estocolmo', SG: 'Singapur', SI: 'Liubliana', SO: 'Mogadiscio', SY: 'Damasco', TD: 'Yamena', TH: 'Bangkok', TJ: 'Dusambé', TN: 'Túnez', TT: 'Puerto España', TW: 'Taipéi', TZ: 'Dodoma',
  UA: 'Kiev', US: 'Washington D. C.', UZ: 'Taskent', VN: 'Hanói', WS: 'Apia', YE: 'Saná', ZA: 'Pretoria', ZW: 'Harare', XK: 'Pristina', UY: 'Montevideo', PE: 'Lima', PR: 'San Juan', NI: 'Managua', JM: 'Kingston', FI: 'Helsinki',
};
/** Los países con varias zonas: la de su capital. */
const ZONES = {
  AR: 'America/Argentina/Buenos_Aires', AU: 'Australia/Sydney', BR: 'America/Sao_Paulo', CA: 'America/Toronto', CD: 'Africa/Kinshasa', CL: 'America/Santiago', CN: 'Asia/Shanghai', CY: 'Asia/Nicosia', DE: 'Europe/Berlin', EC: 'America/Guayaquil', ES: 'Europe/Madrid', FM: 'Pacific/Pohnpei', GL: 'America/Nuuk', ID: 'Asia/Jakarta', KI: 'Pacific/Tarawa', KZ: 'Asia/Almaty',
  MH: 'Pacific/Majuro', MN: 'Asia/Ulaanbaatar', MX: 'America/Mexico_City', MY: 'Asia/Kuala_Lumpur', NZ: 'Pacific/Auckland', PF: 'Pacific/Tahiti', PG: 'Pacific/Port_Moresby', PS: 'Asia/Hebron', PT: 'Europe/Lisbon', RU: 'Europe/Moscow', UA: 'Europe/Kiev', US: 'America/New_York', UZ: 'Asia/Tashkent', VN: 'Asia/Ho_Chi_Minh', XK: 'Europe/Belgrade',
};
/** Cuál de sus lenguas da el nombre propio, cuando la primera de la lista es la de la antigua metrópoli o una minoritaria. */
const OWN = { AF: 'prs', AR: 'spa', BE: 'nld', BI: 'run', BO: 'spa', BY: 'bel', BZ: 'eng', CF: 'sag', CH: 'gsw', FJ: 'fij', GQ: 'spa', HT: 'hat', IE: 'gle', IL: 'heb', IN: 'hin', IQ: 'ara', KE: 'swa', KG: 'kir', KZ: 'kaz', LK: 'sin', MG: 'mlg', NO: 'nob', NZ: 'mri', PE: 'spa', PH: 'fil', PK: 'urd', PY: 'spa', RW: 'kin', SO: 'som', TJ: 'tgk', TM: 'tuk', TZ: 'swa', UZ: 'uzb', WS: 'smo', ZA: 'eng', ZW: 'eng' };
const languages = new Intl.DisplayNames(['es'], { type: 'language' });
const spoken = (code) => {
  try {
    // Las dos normas escritas del noruego son una sola lengua hablada.
    if (code === 'nno' || code === 'nob') return 'noruego';
    const name = languages.of(code);
    return name === code ? null : name.replace(/ \(.*\)$/, '');
  } catch {
    return null;
  }
};

const out = 'src/renderer/src/assets/flags';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const temporary = mkdtempSync(join(tmpdir(), 'banderas-'));
const rows = [];
/** Con más de tres se nombran las primeras: van delante las que más gente comparte. Bolivia sin el español engañaría. */
const SHARED = ['spa', 'por', 'fra', 'ara', 'eng'];
const tongues = (codes) => {
  const order = codes.length > 3 ? [...codes.filter((c) => SHARED.includes(c)), ...codes.filter((c) => !SHARED.includes(c))] : codes;
  return [...new Set(order.map(spoken).filter(Boolean))].join(', ');
};
let bytes = 0;
for (const c of countries) {
  const code = c.cca2;
  // Se ve a 28 px de alto: con el triple basta para cualquier pantalla.
  const png = join(temporary, `${code}.png`);
  const webp = join(out, `${code.toLowerCase()}.webp`);
  execFileSync('rsvg-convert', ['-h', '84', '--keep-aspect-ratio', join(data, `${c.cca3.toLowerCase()}.svg`), '-o', png]);
  execFileSync('magick', [png, '-quality', '86', '-define', 'webp:method=6', webp]);
  bytes += statSync(webp).size;
  const native = c.name.native ?? {};
  const own = (native[OWN[code]] ?? Object.values(native)[0])?.common ?? '';
  const zones = new Intl.Locale(`und-${code}`).getTimeZones?.() ?? [];
  const zone = ZONES[code] ?? zones[0] ?? '';
  if (!ZONES[code] && zones.length > 1) console.log('varias zonas:', code, zones.join(' '));
  rows.push([code, own, CAPITALS[code] ?? c.capital?.[0] ?? '', zone, tongues(Object.keys(c.languages ?? {}))]);
}
rmSync(temporary, { recursive: true, force: true });
rows.sort((a, b) => a[0].localeCompare(b[0]));
writeFileSync('src/renderer/src/data/places.generated.ts', `// Generado por scripts/build-places.mjs. No editar a mano.
/** [código ISO, nombre en su lengua, capital, zona horaria de la capital, lenguas] */
export const PLACE_ROWS: ReadonlyArray<readonly [string, string, string, string, string]> = [
${rows.map((r) => `  ${JSON.stringify(r)},`).join('\n')}
];
`);
console.log(`${rows.length} países; banderas: ${(bytes / 1024).toFixed(0)} KB`);
