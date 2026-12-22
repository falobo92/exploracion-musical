/**
 * Catálogo propio a partir del volcado público de Discogs (CC0, https://data.discogs.com).
 *
 *   node scripts/build-discogs.mjs <discogs_AAAAMMDD_releases.xml.gz> <salida.sqlite>
 *
 * Se lee en una pasada, sin descomprimirlo en disco. De cada disco se guarda lo que sirve para
 * explorar: artista, título, año, estilos, sello y las canciones cuyo vídeo de YouTube figura en la
 * ficha. Quedan fuera los «varios artistas», recopilaciones, mezclas, piratas y lo que no es música.
 *
 * Discogs dice en qué país se editó un disco, no de dónde es el artista. Eso se deduce del conjunto de sus
 * ediciones originales (véase `homeOf`) y se corrige con los artistas de Wikidata que ya trae la app. Con esos
 * mismos artistas se mide cuánto acierta la deducción en cada país: donde falla a menudo (Holanda, Alemania
 * o Reino Unido reeditaban a medio mundo) el país se guarda solo como probable (`sure` = 0).
 */
import { spawn } from 'node:child_process';
import { readFileSync, rmSync, renameSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const UNKNOWN_ARTISTS = new Set([194, 355, 118760]); // Various, Unknown Artist, No Artist
const MAX_SONGS = 6;
const CHUNK = 8 * 1024 * 1024;
const WORKERS = 6;
const MARK = Buffer.from('<release id="');

/** Nombres de Discogs que no coinciden con los de la app. «Europe» o «Worldwide» no son ningún país. */
const ALIASES = {
  UK: 'GB', US: 'US', 'USA & Canada': '', 'Russia': 'RU', 'South Korea': 'KR', 'North Korea': 'KP', 'Ivory Coast': 'CI', 'Czech Republic': 'CZ',
  'Congo, Democratic Republic of the': 'CD', Zaire: 'CD', 'Congo, Republic of the': 'CG', 'Bosnia & Herzegovina': 'BA', 'Trinidad & Tobago': 'TT',
  'Cape Verde': 'CV', Macedonia: 'MK', 'North Macedonia': 'MK', Burma: 'MM', Swaziland: 'SZ', 'Hong Kong': 'HK', Taiwan: 'TW', Palestine: 'PS', 'East Timor': 'TL',
  'German Democratic Republic (GDR)': 'DE', 'Upper Volta': 'BF', Rhodesia: 'ZW', 'Southern Rhodesia': 'ZW', Dahomey: 'BJ', 'Netherlands Antilles': 'CW',
  'Wallis and Futuna': 'WF', 'Reunion': 'RE', 'Faroe Islands': 'FO', 'Antigua & Barbuda': 'AG', 'Gambia, The': 'GM', 'Bahamas, The': 'BS', Vietnam: 'VN', 'South Vietnam': 'VN',
  Laos: 'LA', Syria: 'SY', Iran: 'IR', Moldova: 'MD', 'Moldova, Republic of': 'MD', Tanzania: 'TZ', Bolivia: 'BO', Venezuela: 'VE', Brunei: 'BN', Turkey: 'TR', Curacao: 'CW', 'Curaçao': 'CW',
  'Sao Tome and Principe': 'ST', Micronesia: 'FM', 'Virgin Islands': 'VI', Macau: 'MO', 'Papua New Guinea': 'PG', Vatican: 'VA', 'Vatican City': 'VA',
};

/* ─────────────── Lectura de cada ficha (en los hilos) ─────────────── */

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const text = (s) => (s.includes('&') ? s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (name ? (ENTITY[name] ?? all) : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec)))) : s).replace(/\s+/g, ' ').trim();
const between = (s, open, close, from = 0) => {
  const a = s.indexOf(open, from);
  if (a < 0) return '';
  const b = s.indexOf(close, a + open.length);
  return b < 0 ? '' : s.slice(a + open.length, b);
};
const all = (s, re) => Array.from(s.matchAll(re), (m) => text(m[1]));
const fold = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** «Juice (12)» y «The Name*» son apaños de Discogs, no parte del nombre. */
const cleanName = (s) => s.replace(/ \(\d+\)$/, '').replace(/\*$/, '').replace(/^(.+), (The|Los|Las|El|La|Les|Die)$/, '$2 $1');
const seconds = (d) => d.split(':').reduce((n, p) => n * 60 + (Number(p) || 0), 0);

