import { genreId } from '@shared/genreTree';
import { beforeRecords, inYears, type Years } from '@shared/searchIntent';
import { normalize } from '@shared/text';
import { isShy, THEMES, type Theme } from '@shared/themes';
import { sentencesOf, type Doc } from '@shared/wikiSongs';
import type { WikiLang } from '@shared/wikiPages';
import { countryByCode } from '@/data/countries';
import type { Criteria } from './discovery';
import { namesCountry, type Interpretation } from './interpret';

/**
 * La premisa de una búsqueda: lo que se pide y ningún catálogo comprueba por sí solo («de películas
 * chilenas», «prohibidas por la dictadura», «que hablen del terremoto»). Aquí se decide, con el texto de
 * una fuente delante, si algo la cumple entera. No hay casos especiales por tema: solo palabras, lugares,
 * épocas y la relación entre ellos.
 */
export interface Premise {
  /** La frase tal como se pidió. */
  text: string;
  /** Lo que debe demostrar cada canción, en palabras normalizadas. */
  terms: string[];
  /** Las mismas palabras con sus tildes: «zampoña» no se encuentra como «zampona». */
  typed: Record<string, string>;
  /** Países que califican a lo pedido: «películas *chilenas*», no necesariamente artistas chilenos. */
  places: string[];
  /** El lugar es de la canción y no de lo que la acompaña: «canciones *chilenas* de películas». */
  artistPlaces: string[];
  genres: string[];
  years?: Years;
  /** De eso debe tratar la canción. */
  topical: boolean;
  /** La condición es de quien toca («bandas de…», «rock de Medellín»): vale cualquier canción suya. */
  ofArtist: boolean;
  /** Solo de quien toca: la lista de temas de otra cosa no sirve. */
  onlyArtist: boolean;
  /** El nombre que podría ser: «Los Prisioneros» en «canciones de Los Prisioneros». */
  name: string;
  /** La frase nombra canciones («canciones de…»), así que lo demás las describe. */
  headed: boolean;
}

const SONG_NOUN = /^(?:(?:la |las |los |unas? )?(?:mejores |buenas )?(?:canciones|cancion|musica|temas?|songs?|music|tracks|discografia|exitos|hits)(?: (?:de|del|by|from|of))?)\s+/;
const ARTIST_NOUN = /\b(?:bandas?|grupos?|artistas?|cantantes?|cantautor(?:es|as?)?|musicos?|musicas|duos?|trios?|orquestas?|solistas?|raper[oa]s?|compositor(?:es|as?)?|mujeres|bands?|artists?|singers?|musicians?|groups?|women|female)\b/;
/** Sinónimos de «canción» y formas de publicarla: no distinguen una de otra. */
const EMPTY_TERMS = new Set(['soundtrack', 'soundtracks', 'banda', 'sonora', 'sonoras', 'bso', 'ost', 'grabaciones']);

/**
 * Las mismas palabras en los idiomas en que se leen las fuentes. Es vocabulario general, no una lista de
 * búsquedas: lo que no esté aquí se busca y se comprueba con la palabra que escribiste.
 */
const SAME = `
pelicula, film, cinta, largometraje, cine | film, movie
documental | documentary
serie | series, television series
telenovela, teleserie | soap opera, telenovela
videojuego | video game, videogame
comercial, anuncio, publicidad | advertisement, commercial
libro, novela | book, novel
poema, poesia | poem, poetry
teatro | theatre, theater
programa | show
dictadura, regimen militar, junta militar, gobierno militar | dictatorship, military regime, military junta
prohibida, censurada, vetada | banned, censored, forbidden
protesta | protest
guerra | war
revolucion | revolution
huelga | strike
lluvia | rain
mar, oceano | sea, ocean
terremoto, sismo | earthquake
luna | moon
noche | night
tren, ferrocarril | train, railway
ciudad | city
muerte | death
amor | love
trabajo | work
minero, mineria | miner, mining
exilio | exile
migracion, inmigrante, migrante | immigration, migration, immigrant
himno | anthem, hymn
futbol | football, soccer
navidad, navideno, villancico | christmas, carol
infantil, nino | children, nursery
boda | wedding
mujer, femenina | female, women, woman
hermano, hermana | brother, sister, sibling
familia | family
feminista, feminismo | feminist, feminism, riot grrrl
ganadora, gano, vencedora | winner, winning, won
premio | award, prize
version, versionada, adaptacion | version, cover, adaptation
samplea, sampleo | sample, sampled
disco, album | album
espacio, espacial, astronauta | space, astronaut
indigena | indigenous
espanol, castellano | spanish
ingles | english`.trim().split('\n').map((row) => { const [es, en] = row.split('|').map((side) => side.split(',').map((w) => w.trim())); return { es, en }; });

