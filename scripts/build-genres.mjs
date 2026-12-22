// Genera src/shared/genres.generated.ts: los géneros musicales de Wikidata con su nombre y de qué
// género son subgénero. Con el árbol en la app, «punk» también encuentra a quien solo figura como
// «Oi!» o «hardcore punk», sin preguntarlo en cada búsqueda. Uso: npm run data:genres
import { writeFileSync } from 'node:fs';

const API = 'https://www.wikidata.org/w/api.php?';
const HEADERS = { 'User-Agent': 'atlas-genre-builder/1.0', Accept: 'application/json' };
const WANTED = 1500;

async function get(params) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(API + new URLSearchParams({ format: 'json', formatversion: '2', ...params }), { headers: HEADERS });
    if (res.ok) return res.json();
    if (attempt === 6) throw new Error(`Wikidata respondió HTTP ${res.status}`);
    const wait = Number(res.headers.get('retry-after')) || 10 * (attempt + 1);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}

const ids = [];
for (let offset = 0; offset < WANTED; offset += 500) {
  const data = await get({ action: 'query', list: 'search', srnamespace: '0', srsort: 'incoming_links_desc', srprop: '', srlimit: '500', sroffset: String(offset), srsearch: 'haswbstatement:P31=Q188451' });
  ids.push(...data.query.search.map((row) => row.title));
}

/** QLever, un espejo público de Wikidata, responde la tabla entera de una vez. */
async function qlever(query) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://qlever.dev/api/wikidata', {
      method: 'POST',
      headers: { ...HEADERS, Accept: 'application/sparql-results+json', 'Content-Type': 'application/sparql-query' },
      body: `PREFIX wd: <http://www.wikidata.org/entity/> PREFIX wdt: <http://www.wikidata.org/prop/direct/> PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#> ${query}`,
    });
    if (res.ok) return (await res.json()).results.bindings.map((row) => Object.fromEntries(Object.entries(row).map(([k, cell]) => [k, cell.type === 'uri' ? cell.value.split('/').pop() : cell.value])));
    if (attempt === 6) throw new Error(`QLever respondió HTTP ${res.status}`);
    // Reparte unos minutos de consulta por hora y dice cuándo volver.
    await new Promise((r) => setTimeout(r, 1000 * (Number(res.headers.get('retry-after')) || 4 * (attempt + 1))));
  }
}

const genres = new Map();
async function read(list) {
  if (!list.length) return;
  const given = `VALUES ?g { ${list.map((id) => `wd:${id}`).join(' ')} }`;
  // Lo que se llama igual en todas partes («punk rock») solo tiene nombre en «mul».
  const names = await qlever(`SELECT ?g ?en ?mul WHERE { ${given} OPTIONAL { ?g rdfs:label ?en . FILTER(LANG(?en) = "en") } OPTIONAL { ?g rdfs:label ?mul . FILTER(LANG(?mul) = "mul") } }`);
  const above = await qlever(`SELECT ?g ?p WHERE { ${given} ?g wdt:P279 ?p }`);
  for (const { g, en, mul } of names) {
    const label = (en ?? mul)?.toLowerCase();
    if (label && !/[|;:\n]/.test(label) && !genres.has(g)) genres.set(g, { label, parents: [] });
  }
  for (const { g, p } of above) genres.get(g)?.parents.push(p);
}
await read(ids);
// «Punk rock» o «metal» no están clasificados como «género musical», pero otros géneros cuelgan de ellos.
for (let round = 0; round < 2; round++) {
  const missing = [...new Set([...genres.values()].flatMap((g) => g.parents))].filter((id) => !genres.has(id));
  ids.push(...missing);
  await read(missing);
}

// Los más citados dejan fuera lo local: champeta, salegy, gaita zuliana. Entran todos los que hagan
// al menos dos músicos con ficha en MusicBrainz, Spotify o YouTube.
const used = await qlever(`SELECT ?g (COUNT(DISTINCT ?a) AS ?n) WHERE { { ?a wdt:P434 ?m } UNION { ?a wdt:P1902 ?m } UNION { ?a wdt:P2397 ?m } ?a wdt:P136 ?g . ?g wdt:P31/wdt:P279* wd:Q188451 } GROUP BY ?g HAVING (COUNT(DISTINCT ?a) > 1) ORDER BY DESC(?n)`);
const local = used.map((row) => row.g).filter((id) => !genres.has(id));
ids.push(...local);
await read(local);

const rows = ids.filter((id) => genres.has(id)).map((id) => {
  const { label, parents } = genres.get(id);
  return [id.slice(1), label, parents.filter((p) => genres.has(p) && p !== id).map((p) => p.slice(1)).join(',')].join('|');
});
writeFileSync(new URL('../src/shared/genres.generated.ts', import.meta.url), `// Generado por scripts/build-genres.mjs a partir de Wikidata (CC0). No editar a mano.
/** Una línea por género: «QID|nombre en inglés|QID de sus géneros padre». Del más citado al menos. */
export const GENRE_ROWS = \`${rows.join('\n').replace(/[`\\$]/g, '\\$&')}\`;
`);
console.log(`${rows.length} géneros`);
