// Genera src/renderer/src/data/artists.generated.txt: los músicos de Wikidata (CC0) por país, para que
// la app sepa de dónde son aunque MusicBrainz y Wikidata no respondan. Uso: npm run data:artists
//
// Se consulta QLever, un espejo público de Wikidata que devuelve las tablas enteras en segundos.
// Tiene un cupo por hora: si hace esperar, lo que falta se pide por lotes al servicio oficial de Wikidata
// (también con `--wikidata`). Con una carpeta como argumento guarda allí las respuestas y las reutiliza la próxima vez.
import { createReadStream, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { gzipSync } from 'node:zlib';
import { runnerImport } from 'vite';

const root = resolve(import.meta.dirname, '..');
const OUT = join(root, 'src/renderer/src/data/artists.generated.txt');
/** Las ciudades de esos músicos, con cuántos son de cada una: las luces del globo. */
const LIGHTS = join(root, 'src/renderer/src/data/lights.generated.txt');
/** De cada país entran todos los que tienen estilo y están en alguna plataforma, o hacen un estilo de pocos; el resto, hasta completar. */
const PER_COUNTRY = 900;
/** Un estilo con tan pocos músicos en todo el mundo es de un lugar. */
const LOCAL_STYLE = 400;
/** Quien murió antes no llegó a grabar: sus obras las tocan otros. */
const FIRST_RECORDINGS = 1900;
const PASSACAGLIA = 'Q752329';

const config = { configFile: false, root, logLevel: 'error', resolve: { alias: { '@shared': join(root, 'src/shared') } } };
const load = async (file) => (await runnerImport(join(root, 'src/shared', file), config)).module;
const [{ COUNTRY_ITEMS, ITEM_COUNTRIES }, { REGIONS }, { artistLookupKey }, { genreLabel }] = await Promise.all(
  ['wikidataCountries.ts', 'regions.ts', 'musicbrainz.ts', 'genreTree.ts'].map(load),
);

/* ───────────── Descarga ───────────── */

const PREFIX = `PREFIX wd: <http://www.wikidata.org/entity/> PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX p: <http://www.wikidata.org/prop/> PREFIX psv: <http://www.wikidata.org/prop/statement/value/> PREFIX wikibase: <http://wikiba.se/ontology#> PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#> PREFIX skos: <http://www.w3.org/2004/02/skos/core#>`;
const values = (ids) => ids.map((id) => `wd:${id}`).join(' ');
/** Países con músicos de sobra ya identificados: en los demás entra también quien solo tiene ficha en Wikidata. */
const CROWDED = 'US GB JP DE FR IT CA SE FI ES NO BE RU NL PL AU BR AT KR CZ IL IN AR CH DK UA HU EE TR GR CN MX IE ID RO SI PT TW ZA'.split(' ');
const SPARSE = values(Object.entries(COUNTRY_ITEMS).filter(([code]) => !CROWDED.includes(code)).flatMap(([, ids]) => ids));
/** Con ficha en MusicBrainz o Spotify, o con canal de YouTube y oficio de músico. */
const MUSICIANS = `{ SELECT DISTINCT ?a WHERE { { ?a wdt:P434 ?m } UNION { ?a wdt:P1902 ?m } UNION { ?a wdt:P2397 ?m . ?a wdt:P106 wd:Q177220 } UNION { ?a wdt:P2397 ?m . ?a wdt:P106 wd:Q639669 } UNION { ?a wdt:P2397 ?m . ?a wdt:P31 wd:Q215380 }
  UNION { VALUES ?z { ${SPARSE} } ?a wdt:P27 ?z . ?a wdt:P106 ?o . ?o wdt:P279* wd:Q639669 } UNION { VALUES ?z { ${SPARSE} } ?a wdt:P495 ?z . ?a wdt:P31 ?t . ?t wdt:P279* wd:Q2088357 } } }`;
const PLACES = `{ SELECT DISTINCT ?p WHERE { ${MUSICIANS} { ?a wdt:P19 ?p } UNION { ?a wdt:P740 ?p } } }`;

/** Territorios que Wikidata sitúa en otro país: Puerto Rico «está en» Estados Unidos. */
const PARENT = {
  PR: 'US', GU: 'US', VI: 'US', AS: 'US', MP: 'US', HK: 'CN', MO: 'CN', GL: 'DK', FO: 'DK', AW: 'NL', CW: 'NL', SX: 'NL', BQ: 'NL',
  GP: 'FR', MQ: 'FR', GF: 'FR', RE: 'FR', YT: 'FR', NC: 'FR', PF: 'FR', WF: 'FR', PM: 'FR', BL: 'FR', MF: 'FR',
  GI: 'GB', BM: 'GB', KY: 'GB', VG: 'GB', TC: 'GB', AI: 'GB', MS: 'GB', FK: 'GB', SH: 'GB', IM: 'GB', JE: 'GB', GG: 'GB', AX: 'FI', CK: 'NZ', NU: 'NZ',
};
const territoryOf = new Map(Object.keys(PARENT).flatMap((code) => (COUNTRY_ITEMS[code] ?? []).map((id) => [id, code])));
const regionOf = new Map(REGIONS.flatMap((r) => r.items.map((id) => [id, r.id])));

/** El idioma en que un artista escribe su nombre, cuando no usa el alfabeto latino. */
const SCRIPTS = {
  JP: 'ja', KR: 'ko', KP: 'ko', CN: 'zh', TW: 'zh', HK: 'zh', MO: 'zh', RU: 'ru', BY: 'ru', KZ: 'ru', KG: 'ru', UZ: 'ru', UA: 'uk', BG: 'bg', RS: 'sr', MK: 'mk', ME: 'sr',
  GR: 'el', CY: 'el', IL: 'he', IR: 'fa', AF: 'fa', TJ: 'ru', TH: 'th', GE: 'ka', AM: 'hy', IN: 'hi', NP: 'ne', BD: 'bn', PK: 'ur', MM: 'my', KH: 'km', LA: 'lo', LK: 'si', ET: 'am', MN: 'mn',
  ...Object.fromEntries('EG DZ MA TN LY SD SA AE QA KW BH OM YE JO LB SY IQ PS MR'.split(' ').map((code) => [code, 'ar'])),
};
const LATIN = ['en', 'mul', 'es', 'pt', 'fr', 'de', 'it'];
const LANGS = [...new Set([...LATIN, ...Object.values(SCRIPTS)])];

const QUERIES = {
  fame: `SELECT ?a ?n WHERE { ${MUSICIANS} ?a wikibase:sitelinks ?n }`,
  type: `SELECT ?a ?t WHERE { ${MUSICIANS} ?a wdt:P31 ?t }`,
  ensembles: `SELECT DISTINCT ?t WHERE { { ?t wdt:P279* wd:Q2088357 } UNION { ?t wdt:P279* wd:Q215380 } }`,
  trades: `SELECT DISTINCT ?t WHERE { VALUES ?r { wd:Q639669 wd:Q36834 wd:Q177220 wd:Q183945 wd:Q130857 } ?t wdt:P279* ?r }`,
  trade: `SELECT ?a ?t WHERE { ${MUSICIANS} ?a wdt:P106 ?t }`,
  genre: `SELECT ?a ?g WHERE { ${MUSICIANS} ?a wdt:P136 ?g }`,
  origin: `SELECT ?a ?k ?p ?c WHERE { ${MUSICIANS} { ?a wdt:P495 ?p . BIND("origin" AS ?k) } UNION { ?a wdt:P27 ?p . BIND("citizen" AS ?k) } UNION { ?a wdt:P19 ?p . BIND("born" AS ?k) OPTIONAL { ?p wdt:P17 ?c } } UNION { ?a wdt:P740 ?p . BIND("formed" AS ?k) OPTIONAL { ?p wdt:P17 ?c } } }`,
  within: `SELECT DISTINCT ?p ?t WHERE { ${PLACES} VALUES ?t { ${values([...territoryOf.keys(), ...regionOf.keys()])} } ?p wdt:P131* ?t }`,
  place: `SELECT ?p ?l WHERE { ${PLACES} ?p rdfs:label ?l . FILTER(LANG(?l) IN ("en", "mul")) }`,
  spot: `SELECT ?p ?g WHERE { ${PLACES} ?p wdt:P625 ?g }`,
  link: `SELECT ?a ?k ?v WHERE { ${MUSICIANS} { ?a wdt:P2397 ?v . BIND("youtube" AS ?k) } UNION { ?a wdt:P1902 ?v . BIND("spotify" AS ?k) } }`,
  year: `SELECT ?a ?k ?y WHERE { ${MUSICIANS} { ?a wdt:P569 ?v . BIND("born" AS ?k) } UNION { ?a wdt:P571 ?v . BIND("formed" AS ?k) } UNION { ?a wdt:P570 ?v . BIND("died" AS ?k) } UNION { ?a wdt:P576 ?v . BIND("ended" AS ?k) } BIND(YEAR(?v) AS ?y) }`,
  // «Siglo XX» se guarda como 1901 o 2000: solo valen las fechas con año.
  // La fecha se lee dentro de cada rama: fuera, el servicio oficial recorre todas las fechas de Wikidata.
  vague: `SELECT ?a ?k ?y WHERE { ${MUSICIANS} ${[['P569', 'born'], ['P571', 'formed'], ['P570', 'died'], ['P576', 'ended']].map(([prop, kind]) => `{ ?a p:${prop} ?x . ?x psv:${prop} ?n . ?n wikibase:timePrecision ?s . ?n wikibase:timeValue ?v . BIND("${kind}" AS ?k) }`).join(' UNION ')} FILTER(?s < 9) BIND(YEAR(?v) AS ?y) }`,
  label: `SELECT ?a ?l WHERE { ${MUSICIANS} ?a rdfs:label ?l . FILTER(LANG(?l) IN (${LANGS.map((l) => `"${l}"`).join(', ')})) }`,
  names: `SELECT DISTINCT ?a (STR(?l) AS ?n) WHERE { ${MUSICIANS} { ?a rdfs:label ?l } UNION { ?a skos:altLabel ?l } }`,
};

/** El servicio oficial empieza por las regiones y no termina: hay que decirle que suba desde cada lugar. */
const OFFICIAL = {
  within: `SELECT DISTINCT ?p ?t WHERE { ${PLACES} ?p wdt:P131* ?t . <http://www.bigdata.com/queryHints#Prior> <http://www.bigdata.com/queryHints#gearing> "forward" . FILTER(?t IN (${[...territoryOf.keys(), ...regionOf.keys()].map((q) => `wd:${q}`).join(', ')})) }`,
};

/** Con `--wikidata`, o si el espejo hace esperar, lo que falta se pide por lotes al servicio oficial de Wikidata. */
let official = process.argv.includes('--wikidata');
const folder = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const kept = folder && resolve(folder);
const dir = kept ?? mkdtempSync(join(tmpdir(), 'atlas-artistas-'));
mkdirSync(dir, { recursive: true });

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function idsOf(name, column, wanted = () => true) {
  const ids = new Set();
  let first = true;
  for await (const line of createInterface({ input: createReadStream(await table(name)), crlfDelay: Infinity })) {
    if (first) first = false;
    else {
      const row = line.split('\t');
      if (wanted(row)) ids.add(row[column]?.match(/\/(Q\d+)>$/)?.[1]);
    }
  }
  ids.delete(undefined);
  return [...ids];
}

/** Las filas de un lote. El servicio corta a los 60 s, a veces a mitad de la respuesta: entonces se parte en dos. */
async function batch(query, ids, columns) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://query.wikidata.org/sparql', {
      method: 'POST',
      headers: { 'User-Agent': 'atlas-catalog-builder/1.0', Accept: 'text/tab-separated-values', 'Content-Type': 'application/sparql-query' },
      body: `${PREFIX} ${query(ids)}`,
      signal: AbortSignal.timeout(75_000),
    }).catch((error) => ({ ok: false, status: error.message }));
    const body = res.ok ? await res.text().catch(() => '') : '';
    const lines = body.split(/\r?\n/).slice(1);
    if (res.ok && body.endsWith('\n') && lines.pop() === '' && lines.every((line) => line.startsWith('<') && line.split('\t').length === columns)) return lines;
    const wait = Number(res.headers?.get('retry-after')) || 0;
    if (res.status !== 429 && ids.length > 50) {
      console.log(`  Wikidata no pudo con ${ids.length} de una vez (${res.status}): lo parto en dos`);
      const half = ids.length >> 1;
      await pause(2000);
      return [...await batch(query, ids.slice(0, half), columns), ...await batch(query, ids.slice(half), columns)];
    }
    if (attempt > 6) throw new Error(`Wikidata respondió ${res.status}`);
    await pause(Math.max(wait, 5 * attempt) * 1000);
  }
}