/** «chilenas» y «Chile», «prohibidas» y «prohibió»: la misma raíz. Con palabras cortas, solo el plural. */
export function kin(a: string, b: string): boolean {
  const single = (w: string) => (w.length > 3 ? w.replace(/(?:es|s)$/, '') : w);
  if (a === b || single(a) === single(b)) return true;
  let shared = 0;
  while (shared < a.length && a[shared] === b[shared]) shared++;
  return shared >= 5 && a.length - shared <= 3 && b.length - shared <= 3;
}

/** Las formas en que una fuente puede decir esa palabra, en cualquiera de sus idiomas. */
export function formsOf(term: string): string[] {
  const group = groupOf(term);
  if (group) return [...new Set([term, ...group.es, ...group.en])];
  // De un tema, solo lo que dice lo mismo: su raíz y su nombre en inglés. Lo vecino se busca, pero no demuestra.
  const theme = themeOf(term);
  return theme ? [...new Set([term, ...theme.es.filter((f) => kin(f.split(' ')[0], theme.es[0].split(' ')[0]) || theme.es.indexOf(f) === 0), ...theme.en.slice(0, 2).filter((f) => !isShy(f))])] : [term];
}
const themeOf = (term: string): Theme | undefined => THEMES.find((t) => [...t.es, ...t.en].includes(term));
const groupOf = (term: string) => SAME.find((g) => [...g.es, ...g.en].some((w) => !w.includes(' ') && kin(w, term)));
/** La palabra con que se busca en ese idioma. */
export function wordIn(term: string, lang: WikiLang): string {
  const group = groupOf(term);
  if (!group && lang === 'en') return themeOf(term)?.en[0] ?? term;
  if (!group || (lang !== 'es' && lang !== 'en')) return term;
  return group[lang].some((w) => kin(w, term)) ? term : group[lang][0];
}

const wordsOf = (text: string): string[] => normalize(text).match(/[\p{L}\p{N}]+/gu) ?? [];
function hasTerm(text: string, term: string): boolean {
  const words = wordsOf(text);
  const flat = ` ${words.join(' ')} `;
  return formsOf(term).some((form) => (form.includes(' ') ? flat.includes(` ${form}`) : words.some((w) => kin(form, w))));
}