function songsOf(xml, artist, title) {
  const videos = between(xml, '<videos>', '</videos>');
  if (!videos) return [];
  const list = between(xml, '<tracklist>', '</tracklist>');
  const tracks = Array.from(list.matchAll(/<track>(?:<position>([^<]*)<\/position>|<position\/>)?<title>([^<]*)<\/title>(?:<duration>([^<]*)<\/duration>)?/g), (m) => ({ title: text(m[2]), seconds: seconds(m[3] ?? '') }))
    .map((t) => ({ ...t, key: ` ${fold(t.title)} ` })).filter((t) => t.key.trim());
  // Los más largos primero: «Love Song (Reprise)» antes que «Love Song».
  const byLength = [...tracks].sort((a, b) => b.key.length - a.key.length);
  const who = ` ${fold(artist)} `;
  const album = ` ${fold(title)} `;
  const used = new Set();
  const out = [];
  for (const m of videos.matchAll(/<video src="[^"]*?(?:v=|youtu\.be\/)([\w-]{11})[^"]*" duration="(\d+)"[^>]*>(?:<title>([^<]*)<\/title>)?/g)) {
    const length = Number(m[2]);
    if (length < 45 || length > 1500) continue;
    const name = ` ${fold(text(m[3] ?? ''))} `;
    // Un tema de una o dos letras («A», «I») coincide con cualquier cosa.
    const hit = byLength.find((t) => t.key.length > 4 && name.includes(t.key) && !used.has(t.key));
    if (!hit) continue;
    // Si el tema se llama como el disco o como el artista, el vídeo puede ser del disco entero.
    if ((hit.key === album || hit.key === who) && tracks.length > 2 && hit.seconds && Math.abs(hit.seconds - length) > 45) continue;
    if (hit.seconds && Math.abs(hit.seconds - length) > 120) continue;
    used.add(hit.key);
    out.push([m[1], length, hit.title.slice(0, 160)]);
    if (out.length >= MAX_SONGS) break;
  }
  return out;
}

function readRelease(xml, countries) {
  const id = parseInt(xml, 10);
  const artists = between(xml, '<artists>', '</artists>');
  const artistId = Number(between(artists, '<id>', '</id>'));
  if (!artistId || UNKNOWN_ARTISTS.has(artistId)) return null;
  const head = xml.slice(0, xml.indexOf('<tracklist>') + 1 || undefined);
  const genres = all(between(head, '<genres>', '</genres>'), /<genre>([^<]*)</g);
  if (genres.includes('Non-Music')) return null;
  const formats = between(head, '<formats>', '</formats>');
  if (/>(?:Unofficial Release|Mixed|Sampler|Transcription)</.test(formats)) return null;
  const again = />(?:Reissue|Repress|Remastered|Compilation|Club Edition)</.test(formats);
  const year = Number(between(head, '<released>', '</released>').slice(0, 4)) || 0;
  const country = countries.get(text(between(head, '<country>', '</country>'))) ?? 0;
  const vote = country && !again ? [artistId, country, year] : null;
  if (formats.includes('>Compilation<')) return { vote };
  const names = Array.from(artists.matchAll(/<artist><id>\d+<\/id><name>([^<]*)<\/name>(?:<anv>[^<]*<\/anv>)?(?:<join>([^<]*)<\/join>)?/g), (m) => cleanName(text(m[1]))).filter((n, i, list) => n && list.indexOf(n) === i);
  const title = text(between(head, '<title>', '</title>', head.indexOf('</artists>'))).slice(0, 200);
  if (!names[0] || !title) return { vote };
  const songs = songsOf(xml, names[0], title);
  if (!songs.length) return { vote };
  const master = Number(xml.match(/<master_id[^>]*>(\d+)</)?.[1]) || 0;
  const label = xml.match(/<label name="([^"]*)"[^>]* id="(\d+)"/);
  const labelName = label ? cleanName(text(label[1])) : '';
  return {
    vote,
    row: [master ? -master : id, id, artistId, names.slice(0, 3).join(', ').slice(0, 160), title, year, again ? 1 : 0, /^not on label/i.test(labelName) ? '' : labelName.slice(0, 120),
      [...new Set([...genres, ...all(between(head, '<styles>', '</styles>'), /<style>([^<]*)</g)])], songs],
  };
}

/* ─────────────── De dónde es cada artista ─────────────── */

/**
 * `votes`: artista, país y año de cada edición original, ya ordenados por artista. Vale el país donde
 * empezó a publicar si además reúne la mitad de sus ediciones (o es claramente el que más).
 */