/** La misma tabla, por lotes: los artistas salen de «fame» y los lugares, de «origin». */
async function inBatches(name, file) {
  const places = QUERIES[name].includes(PLACES);
  const ids = places ? await idsOf('origin', 2, ([, kind]) => /born|formed/.test(kind)) : await idsOf('fame', 0);
  const query = (some) => (OFFICIAL[name] ?? QUERIES[name]).replace(places ? PLACES : MUSICIANS, `VALUES ?${places ? 'p' : 'a'} { ${values(some)} }`);
  const columns = QUERIES[name].match(/^SELECT (?:DISTINCT )?(.*?) WHERE/)[1].replace(/\(.*\)/, '?x').split(' ').length;
  const size = places ? 1000 : 4000;
  const rows = ['?'];
  const started = Date.now();
  for (let i = 0; i < ids.length; i += size) {
    rows.push(...await batch(query, ids.slice(i, i + size), columns));
    if ((i / size) % 10 === 9) console.log(`  ${name}: ${Math.round(((i + size) / ids.length) * 100)} % en ${Math.round((Date.now() - started) / 1000)} s`);
    await pause(250);
  }
  writeFileSync(`${file}.parcial`, `${rows.join('\n')}\n`);
  renameSync(`${file}.parcial`, file);
}