/** Lo que hay que demostrar, o `null` si todo lo pedido ya lo comprueban los catálogos. */
export function premiseOf(criteria: Criteria, interp: Interpretation | null): Premise | null {
  if (!interp) return null;
  const phrase = normalize(interp.said ?? interp.text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const terms = [...new Set([...interp.open, ...interp.instruments.map(normalize), ...(interp.language ? [normalize(interp.language)] : [])])].filter((t) => !EMPTY_TERMS.has(t));
  const years = interp.intent?.released ?? interp.intent?.formed;
  // «Música chilena del siglo XIX»: ningún catálogo de discos fecha una canción de entonces.
  if (!terms.length && !beforeRecords(years)) return null;
  // Un subgénero con nombre propio («cumbia villera», «zamrock») es un estilo: lo comprueban los catálogos.
  if (genreId(phrase) || genreId(phrase.replace(SONG_NOUN, ''))) return null;
  const headed = SONG_NOUN.test(phrase) || /\b(?:canciones|cancion|temas|songs?|musica|soundtracks?|banda sonora)\b/.test(phrase);
  const decade = Number(criteria.decade || interp.decade);
  const places = interp.places.length ? interp.places : criteria.countryCode && !interp.free ? [criteria.countryCode.toUpperCase()] : [];
  const onlyArtist = ARTIST_NOUN.test(phrase) && !/\bbandas? sonoras?\b/.test(phrase);
  const said = (interp.said ?? interp.text).trim();
  const asked = interp.topical ? places.filter((c) => !terms.some((t) => namesCountry(t, [c]))) : places;
  // «Canciones chilenas de películas»: el gentilicio pegado a la canción o al estilo habla de quien la hace.
  const words = phrase.split(' ');
  const at = words.findIndex((w) => asked.length > 0 && namesCountry(w, asked));
  const first = words.findIndex((w) => terms.some((t) => kin(t, w)));
  const ofSong = at > 0 && at < first && (/^(?:canciones|cancion|musica|temas?|songs?|music)$/.test(words[at - 1]) || interp.topical || (interp.genres?.length ?? 0) > 0);
  return {
    text: said,
    terms,
    typed: Object.fromEntries([...said.matchAll(/[\p{L}\p{N}]+/gu), ...interp.instruments.map((i) => [i]), ...(interp.language ? [[interp.language]] : [])].map(([w]) => [normalize(w), w.toLowerCase()]).filter(([key]) => terms.includes(key))),
    places: ofSong && !onlyArtist ? [] : asked,
    artistPlaces: ofSong && !onlyArtist ? asked : [],
    genres: interp.genres ?? [],
    years: years ?? (decade ? { from: decade, to: decade + 9 } : undefined),
    topical: Boolean(interp.topical),
    // Que alguien cante en quechua o toque la zampoña no dice que esta canción lo haga.
    ofArtist: onlyArtist || (!headed && !interp.instruments.length && !interp.language),
    onlyArtist,
    name: said.replace(/^\s*(?:(?:las?|los|unas?)\s+)?(?:mejores\s+)?(?:canci(?:ones|[oó]n)|m[uú]sica|temas?|songs?|music|tracks|discograf[ií]a|[eé]xitos|hits)\s+(?:(?:de|del|by|from|of)\s+)?/i, '').replace(/^["«“']|["»”']$/g, '').trim(),
    headed,
  };
}

/* ───────── ¿Lo cumple? ───────── */

/** Cómo se sabe que algo cumple la premisa, con las palabras de la fuente. */
export interface Proof {
  how: 'category' | 'text';
  /** El nombre de la categoría o la frase del artículo. */
  quote: string;
}

const MONTHS = /\b(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/g;
const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'en', 'por', 'para', 'y', 'e', 'a', 'al', 'con', 'sobre', 'the', 'of', 'in', 'by', 'about', 'from', 'and', 'on', 'to', 'do', 'da', 'dos', 'das', 'em', 'ano', 'anos', 'decada', 'siglo', 'xx', 'xxi', 's', 'un', 'una', 'que']);
/** Palabras que cambian la relación: «ambientadas en Chile» no es «chilenas». */
const OTHER_RELATION = /\b(?:ambientad|basad|rodad|filmad|grabad|inspirad|sobre|acerca|perdid|censurad|prohibid|presentad|nominad|protagonizad|doblad|set in|shot in|filmed in|based|about|remake|lost|banned|submissions|relacionad|empresa|personaje|actor|actri|director|productor|critic|festival|premio|list|anexo|wikiproyecto|plantilla|stub|esbozo|fictional|ficticio)/;
const MADE_IN = /\b(?:desarrollad|producid|cread|hech|realizad|publicad|developed|made|produced)\w*\s+(?:en|in)\s+/;
const SONG_IN = /\b(?:cancion(?:es)?|sencillos?|temas?|songs?|singles?|himnos?|anthems?|cancoes|villancicos)\b/;
const SONG_WORD = /^(?:canciones?|sencillos?|temas?|songs?|singles?|cancoes)$/;

/** «de Chile», «chilenas» o «desarrollados en Japón»; no «en Chile» ni «de Santiago de Chile». */
function placeFits(norm: string, places: string[], raw = ''): boolean {
  if (!places.length) return true;
  if (!namesCountry(norm, places)) return false;
  return places.some((code) => {
    const names = [countryByCode(code)?.name, countryByCode(code)?.nameEn].flatMap((n) => (n ? [normalize(n)] : []));
    const byName = names.find((n) => ` ${norm} `.includes(` ${n} `));
    // Sin el nombre del país, lo que lo nombra es el gentilicio.
    if (!byName) return namesCountry(norm, [code]);
    // «Videojuegos de Japan Studio»: ahí el país es parte de otro nombre.
    if (new RegExp(`(?<![\\p{L}])${byName}(?![\\p{L}])\\s+\\p{Lu}`, 'u').test(raw.normalize('NFD').replace(/\p{M}/gu, '').replace(new RegExp(byName, 'giu'), byName))) return false;
    const before = norm.slice(0, ` ${norm} `.indexOf(` ${byName} `)).trimEnd();
    return MADE_IN.test(`${before} `) || !before || /(?:^|\s)(?:de|del|do|da|dos|of|from)(?: la| el| los| las| the)?$/.test(before);
  });
}

/**
 * ¿La categoría dice justo lo pedido? «Películas de Chile de 2005» sí; «Películas ambientadas en Chile»,
 * «Actores de películas de Chile» o «Películas de Chile basadas en…», no.
 */
export function categoryFits(category: string, premise: Premise, lang: WikiLang): boolean {
  const norm = normalize(category.replace(/^(?:categor[ií]a|category|categoria)\s*:\s*/i, '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!norm || !premise.terms.every((t) => hasTerm(norm, t))) return false;
  if (!placeFits(norm, premise.places, category)) return false;
  const asked = normalize(premise.text);
  // Una palabra que cambia la relación solo vale si se pidió: «canciones prohibidas», «sobre la lluvia».
  for (const [word] of norm.matchAll(new RegExp(OTHER_RELATION.source, 'g'))) {
    const topical = premise.topical && /^(?:sobre|about|acerca|inspirad)/.test(word);
    if (!topical && !asked.includes(word.slice(0, 6)) && !premise.terms.some((t) => formsOf(t).some((f) => f.startsWith(word.slice(0, 6))))) return false;
  }
  // Lo pedido debe ser de lo que trata la categoría y no un complemento: «Actrices de videojuegos» es de actrices.
  const words = norm.split(' ').filter((w) => !SMALL.has(w) && !/^\d/.test(w));
  const isTerm = (w: string) => premise.terms.some((t) => formsOf(t).some((f) => kin(f.split(' ')[0], w)));
  const isPlace = (w: string) => premise.places.length > 0 && namesCountry(w, premise.places);
  const isHead = (w: string) => isTerm(w) || SONG_WORD.test(w) || (premise.ofArtist && (ARTIST_NOUN.test(w) || premise.genres.some((g) => kin(normalize(g).split(' ')[0], w))));
  // «Mr. Rain songs» son las de un artista; de la lluvia tratan las «songs about rain».
  if (premise.topical && !(words.some((w) => SONG_WORD.test(w)) && /\b(?:sobre|about|acerca de)\b/.test(norm))) return false;
  if (lang === 'en') {
    const core = norm.split(/ (?:of|by|in|from|about|with) /)[0].split(' ').filter((w) => !/^\d/.test(w));
    return isHead(core.at(-1) ?? '') || isTerm(core.at(-1) ?? '');
  }
  return isHead(words.find((w) => !isPlace(w)) ?? '');
}

const TOPIC_VERB = /^(?:trata|tratan|habla|hablan|narra|narran|cuenta|relata|describe|describen|inspirad\w+|dedicad\w+|homenaje|tributo|sobre|tema|about|tells|describes|tribute|inspired|refers?|alude|aludiendo|alusion|evoca|metafora|denuncia|recuerda|conmemora)$/;
const DENIED = /\b(?:no|nunca|jamas|not|never|tampoco)\b(?:\s+\S+){0,3}$/;
/** Lo que hizo otro con ella no es la canción de la que habla la fuente. */
const SOMEONE_ELSES = /\b(?:cover(?:ed)?|versionad\w+|version de|su version|remix|re recorded|regrabad\w+)\b/;
/** Entre la canción, la condición y el lugar no puede haber media historia. */
const MOST_APART = 14;

/** La frase con la canción de la que se habla marcada y los demás títulos fuera: que algo se llame «Película» no la une a ninguna. */
function marked(sentence: string, name: string): string {
  const own = normalize(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return sentence
    .replace(/«([^»]*)»|“([^”]*)”|"([^"]*)"/g, (_, a, b, c) => (own && normalize(a ?? b ?? c ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === own ? ' titulo0 ' : ' otro0 '))
    .replaceAll(name || '\0', ' titulo0 ');
}

/**
 * ¿La frase dice eso de la canción? Pide que la condición entera esté junta, que hable de la canción y no de
 * otra cosa, y que no lo niegue. Compartir palabras no basta.
 */
export function sentenceFits(sentence: string, premise: Premise, of: 'song' | 'title' | 'artist', name = ''): boolean {
  if (!premise.terms.length) return false;
  const words = normalize(marked(sentence, name)).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ');
  const flat = ` ${words.join(' ')} `;
  const spots: number[] = [];
  for (const term of premise.terms) {
    const forms = formsOf(term);
    let at = words.findIndex((w) => forms.some((f) => !f.includes(' ') && kin(f, w)));
    if (at < 0) {
      const phrase = forms.find((f) => f.includes(' ') && flat.includes(` ${f}`));
      if (!phrase) return false;
      at = flat.slice(0, flat.indexOf(` ${phrase}`)).trim().split(' ').filter(Boolean).length;
    }
    spots.push(at);
  }
  const low = Math.min(...spots);
  const high = Math.max(...spots);
  if (high - low > 8) return false;
  // «Película chilena»: el lugar va pegado a lo que califica.
  if (premise.places.length && of !== 'artist') {
    if (!namesCountry(words.slice(Math.max(0, low - 4), high + 6).join(' '), premise.places)) return false;
  }
  if (premise.topical && !words.slice(Math.max(0, low - 6), low).some((w) => TOPIC_VERB.test(w))) return false;
  if (DENIED.test(words.slice(0, low).join(' '))) return false;
  if (of === 'artist') return true;
  if (SOMEONE_ELSES.test(flat) && !premise.terms.some((t) => SOMEONE_ELSES.test(formsOf(t).join(' ')))) return false;
  // La canción, cerca y antes de la condición (o a la vuelta: «…fue prohibida la canción «X»»).
  const before = words.slice(Math.max(0, low - MOST_APART), low).join(' ');
  const after = /^(?:fue|fueron|se|was|were|han|ha)$/.test(words[low - 1] ?? '') ? words.slice(low, low + 10).join(' ') : '';
  const clause = `${before} | ${after}`;
  // «Canciones de protesta»: es de esa clase si la fuente la llama así, no si sonó en una protesta.
  if (premise.headed && !premise.topical && premise.terms.length === 1 && !premise.places.length && !SONG_IN.test(words.slice(Math.max(0, low - 4), high + 3).join(' '))) return false;
  if (of === 'title') return clause.includes('titulo0') && SONG_IN.test(words.slice(Math.max(0, low - MOST_APART), high + 8).join(' '));
  return clause.includes('titulo0') || /\b(?:la|esta|the|this) (?:cancion|song|single|letra)\b|\b(?:el|este) (?:tema|sencillo|himno|bolero|tango)\b|\b(?:su|the) (?:letra|lyrics)\b/.test(clause) ||
    // «Fue censurada durante la dictadura»: el sujeto es el del artículo.
    /^(?:fue|es|era|formo|aparece|aparecio|se|forma|sono|it|was|is|banned|censurad\w*|prohibid\w*|incluid\w*|utilizad\w*|trata|habla)$/.test(words[0]);
}

/** «X es una película chilena de 2003…»: lo que el artículo dice que es su tema. */
function definition(doc: Doc, premise: Premise): string | null {
  const first = sentencesOf(doc.lead).slice(0, 2);
  for (const s of first) {
    const norm = normalize(s).replace(MONTHS, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const is = /\b(?:es|fue|son|fueron|is|was|are|were)\s+(?:un|una|uno|unas|unos|el|la|los|las|a|an|the)?\s*/.exec(norm);
    if (!is) continue;
    const words = norm.slice(is.index + is[0].length).split(' ').slice(0, 14);
    // Hasta el primer «de»: «un actor de películas chilenas» es un actor.
    const stop = words.findIndex((w) => /^(?:de|del|of|en|in|por|by|que|basad\w*|based)$/.test(w));
    const head = stop < 0 ? words : words.slice(0, Math.max(stop, 1));
    const main = premise.terms.filter((t) => hasTerm(head.join(' '), t));
    if (!main.length) continue;
    const said = words.join(' ');
    if (!premise.terms.every((t) => hasTerm(said, t))) continue;
    const local = head.concat(stop >= 0 ? words.slice(stop, stop + 4) : []).join(' ');
    if (premise.places.length && !placeFits(local, premise.places) && !(namesCountry(head.join(' '), premise.places))) continue;
    return s;
  }
  return null;
}

/** ¿El tema del artículo cumple la premisa? Con la categoría o la frase que lo dice. */
export function docFits(doc: Doc, premise: Premise, lang: WikiLang): Proof | null {
  // «Canciones de Lluvia» puede ser la lista de una cantante que se llama así.
  const byName = doc.kind === 'song' && premise.terms.length > 0 && premise.terms.every((t) => hasTerm(doc.artist, t));
  const category = byName ? undefined : doc.categories.find((c) => categoryFits(c, premise, lang)
    // Una canción cumple por ser de esas canciones, no por estar junto al tema: «Protestas de 2019» no la hace de protesta.
    && (doc.kind !== 'song' || !premise.headed || SONG_IN.test(normalize(c)))
    && (doc.kind !== 'artist' || !premise.genres.length || premise.genres.some((g) => hasTerm(`${doc.description} ${doc.lead} ${doc.categories.join(' ')}`, normalize(g)))));
  const proof: Proof | null = category ? { how: 'category', quote: category } : fromText(doc, premise);
  if (!proof) return null;
  return proof;
}

function fromText(doc: Doc, premise: Premise): Proof | null {
  if (doc.kind === 'song') {
    if (!premise.terms.length) {
      // «Es una canción chilena de 1879»: basta que el artículo la presente así; la fecha se mira aparte.
      const s = sentencesOf(doc.lead)[0] ?? '';
      const norm = normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const is = /\b(?:es|fue|is|was)\b/.exec(norm);
      return is && placeFits(norm.slice(is.index).split(' ').slice(0, 14).join(' '), premise.places) ? { how: 'text', quote: s } : null;
    }
    for (const s of sentencesOf(plain(doc))) if (s.length < 600 && sentenceFits(s, premise, 'song', doc.name)) return { how: 'text', quote: s };
    return null;
  }
  if (doc.kind === 'artist') {
    if (!premise.ofArtist) return null;
    const about = [doc.description, ...sentencesOf(doc.lead)];
    if (premise.places.length && !namesCountry(`${doc.description} ${doc.lead.slice(0, 500)} ${doc.categories.join(' ')}`, premise.places)) return null;
    if (premise.genres.length && !premise.genres.some((g) => hasTerm(`${doc.description} ${doc.lead} ${doc.categories.join(' ')}`, normalize(g)))) return null;
    const s = about.find((line) => sentenceFits(line, premise, 'artist', doc.name));
    return s ? { how: 'text', quote: s } : null;
  }
  if (premise.topical || premise.onlyArtist) return null;
  const s = definition(doc, premise);
  return s ? { how: 'text', quote: s } : null;
}

const plain = (doc: Doc): string => `${doc.lead}\n${doc.text.split(/^==/m).slice(1).join('\n').replace(/\{\{[^{}]*\}\}/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'''/g, '').replace(/''([^'\n]{1,90})''/g, '«$1»').replace(/'{2,}/g, '').replace(/^\s*[|!{].*$/gm, '').replace(/^[*#:;\s]+/gm, '')}`;

/** Los años que el artículo da a su tema: sus categorías («de 1995») y su definición. */
export function yearsOf(doc: Doc): number[] {
  const text = [...doc.categories.filter((c) => /\d{4}/.test(c) && !/nacid|fallecid|births|deaths|establecid/i.test(c)), doc.description, sentencesOf(doc.lead)[0] ?? ''].join(' ');
  return [...new Set([...text.matchAll(/\b(1[1-9]\d\d|20\d\d)\b/g)].map((m) => Number(m[1])))];
}
/** Los años en que consta que se compuso o publicó. La vida del autor o la época de la que habla no cuentan. */
export function songYears(doc: Doc): number[] {
  const text = [
    ...doc.categories.filter((c) => SONG_IN.test(normalize(c)) || /^(?:obras|composiciones|compositions)\b/i.test(c) || /\bcompositions$/i.test(c)),
    ...[doc.description, ...sentencesOf(doc.lead).slice(0, 5)].flatMap((s) => {
      const said = normalize(s.replace(/\([^)]*\)/g, ' '));
      return [
        ...said.matchAll(/\b(?:compuest|escrit|publicad|estrenad|cread|grabad|registrad|written|composed|published|premiered|copyrighted|released)\w*[^.;]{0,50}?\b(1[1-9]\d\d|20\d\d)\b/g),
        ...said.matchAll(/\b(?:cancion|himno|vals|tonada|song|carol|hymn|anthem|villancico|marcha)\b(?: \p{L}+){0,3} (?:de|del|from) (1[1-9]\d\d|20\d\d)\b/gu),
        ...said.matchAll(/\b(1[1-9]\d\d)\b (?:\p{L}+ ){0,3}(?:song|carol|hymn|anthem)\b/gu),
      ].map((m) => m[1]);
    }),
  ].join(' ');
  return [...new Set([...text.matchAll(/\b(1[1-9]\d\d|20\d\d)\b/g)].map((m) => Number(m[1])))];
}
export const docInYears = (doc: Doc, years: Years): boolean => yearsOf(doc).some((y) => inYears(String(y), years));