export function homeOf(editions) {
  const count = new Map();
  let first = 9999;
  for (const [country, year] of editions) {
    count.set(country, (count.get(country) ?? 0) + 1);
    if (year && year < first) first = year;
  }
  const [[top, n], second] = [...count].sort((a, b) => b[1] - a[1]);
  if (n * 2 < editions.length || second?.[1] === n) return 0;
  // Un artista zambiano reeditado en Inglaterra: manda donde salió primero.
  const early = editions.filter(([, y]) => y && y <= first + 3).map(([c]) => c);
  return !early.length || early.includes(top) ? top : 0;
}

const ARTICLES = new Set('the los las el la les le die der das os as o a il i gli y and e dj mc lil'.split(' '));
/** «Juice» lo llevan muchos; con dos palabras o un nombre largo casi siempre es el mismo artista. */
function distinctive(key) {
  const words = key.split(' ').filter((w) => !ARTICLES.has(w));
  const letters = words.join('').length;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(key)) return letters >= 4;
  return words.length > 1 ? letters >= 8 : letters >= 10;
}

/** Nombre → país, de los artistas del catálogo de la app cuyo origen consta y que no tienen tocayo. */
function wikidataHomes() {
  const lines = readFileSync(new URL('../src/renderer/src/data/artists.generated.txt', import.meta.url), 'utf8').split('\n');
  const homes = new Map();
  let code = '';
  for (const line of lines.slice(3)) {
    if (!line) continue;
    if (line[0] === '#' && line.length === 3) { code = line.slice(1); continue; }
    const [names, mark] = line.split('|');
    if (parseInt(mark, 16) & 6) continue; // nombre compartido o solo ciudadanía
    for (const name of names.split(';')) {
      const key = fold(name);
      if (distinctive(key)) homes.set(key, homes.has(key) && homes.get(key) !== code ? '' : code);
    }
  }
  return homes;
}

/** Por encima de esto, el país deducido se da por bueno (y la app dice de dónde sale). */
const SURE = 0.9;
const ENOUGH = 20;

/* ─────────────── Montaje ─────────────── */