async function table(name) {
  const file = join(dir, `${name}.tsv`);
  if (existsSync(file)) return file;
  if (official && name !== 'fame' && (QUERIES[name].includes(PLACES) || QUERIES[name].includes(MUSICIANS))) {
    await inBatches(name, file);
    console.log(`  ${name}: ${(statSync(file).size / 1e6).toFixed(1)} MB`);
    return file;
  }
  for (let attempt = 0, waits = 0; ; ) {
    const res = await fetch('https://qlever.dev/api/wikidata', {
      method: 'POST',
      headers: { 'User-Agent': 'atlas-catalog-builder/1.0', Accept: 'text/tab-separated-values', 'Content-Type': 'application/sparql-query' },
      body: `${PREFIX} ${QUERIES[name]}`,
    }).catch((error) => ({ ok: false, status: error.message }));
    if (res.ok) {
      const text = Buffer.from(await res.arrayBuffer());
      writeFileSync(`${file}.parcial`, text);
      renameSync(`${file}.parcial`, file);
      break;
    }
    // El espejo da un cupo de tiempo por hora y dice cuánto falta para el siguiente: esperar lo que pide no es un fallo.
    const quota = res.status === 429;
    if (quota ? ++waits > 20 : ++attempt > 5) throw new Error(`QLever respondió ${res.status} al pedir «${name}»`);
    const wait = Math.max(Number(res.headers?.get('retry-after')) || 0, quota ? 30 * waits : 4 * attempt);
    if (wait > 60 && name !== 'fame' && QUERIES[name].includes(MUSICIANS)) {
      console.log('  QLever hace esperar: sigo con el servicio oficial de Wikidata');
      official = true;
      return table(name);
    }
    if (wait > 60) console.log(`  QLever pide esperar ${Math.ceil(wait / 60)} min`);
    await pause(wait * 1000 + 1000);
  }
  console.log(`  ${name}: ${(statSync(file).size / 1e6).toFixed(1)} MB`);
  await pause(1200);
  return file;
}

