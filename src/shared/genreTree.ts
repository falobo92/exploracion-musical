import { GENRE_ROWS } from './genres.generated';
import { normalize } from './text';

/**
 * El árbol de géneros de Wikidata, dentro de la app: de «punk» a «Oi!» y «hardcore punk» sin una
 * consulta más. Así una búsqueda por género encuentra también a quien solo figura en un subgénero.
 */
interface Genre {
  label: string;
  parents: string[];
}

const key = (name: string) => normalize(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Nombres de aquí y de MusicBrainz que Wikidata escribe de otra forma. */
const ALIASES: Record<string, string> = {
  punk: 'Q3071', rock: 'Q11399', tropicalismo: 'Q1413061', tropicalia: 'Q1413061', 'city pop': 'Q11307326', 'ethio jazz': 'Q3591962', 'post punk': 'Q598929', jazz: 'Q8341',
  manguebeat: 'Q1759189', compas: 'Q2726026', ebm: 'Q372103', 'cold wave': 'Q2343562', 'sean nos': 'Q771291', wienerlied: 'Q361164', iskelma: 'Q959583', bard: 'Q4056436',
  'canzone napoletana': 'Q1195630', arabesk: 'Q623824', tishoumaren: 'Q7800608', filmi: 'Q6942022', 'persian classical': 'Q11223087', 'persian pop': 'Q7170257', 'cai luong': 'Q5202988', mpb: 'Q1046768', kompa: 'Q2726026',
  dembow: 'Q16491869', guarania: 'Q3278092', gaita: 'Q535328', champeta: 'Q1061165', currulao: 'Q5794983', corridos: 'Q108665706', plena: 'Q2715398', inuit: 'Q7198347', 'spiritual jazz': 'Q98528204',
  'chicano soul': 'Q4975996', mahraganat: 'Q25230739', benga: 'Q6301761', salegy: 'Q3032090', wassoulou: 'Q7972788', alte: 'Q110592306', gqom: 'Q29973057', zamrock: 'Q145980', sungura: 'Q109538468', baul: 'Q811449',
  funkot: 'Q11332204', opm: 'Q107565104', kundiman: 'Q6444335', dabke: 'Q1156570', shashmaqam: 'Q3091180', twoubadou: 'Q2406900',
};

let tree: { genres: Map<string, Genre>; byName: Map<string, string>; children: Map<string, string[]> } | null = null;

function load() {
  if (tree) return tree;
  const genres = new Map<string, Genre>();
  const byName = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const row of GENRE_ROWS.split('\n')) {
    const [id, label, parents] = row.split('|');
    const qid = `Q${id}`;
    const up = parents ? parents.split(',').map((p) => `Q${p}`) : [];
    genres.set(qid, { label, parents: up });
    // «punk rock», «rock music» y «hip-hop» responden también por «rock» y «hip hop». Manda el más citado.
    for (const name of [key(label), key(label.replace(/ (?:music|genre)$/, ''))]) if (name && !byName.has(name)) byName.set(name, qid);
    for (const parent of up) children.set(parent, [...(children.get(parent) ?? []), qid]);
  }
  for (const [name, qid] of Object.entries(ALIASES)) byName.set(name, qid);
  tree = { genres, byName, children };
  return tree;
}

export const genreId = (tag: string): string | undefined => load().byName.get(key(tag));

export const genreLabel = (id: string): string | undefined => load().genres.get(id)?.label;

/** El género y sus subgéneros, del más cercano al más lejano (y dentro de cada nivel, del más citado al menos). */
export function genreFamily(id: string, max = Infinity): string[] {
  const { children } = load();
  const family = [id];
  const seen = new Set(family);
  for (let i = 0; i < family.length && family.length < max; i++) {
    for (const child of children.get(family[i]) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      family.push(child);
    }
  }
  return family.slice(0, max);
}