async function build(input, output, limit) {
  const started = Date.now();
  const { COUNTRY_ROWS } = await import('../src/renderer/src/data/countries.generated.ts');
  const codes = ['', ...COUNTRY_ROWS.map((r) => r[0] ?? r.code)];
  const countries = new Map();
  for (const row of COUNTRY_ROWS) {
    const values = Array.isArray(row) ? row : Object.values(row);
    for (const v of values) if (typeof v === 'string' && v.length > 3) countries.set(v, codes.indexOf(values[0]));
  }
  for (const [name, code] of Object.entries(ALIASES)) if (codes.includes(code)) countries.set(name, codes.indexOf(code));

  const tmp = `${output}.tmp`;
  rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  db.exec(`PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-600000; PRAGMA temp_store=MEMORY; PRAGMA page_size=8192;
    CREATE TABLE raw(key INTEGER PRIMARY KEY, id INTEGER, artist_id INTEGER, artist TEXT, title TEXT, year INTEGER, again INTEGER, label TEXT, tags TEXT, songs TEXT);`);
  // La edición más antigua da el año, el sello y la ficha; la que más canciones tenga, los vídeos.
  const older = '(excluded.year > 0 AND (raw.year = 0 OR excluded.year < raw.year))';
  const insert = db.prepare(`INSERT INTO raw VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET
    id = CASE WHEN ${older} THEN excluded.id ELSE raw.id END, label = CASE WHEN ${older} THEN excluded.label ELSE raw.label END,
    again = CASE WHEN ${older} THEN excluded.again ELSE raw.again END, year = CASE WHEN ${older} THEN excluded.year ELSE raw.year END,
    songs = CASE WHEN length(excluded.songs) > length(raw.songs) THEN excluded.songs ELSE raw.songs END`);
  const tagIds = new Map();
  const tagId = (name) => tagIds.get(name) ?? (tagIds.set(name, tagIds.size + 1), tagIds.size);

  let votes = new Float64Array(1 << 22);
  let voteCount = 0;
  let seen = 0;
  let kept = 0;
  const vote = (artist, country, year) => {
    if (voteCount === votes.length) { const bigger = new Float64Array(votes.length * 2); bigger.set(votes); votes = bigger; }
    votes[voteCount++] = (artist * 512 + country) * 4096 + year;
  };

  const idle = [];
  let wake = () => {};
  let failed;
  let busy = 0;
  const workers = Array.from({ length: WORKERS }, () => {
    const w = new Worker(new URL(import.meta.url), { workerData: { countries: [...countries] } });
    w.on('message', ({ rows, votes: v, seen: n }) => {
      seen += n;
      for (let i = 0; i < v.length; i += 3) vote(v[i], v[i + 1], v[i + 2]);
      for (const r of rows) {
        kept++;
        insert.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8].map(tagId).join(','), r[9].map((s) => s.join('\t')).join('\n'));
      }
      busy--;
      idle.push(w);
      wake();
    });
    w.on('error', (e) => { failed = e; wake(); });
    idle.push(w);
    return w;
  });
  const send = async (chunk) => {
    while (!idle.length && !failed) await new Promise((r) => { wake = r; });
    if (failed) throw failed;
    busy++;
    const own = Uint8Array.prototype.slice.call(chunk);
    idle.pop().postMessage(own, [own.buffer]);
  };

  db.exec('BEGIN');
  const gz = spawn('gzip', ['-dc', input], { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = new Promise((resolve) => gz.on('close', resolve));
  let parts = [];
  let size = 0;
  let total = 0;
  let last = Date.now();
  for await (const data of gz.stdout) {
    parts.push(data);
    size += data.length;
    total += data.length;
    if (size < CHUNK) continue;
    const joined = Buffer.concat(parts);
    const cut = joined.lastIndexOf(MARK);
    if (cut > 0) {
      await send(joined.subarray(0, cut));
      parts = [Buffer.from(joined.subarray(cut))];
      size = parts[0].length;
    } else parts = [joined];
    if (Date.now() - last > 30_000) {
      last = Date.now();
      console.log(`${Math.round((last - started) / 1000)} s · ${(total / 1e9).toFixed(1)} GB leídos · ${seen} discos · ${kept} con canciones`);
    }
    if (total >= limit) { gz.kill(); break; }
  }
  const code = await closed;
  if (code !== 0 && total < limit) throw new Error(`El archivo está incompleto o dañado (gzip salió con ${code}).`);
  if (size && total < limit) await send(Buffer.concat(parts));
  while (busy && !failed) await new Promise((r) => { wake = r; });
  if (failed) throw failed;
  await Promise.all(workers.map((w) => w.terminate()));
  db.exec('COMMIT');
  console.log(`Leído en ${Math.round((Date.now() - started) / 1000)} s: ${seen} discos, ${kept} con canciones, ${voteCount} ediciones con país`);

  const sorted = votes.subarray(0, voteCount).sort();
  const homes = new Map();
  /** Todas sus ediciones son del mismo país: la deducción es bastante más segura. */
  const loyal = new Set();
  for (let i = 0; i < sorted.length;) {
    const artist = Math.floor(sorted[i] / (512 * 4096));
    const editions = [];
    for (; i < sorted.length && Math.floor(sorted[i] / (512 * 4096)) === artist; i++) {
      const rest = sorted[i] - artist * 512 * 4096;
      editions.push([Math.floor(rest / 4096), rest % 4096]);
    }
    const home = homeOf(editions);
    if (home) homes.set(artist, home);
    if (editions.every(([c]) => c === home)) loyal.add(artist);
  }

  const wiki = wikidataHomes();
  const wikiOf = new Map();
  const marks = new Map();
  for (const r of db.prepare('SELECT artist_id, min(artist) artist FROM raw GROUP BY artist_id').iterate()) {
    const real = wiki.get(fold(r.artist));
    if (!real) continue;
    wikiOf.set(r.artist_id, real);
    const home = homes.get(r.artist_id);
    if (!home) continue;
    const key = `${codes[home]}${loyal.has(r.artist_id) ? '+' : '-'}`;
    const mark = marks.get(key) ?? marks.set(key, [0, 0]).get(key);
    mark[1]++;
    if (real === codes[home]) mark[0]++;
  }
  // Con pocos artistas que comparar no se sabe: se usa el promedio de los países pequeños.
  const few = { '+': [0, 0], '-': [0, 0] };
  for (const [key, [good, n]] of marks) if (n < ENOUGH) { few[key[2]][0] += good; few[key[2]][1] += n; }
  const rate = (code, kind) => {
    const [good, n] = marks.get(code + kind) ?? [0, 0];
    return n >= ENOUGH ? good / n : few[kind][0] / Math.max(1, few[kind][1]);
  };
  const sum = [...marks.values()].reduce(([a, b], [x, y]) => [a + x, b + y], [0, 0]);
  console.log(`País deducido frente a Wikidata: acierta ${(100 * sum[0] / sum[1]).toFixed(1)} % de ${sum[1]}; países con pocos datos ${JSON.stringify(few)}`);
  console.log([...marks].filter(([, [, n]]) => n >= ENOUGH).sort((a, b) => b[1][1] - a[1][1]).map(([k, [g, n]]) => `${k} ${Math.round(100 * g / n)}% de ${n}`).join(' · '));

  // El país probable va en minúsculas: así nunca se mezcla con el comprobado.
  // `dig` guarda, por estilo y país, los discos ya barajados: sacar 50 al azar es leer 50 filas seguidas.
  db.exec(`CREATE TABLE info(name TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE tag(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE disc(id INTEGER PRIMARY KEY, artist TEXT, title TEXT, country TEXT, sure INTEGER, year INTEGER, label TEXT, tags TEXT, songs TEXT);
    CREATE TABLE dig(tag INTEGER, country TEXT, luck INTEGER, disc INTEGER, year INTEGER, PRIMARY KEY(tag, country, luck, disc)) WITHOUT ROWID;`);
  db.exec('BEGIN');
  const putTag = db.prepare('INSERT INTO tag VALUES(?,?)');
  for (const [name, id] of tagIds) putTag.run(id, name);
  const putDisc = db.prepare('INSERT OR IGNORE INTO disc VALUES(?,?,?,?,?,?,?,?,?)');
  db.exec('CREATE TEMP TABLE loose(tag INTEGER, country TEXT, luck INTEGER, disc INTEGER, year INTEGER)');
  const putDig = db.prepare('INSERT INTO loose VALUES(?,?,?,?,?)');
  let discs = 0;
  let placed = 0;
  let guessed = 0;
  for (const r of db.prepare('SELECT * FROM raw').iterate()) {
    const real = wikiOf.get(r.artist_id);
    const country = real ?? codes[homes.get(r.artist_id) ?? 0];
    const sure = Boolean(real) || (country !== '' && rate(country, loyal.has(r.artist_id) ? '+' : '-') >= SURE);
    // De una reedición sin original conocido no se sabe de cuándo es la música.
    const year = r.again ? 0 : r.year;
    putDisc.run(r.id, r.artist, r.title, country || null, sure ? 1 : 0, year || null, r.label || null, r.tags, r.songs);
    discs++;
    if (country && sure) placed++;
    else if (country) guessed++;
    const luck = Math.floor(Math.random() * 0x7fffffff);
    for (const tag of [0, ...r.tags.split(',').filter(Boolean)]) putDig.run(Number(tag), sure ? country : country.toLowerCase(), luck, r.id, year);
  }
  db.exec('INSERT OR IGNORE INTO dig SELECT * FROM loose ORDER BY tag, country, luck, disc; DROP TABLE loose; DROP TABLE raw;');
  db.exec('CREATE INDEX disc_label ON disc(label) WHERE label IS NOT NULL; CREATE INDEX disc_artist ON disc(artist COLLATE NOCASE);');
  const put = db.prepare('INSERT INTO info VALUES(?,?)');
  put.run('version', '2');
  put.run('date', input.match(/(\d{4})(\d{2})(\d{2})_releases/)?.slice(1).join('-') ?? '');
  put.run('source', input.split('/').at(-1));
  put.run('discs', String(discs));
  db.exec('COMMIT; ANALYZE; VACUUM;');
  db.close();
  renameSync(tmp, output);
  console.log(`Listo en ${Math.round((Date.now() - started) / 1000)} s: ${discs} discos, ${placed} con país comprobado y ${guessed} con país probable, ${tagIds.size} estilos, ${(statSync(output).size / 1e6).toFixed(0)} MB`);
}

/* ─────────────── Arranque: al final, con todo ya definido ─────────────── */

if (!isMainThread) {
  const countries = new Map(workerData.countries);
  parentPort.on('message', (chunk) => {
    const parts = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString('utf8').split('<release id="');
    const rows = [];
    const votes = [];
    for (let i = 1; i < parts.length; i++) {
      const r = readRelease(parts[i], countries);
      if (r?.vote) votes.push(...r.vote);
      if (r?.row) rows.push(r.row);
    }
    parentPort.postMessage({ rows, votes, seen: parts.length - 1 });
  });
} else {
  const [, , input, output, limit] = process.argv;
  if (!input || !output) throw new Error('Uso: node scripts/build-discogs.mjs <releases.xml.gz> <salida.sqlite>');
  await build(input, output, Number(limit) || Infinity);
}