const id = (cell) => cell?.match(/\/(Q\d+)>$/)?.[1];
const text = (cell) => {
  const match = cell?.match(/^"(.*)"(?:@([\w-]+)|\^\^.*)?$/s);
  return { value: (match ? match[1] : cell ?? '').replace(/\\(["\\])/g, '$1'), lang: match?.[2] };
};
async function each(name, row) {
  let first = true;
  for await (const line of createInterface({ input: createReadStream(await table(name)), crlfDelay: Infinity })) {
    if (first) first = false;
    else row(line.split('\t'));
  }
}

/* ───────────── Lectura ───────────── */

console.log(official ? 'Descargando de Wikidata…' : 'Descargando de QLever…');
const people = new Map();
await each('fame', ([a, n]) => people.set(id(a), { fame: Number(n) || 0, types: [], trades: 0, music: 0, genres: new Set(), born: [], codes: new Set(), citizen: new Set(), youtube: new Set(), years: {}, labels: {} }));
const of = (cell) => people.get(id(cell));
const setOf = async (name) => {
  const set = new Set();
  await each(name, ([t]) => set.add(id(t)));
  return set;
};
const ensembles = await setOf('ensembles');
const trades = await setOf('trades');
await each('type', ([a, t]) => of(a)?.types.push(id(t)));
await each('trade', ([a, t]) => {
  const p = of(a);
  if (!p) return;
  p.trades++;
  if (trades.has(id(t))) p.music++;
});
await each('genre', ([a, g]) => id(g) && of(a)?.genres.add(id(g)));
await each('link', ([a, k, v]) => {
  const p = of(a);
  if (!p) return;
  p.streams = true;
  const channel = text(v).value;
  if (text(k).value === 'youtube' && /^UC[\w-]{22}$/.test(channel)) p.youtube.add(channel);
});
await each('year', ([a, k, y]) => {
  const p = of(a);
  const year = parseInt(y.replace(/^"/, ''), 10);
  if (p && year) (p.years[text(k).value] ??= new Set()).add(year);
});
await each('vague', ([a, k, y]) => of(a)?.years[text(k).value]?.delete(parseInt(y.replace(/^"/, ''), 10)));
const territory = new Map();
const region = new Map();
await each('within', ([p, t]) => {
  if (territoryOf.has(id(t))) territory.set(id(p), territoryOf.get(id(t)));
  else region.set(id(p), regionOf.get(id(t)));
});
const placeNames = new Map();
await each('place', ([p, l]) => {
  const { value, lang } = text(l);
  if (lang === 'en' || !placeNames.has(id(p))) placeNames.set(id(p), value);
});
const spots = new Map();
await each('spot', ([p, g]) => {
  const at = g.match(/Point\((-?[\d.]+) (-?[\d.]+)\)/i);
  if (at && !spots.has(id(p))) spots.set(id(p), { lng: Number(at[1]), lat: Number(at[2]) });
});
await each('origin', ([a, k, p, c]) => {
  const artist = of(a);
  if (!artist) return;
  const kind = text(k).value;
  if (kind === 'citizen') {
    const code = ITEM_COUNTRIES.get(id(p));
    if (code) artist.citizen.add(code);
    return;
  }
  const code = territory.get(id(p)) ?? ITEM_COUNTRIES.get(id(c)) ?? ITEM_COUNTRIES.get(id(p));
  if (code) artist.codes.add(code);
  if (kind !== 'origin') artist.born.push(id(p));
});
await each('label', ([a, l]) => {
  const { value, lang } = text(l);
  const artist = of(a);
  if (artist && lang) artist.labels[lang] = value;
});
const words = (name) => artistLookupKey(name).split(' ');
/** El nombre en que coinciden más idiomas (en empate, el inglés): así no se cuela uno estropeado en una sola ficha. */
for (const p of people.values()) {
  const votes = new Map();
  for (const label of LATIN.map((l) => p.labels[l]).filter(Boolean)) {
    const key = artistLookupKey(label);
    votes.set(key, { label: votes.get(key)?.label ?? label, n: (votes.get(key)?.n ?? 0) + 1 });
  }
  p.name = [...votes.values()].sort((a, b) => b.n - a.n)[0]?.label ?? '';
}
/** Cuántos músicos responden por cada nombre: si son varios, el nombre solo no dice quién es. */
const holders = new Map();
await each('names', ([a, n]) => {
  const { value } = text(n);
  const key = artistLookupKey(value);
  if (!key) return;
  // «Ernesto Enrique Cavour Aramayo» publica como «Ernesto Cavour».
  const p = of(a);
  if (p?.types.includes('Q5') && !p.name.includes(',') && !value.includes(',')) {
    const [full, short] = [words(p.name), key.split(' ')];
    if (full.length > 3 && short.length > 1 && short.length < 4 && short.length < (p.short ? words(p.short).length : 4) && short[0] === full[0] && short.every((w) => w.length > 2 && full.includes(w))) p.short = value;
  }
  const who = holders.get(key);
  if (who === undefined) holders.set(key, id(a));
  else if (who !== id(a)) holders.set(key, '*');
});

/* ───────────── Selección ───────────── */

const one = (set) => (set?.size === 1 ? [...set][0] : undefined);
const clean = (name) => name.replace(/[|;\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim();
const byCountry = new Map();
const skipped = { oficio: 0, pais: 0, epoca: 0, nombre: 0 };
for (const [qid, p] of people) {
  const human = p.types.includes('Q5');
  const group = !human && p.types.some((t) => ensembles.has(t));
  const genres = [...p.genres].filter((g) => genreLabel(g));
  // La música tiene que ser lo suyo: ni un poeta con discos de poesía ni un actor que cantó una vez.
  const mainly = p.trades ? p.music / p.trades : genres.length ? 1 : 0;
  if (!(group || (human && mainly >= (genres.length ? 0.25 : p.streams ? 0.4 : 0.6)))) { skipped.oficio++; continue; }
  // Lo mismo que exige la app: un único país de nacimiento o formación. Quien nació en un país y es
  // ciudadano solo de otro (Freddie Mercury y Zanzíbar) no representa a ninguno sin mirarlo mejor.
  let code = one(p.codes);
  const home = [...p.citizen];
  let hint = false;
  if (human && code && home.length && !home.includes(code) && !home.includes(PARENT[code])) code = undefined;
  else if (!p.codes.size) {
    code = one(p.citizen);
    hint = Boolean(code);
  }
  if (!code) { skipped.pais++; continue; }
  // El pasacalle ecuatoriano está anotado como la forma barroca.
  if (code === 'EC' && genres.includes(PASSACAGLIA)) genres.splice(genres.indexOf(PASSACAGLIA), 1);
  const begin = one(human ? p.years.born : p.years.formed);
  const end = one(human ? p.years.died : p.years.ended);
  if ((end && end < FIRST_RECORDINGS) || (human && begin && begin < FIRST_RECORDINGS - 50)) { skipped.epoca++; continue; }
  // «Анна Юрьевна Нетребко» firma sin el patronímico.
  const native = SCRIPTS[code] && p.labels[SCRIPTS[code]]?.replace(/^(\S+) \S+(?:вич|вна|ьич|ична|івна) (\S+)$/u, '$1 $2');
  const name = clean(p.short ?? (p.name || native || ''));
  const key = artistLookupKey(name);
  if (!key || name.length > 80) { skipped.nombre++; continue; }
  const other = native && artistLookupKey(native) !== key ? clean(native) : '';
  const born = p.born.length === 1 ? p.born[0] : undefined;
  const place = born && !ITEM_COUNTRIES.has(born) ? clean(placeNames.get(born) ?? '') : '';
  const zone = region.get(born) ?? '';
  const row = {
    qid, name, other, begin, end, genres, place, zone, born, hint, group, streams: Boolean(p.streams), fame: p.fame,
    shared: holders.get(key) === '*' || Boolean(other && holders.get(artistLookupKey(other)) === '*'),
    youtube: one(p.youtube),
  };
  if (!byCountry.has(code)) byCountry.set(code, []);
  byCountry.get(code).push(row);
}

// Un canal anotado en dos fichas es del grupo y no de su cantante; si no se sabe de cuál, de ninguna.
const channels = new Map();
for (const rows of byCountry.values()) for (const r of rows) if (r.youtube) channels.set(r.youtube, [...(channels.get(r.youtube) ?? []), r]);
for (const rows of channels.values()) {
  const groups = rows.filter((r) => r.group);
  if (rows.length > 1) for (const r of rows) if (groups.length !== 1 || r !== groups[0]) r.youtube = undefined;
}

const worth = (r) => (r.streams ? 6 : 0) + (r.genres.length ? 4 : 0) + (r.hint ? 0 : 1) + Math.min(5, Math.log2(1 + r.fame));
const uses = { genre: new Map(), place: new Map() };
const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
// Los estilos de pocos (manguebeat, champeta) valen más cuanto menos gente los hace: de esos no se deja fuera a nadie.
const everyone = new Map();
for (const rows of byCountry.values()) for (const r of rows) for (const g of r.genres) count(everyone, g);
let total = 0;
const countries = [...byCountry].sort(([a], [b]) => a.localeCompare(b));
for (const entry of countries) {
  const ranked = entry[1].sort((a, b) => worth(b) - worth(a) || Number(a.qid.slice(1)) - Number(b.qid.slice(1)));
  entry[1] = ranked
    .filter((r, i) => i < PER_COUNTRY || (r.streams && r.genres.length) || r.genres.some((g) => everyone.get(g) <= LOCAL_STYLE) || (r.zone && (r.streams || r.genres.length)))
    // Dentro de cada país, del más conocido al menos.
    .sort((a, b) => b.fame - a.fame || Number(a.qid.slice(1)) - Number(b.qid.slice(1)));
  total += entry[1].length;
  for (const r of entry[1]) {
    r.genres.forEach((g) => count(uses.genre, g));
    if (r.place || r.zone) count(uses.place, `${r.place}~${r.zone}`);
  }
}
// Un espejo a medias no debe reemplazar un catálogo bueno.
if (total < 60_000 || countries.length < 190) throw new Error(`Solo salieron ${total} artistas de ${countries.length} países: no se guarda.`);

/* ───────────── Escritura ───────────── */

const common = (map) => [...map].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([key]) => key);
const genres = common(uses.genre);
const places = common(uses.place);
const index = (list) => new Map(list.map((key, i) => [key, i.toString(36)]));
const [genreAt, placeAt] = [index(genres), index(places)];
const year = (y) => (y ? Math.max(0, y - 1800).toString(36) : '');
const lines = [
  `atlas-artistas 1 ${new Date().toISOString().slice(0, 10)} ${total}`,
  genres.map((g) => Number(g.slice(1)).toString(36)).join(','),
  places.map((p) => p.replace(/~$/, '')).join('|'),
];
for (const [code, rows] of countries) {
  lines.push(`#${code}`);
  for (const r of rows) {
    const flags = (r.group ? 1 : 0) + (r.shared ? 2 : 0) + (r.hint ? 4 : 0) + (r.streams ? 8 : 0);
    lines.push([
      r.other ? `${r.name};${r.other}` : r.name, flags.toString(16), year(r.begin), year(r.end), placeAt.get(`${r.place}~${r.zone}`) ?? '',
      r.genres.map((g) => genreAt.get(g)).join(','), Number(r.qid.slice(1)).toString(36), r.youtube?.slice(2) ?? '',
    ].join('|').replace(/\|+$/, ''));
  }
}
const body = `${lines.join('\n')}\n`;
writeFileSync(OUT, body);

// Una línea por ciudad: nombre, país, latitud y longitud en centésimas de grado, y cuántos músicos.
const lights = new Map();
for (const [code, rows] of countries) {
  for (const r of rows) {
    const spot = r.place && spots.get(r.born);
    if (!spot) continue;
    const light = lights.get(r.born) ?? { name: r.place, code, ...spot, n: 0 };
    light.n++;
    lights.set(r.born, light);
  }
}
writeFileSync(LIGHTS, [...lights.values()].sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1))
  .map((l) => `${l.name}|${l.code}|${Math.round(l.lat * 100)}|${Math.round(l.lng * 100)}|${l.n}\n`).join(''));
if (!kept) rmSync(dir, { recursive: true, force: true });

const all = countries.flatMap(([, rows]) => rows);
const share = (test) => `${Math.round((100 * all.filter(test).length) / total)} %`;
console.log(`${total} artistas de ${countries.length} países: ${share((r) => r.genres.length)} con estilo, ${share((r) => r.streams)} en plataformas, ${share((r) => r.youtube)} con canal, ${share((r) => r.shared)} con nombre repetido`);
console.log(`Descartados: ${Object.entries(skipped).map(([why, n]) => `${n} por ${why}`).join(', ')}`);
console.log(`${lights.size} ciudades con su lugar en el mapa`);
console.log(`${(Buffer.byteLength(body) / 1e6).toFixed(1)} MB, ${(gzipSync(body).length / 1e6).toFixed(1)} MB comprimido`);
