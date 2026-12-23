import type { Lead } from '@shared/aiTasks';
import type { AtlasBridge } from '@shared/bridge';
import { plausibleTags } from '@shared/genreEra';
import { centuryName, inYears } from '@shared/searchIntent';
import { normalize, shuffle } from '@shared/text';
import { bestRecording, leadArtist, sameArtist, songKey, titleKey } from '@shared/trackMatch';
import type { Evidence, EvidenceSource, Popularity, Track } from '@shared/types';
import { readDoc, sentencesOf, songArtist, songsIn, songSentences, type Doc } from '@shared/wikiSongs';
import { wikiUrl, type WikiDoc, type WikiLang, type WikiPageQuery } from '@shared/wikiPages';
import { countryByCode } from '@/data/countries';
import { applyPopularity, artistKeyOf } from './discovery';
import { chooseTrackIdentity, identifyArtists, identityKey, identityUrl } from './identity';
import type { LeftOut, WhyOut } from './leftOut';
import { categoryFits, docFits, docInYears, sentenceFits, songYears, wordIn, type Premise, type Proof } from './premise';
import { isSingleTrack, looksLikeChannel } from './quality';
import { matchesGenre } from './relevance';

/**
 * Busca canciones por lo que son y no por cómo suenan sus palabras: encuentra aquello que cumple la
 * premisa (obras, hechos, personas), lee qué canciones lo acompañan, exige que una fuente lo diga y solo
 * entonces busca la grabación. Que una canción exista en YouTube Music no demuestra nada.
 */

export interface EvidenceOptions {
  bridge: AtlasBridge;
  premise: Premise;
  count: number;
  popularity: Popularity;
  /** Dónde mirar, según tu IA. No prueba nada: sus canciones pasan por las mismas fuentes. */
  leads?: () => Promise<Lead[]>;
  /** Segunda lectura de las frases citadas: devuelve las que no dicen lo pedido. Solo puede quitar. */
  judge?: (items: Array<{ song: string; quote: string }>) => Promise<Set<number>>;
  /** Países de los que pueden ser los artistas, si se eligieron aparte de la premisa. */
  artistsFrom?: string[];
  exclude?: (t: Track) => boolean;
  /** Otra selección: cambia el orden en que se recorren las fuentes. */
  variant?: number;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  onPartial?: (tracks: Track[]) => void;
}

export interface EvidenceResult {
  tracks: Track[];
  leftOut: LeftOut[];
  /** Los artículos en que se apoya la lista. */
  sources: string[];
  method: string;
  /** Ninguna fuente contestó: no es que no haya canciones. */
  unreachable: boolean;
  /** YouTube Music no contestó: hay canciones demostradas cuya grabación no se pudo buscar. */
  unsearched: number;
}

/** Una canción que una fuente une con lo pedido, todavía sin grabación. */
interface Found {
  artist: string;
  /** Vacío: vale cualquier canción del artista. */
  title: string;
  either?: boolean;
  claim: string;
  context?: string;
  sources: EvidenceSource[];
  /** De qué artículo sale, para repartir. */
  from: string;
  quote: string;
  /** El artículo ya demuestra la época. */
  dated: boolean;
  /** El artículo ya demuestra el estilo. */
  styled: boolean;
  /** La prueba es una frase y no una categoría ni una lista de canciones: se puede leer mal. */
  phrase?: boolean;
  /** El nombre se leyó en medio de un texto: si no aparece la grabación, quizá se leyó mal. */
  loose?: boolean;
  /** La fuente habla de la obra: vale la grabación de cualquier intérprete. */
  work?: boolean;
}

const LANG_NAME: Partial<Record<WikiLang, string>> = { en: ' en inglés', pt: ' en portugués', fr: ' en francés', it: ' en italiano', de: ' en alemán' };
const wikiName = (lang: WikiLang) => `Wikipedia${LANG_NAME[lang] ?? ''}`;
const MUSIC: Partial<Record<WikiLang, string>> = {
  es: '("banda sonora" OR canciones OR canción OR "tema musical")',
  en: '(soundtrack OR songs OR "track listing" OR "theme song")',
  pt: '("trilha sonora" OR canções OR canção)',
};
const CATEGORY: Partial<Record<WikiLang, string>> = { es: 'Categoría', en: 'Category', pt: 'Categoria', fr: 'Catégorie', it: 'Categoria', de: 'Kategorie' };
const bare = (category: string) => category.replace(/^[^:]+:\s*/, '');
const clip = (s: string, max = 280) => (s.length > max ? `${s.slice(0, max).replace(/\s+\S*$/, '')}…` : s);
const cleanArtist = (s: string) => s.replace(/,?\s+(?:a\.?k\.?a\.?|cover de|versi[oó]n de)\s.*$/i, '').replace(/\s*\((?:banda|grupo|cantante|m[uú]sic[oa]|band|singer|musician|rapero|d[uú]o)[^)]*\)\s*$/i, '').trim();
const cleanName = (s: string) => s.split(/\s+\/\s+/)[0].replace(/\s*\[[^\]]*\]\s*/g, ' ').replace(/\s*\(\s*\)/g, '').trim();
const sameSong = (a: { artist: string; title: string }, b: { artist: string; title: string }) => sameArtist(a.artist, b.artist) && songKey(a.title) === songKey(b.title);

/** Lo leído en esta sesión: pedir otra selección no vuelve a descargarlo. */
const read = new Map<string, Promise<WikiDoc[]>>();
export const forgetPages = (): void => read.clear();

async function eachOf<T>(items: T[], size: number, work: (item: T) => Promise<void>, stop: () => boolean): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length && !stop()) await work(items[next++]);
  }));
}

/* ───────── Qué dicen las fuentes ───────── */

/** Todo lo que un artículo demuestra sobre canciones concretas. Vacío si solo comparte palabras con lo pedido. */
export function foundIn(raw: WikiDoc, premise: Premise): Found[] {
  if (!raw.text) return [];
  const doc = readDoc(raw.title, raw.text, raw.description);
  const label = `${doc.title}, en ${wikiName(raw.lang)}`;
  const proof = docFits(doc, premise, raw.lang);
  const about = clip(sentencesOf(doc.lead)[0] ?? doc.description, 220);
  // Una canción anterior a los discos tiene autor, y la graba cualquiera.
  const old = !premise.terms.length;
  const when = old && premise.years ? songYears(doc).find((y) => inYears(String(y), premise.years!)) : undefined;
  const dated = old ? when !== undefined : !premise.years || docInYears(doc, premise.years);
  // Sin otra condición que la época, la fecha es la prueba.
  if (old && !dated) return [];
  const styled = !premise.genres.length || (doc.kind !== 'other' && matchesGenre([...doc.categories, doc.description].map(normalize), premise.genres));
  const out: Found[] = [];
  const add = (f: Omit<Found, 'from' | 'dated' | 'styled'>) => {
    const artist = cleanArtist(f.artist);
    const title = cleanName(f.title);
    // Un año o un número no es quien canta.
    if ((artist || f.work) && !/^[\d\s.,/-]+$/.test(artist) && !out.some((o) => o.title === title && o.artist === artist)) out.push({ ...f, artist, title, from: raw.url, dated, styled });
  };
  if (proof) {
    const why = reason(raw, doc, proof, premise);
    if (doc.kind === 'song') {
      const artist = songArtist(doc);
      if ((artist || old) && !premise.onlyArtist) add({ artist, work: old || undefined, title: doc.name, claim: when ? `${why.claim}, y consta el año ${when}` : why.claim, context: about, sources: [{ ...why.source, label }], quote: proof.quote, phrase: proof.how === 'text' });
    } else if (doc.kind === 'artist' && premise.ofArtist) {
      add({ artist: doc.name, title: '', claim: why.claim, context: about, sources: [{ ...why.source, label }], quote: proof.quote, phrase: proof.how === 'text' });
    } else if (!premise.onlyArtist && !premise.topical) {
      for (const s of songsIn(doc)) {
        const place = s.section ? `en su sección «${s.section}»` : 'en su presentación';
        add({
          artist: s.artist, title: s.title, either: s.either, quote: s.quote,
          claim: `«${doc.name}» la nombra ${place}`,
          context: about,
          sources: [
            { label, url: wikiUrl(raw.lang, raw.title, s.section), says: `Nombra la canción ${place}`, quote: clip(s.quote) },
            { ...why.source, label: proof.how === 'category' ? `Categoría «${proof.quote}», en ${wikiName(raw.lang)}` : label },
          ],
        });
      }
    }
  }
  // Una frase que lo dice todo vale aunque el artículo trate de otra cosa.
  if (!premise.onlyArtist) {
    for (const { sentence, section, songs } of songSentences(doc)) {
      // Con varias canciones en la frase no consta de cuál habla.
      if (songs.length !== 1 || !sentenceFits(sentence, premise, 'title', songs[0].title)) continue;
      for (const s of songs) {
        add({
          artist: s.artist, title: s.title, quote: sentence, context: about, phrase: true, loose: true,
          claim: `Lo dice el artículo «${doc.name}»`,
          sources: [{ label, url: wikiUrl(raw.lang, raw.title, section), says: 'Une la canción con lo que pediste', quote: clip(sentence) }],
        });
      }
    }
  }
  return out;
}

function reason(raw: WikiDoc, doc: Doc, proof: Proof, premise: Premise): { claim: string; source: Omit<EvidenceSource, 'label'> } {
  if (proof.how === 'category') {
    return {
      claim: `Está en la categoría «${proof.quote}» de ${wikiName(raw.lang)}`,
      source: { url: doc.kind === 'other' || doc.kind === 'album' ? wikiUrl(raw.lang, `${CATEGORY[raw.lang] ?? 'Category'}:${proof.quote}`) : raw.url, says: `«${doc.name}» cumple «${premise.text}»`, quote: `Categoría: ${proof.quote}` },
    };
  }
  return { claim: `Lo dice el artículo «${doc.name}» de ${wikiName(raw.lang)}`, source: { url: raw.url, says: `«${doc.name}» cumple «${premise.text}»`, quote: clip(proof.quote) } };
}

/** Una canción propuesta, si un artículo que cumple la premisa la nombra junto a su artista. */
function leadIn(raw: WikiDoc, lead: Lead, premise: Premise): Found | null {
  if (!raw.text || premise.onlyArtist || premise.topical) return null;
  const doc = readDoc(raw.title, raw.text, raw.description);
  if (doc.kind === 'song' || doc.kind === 'artist') return null;
  const proof = docFits(doc, premise, raw.lang);
  if (!proof) return null;
  const title = ` ${titleKey(lead.title)} `;
  const artist = ` ${normalize(lead.artist).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  if (title.trim().length < 4) return null;
  const line = doc.text.split('\n').flatMap(sentencesOf).map((s) => s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'{2,}/g, '').replace(/^[*#:;|\s]+/, '')).find((s) => {
    const norm = ` ${normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
    return norm.length < 700 && norm.includes(title) && norm.includes(artist);
  });
  if (!line) return null;
  const label = `${doc.title}, en ${wikiName(raw.lang)}`;
  const why = reason(raw, doc, proof, premise);
  return {
    artist: lead.artist, title: lead.title, quote: line, from: raw.url,
    claim: `«${doc.name}» la nombra`,
    context: clip(sentencesOf(doc.lead)[0] ?? doc.description, 220),
    sources: [{ label, url: raw.url, says: 'Nombra la canción y a su artista', quote: clip(line) }, { ...why.source, label: proof.how === 'category' ? `Categoría «${proof.quote}», en ${wikiName(raw.lang)}` : label }],
    dated: !premise.years || docInYears(doc, premise.years),
    styled: !premise.genres.length,
  };
}

/** La fuente habla de una versión y lo encontrado es la canción a secas: no es la misma grabación. */
/** Una grabación de la obra: el mismo título, y además su autor en los créditos o un título que no se presta a confusión. */
function ofWork(f: Found, t: Track): boolean {
  const title = titleKey(f.title);
  if (titleKey(t.title) !== title && songKey(t.title) !== title) return false;
  const author = normalize(f.artist).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3).at(-1);
  return title.split(' ').length >= 3 || Boolean(author && normalize(`${t.artist} ${t.title} ${t.album ?? ''}`).includes(author));
}

function otherVersion(f: Found, t: Track): boolean {
  const at = normalize(f.quote).indexOf(normalize(f.title));
  const near = normalize(f.quote).slice(at < 0 ? 0 : at + normalize(f.title).length, (at < 0 ? 0 : at + normalize(f.title).length) + 70);
  return /\b(?:version (?:en|de)|versionad|cover|remix)\b/.test(near) && !/\b(?:version|cover|remix)\b/.test(normalize(t.title));
}

/* ───────── ¿Es un nombre? ───────── */

/**
 * «Los Prisioneros», «Gracias a la vida» o «canciones de Violeta Parra» son nombres: los cumple el artista o la
 * canción que se llama así. «Canciones de lluvia» no, aunque exista un artista llamado Lluvia.
 */
export async function namedBy(bridge: AtlasBridge, premise: Premise, raw: string, signal?: AbortSignal): Promise<{ artist?: string; title?: string; /** La enciclopedia dice que es un artista. */ known?: true } | null> {
  const { name } = premise;
  if (!name || name.split(/\s+/).length > 7 || premise.topical) return null;
  const quoted = /^\s*["«“].+["»”]\s*$/.test(raw);
  const plainWords = !premise.genres.length && !premise.places.length && !premise.onlyArtist;
  const list = await bridge.ytm.search(name, { limit: 12, kinds: ['song'] }).catch(() => [] as Track[]);
  signal?.throwIfAborted();
  const artist = list.find((t) => leadArtist(name, t.artist) && identityKey(t.artist.split(',')[0]) === identityKey(name))?.artist.split(',')[0].trim()
    ?? (list.filter((t) => leadArtist(name, t.artist)).length >= 2 ? name : undefined);
  const title = list.slice(0, 6).some((t) => titleKey(t.title) === titleKey(name)) && (quoted || (!premise.headed && plainWords)) ? name : undefined;
  if (!artist && !title) return null;
  if (quoted) return artist ? { artist } : { title };
  // Escrito como nombre propio: «canciones de Violeta Parra», «Daft Punk».
  const proper = name.split(/\s+/).filter((w) => /^\p{Lu}/u.test(w)).length >= Math.min(2, name.split(/\s+/).length) && (premise.headed || name.split(/\s+/).length > 1);
  if (artist && proper) return { artist };
  // En minúsculas, lo decide la enciclopedia: «shakira» es una cantante; «lluvia», no.
  const known = artist ? await bridge.knowledge.summary(name, { kind: 'artist' }).catch(() => null) : null;
  if (artist && known) return { artist, known: true };
  if (premise.headed) return null;
  // Sin más pistas, una palabra corriente no es un nombre solo porque alguien se llame así.
  if (artist && name.split(/\s+/).length === 1) return { artist };
  const collective = /^(?:himnos|villancicos|nanas|marchas|soundtracks?|versiones|covers|bandas|grupos|artistas|cantantes)\b/.test(normalize(name));
  return collective ? null : artist ? { artist } : { title };
}

/* ───────── El recorrido ───────── */

export async function findByEvidence(options: EvidenceOptions): Promise<EvidenceResult> {
  const { bridge, premise, count, popularity, signal } = options;
  // «Canciones chilenas de películas»: el lugar es de quien canta, y se comprueba en su ficha.
  const artistsFrom = premise.artistPlaces.length ? premise.artistPlaces.filter((c) => !options.artistsFrom || options.artistsFrom.includes(c)) : options.artistsFrom;
  const aborted = () => Boolean(signal?.aborted);
  let asked = 0;
  let failed = 0;
  const pages = (query: WikiPageQuery): Promise<WikiDoc[]> => {
    const key = JSON.stringify(query);
    let job = read.get(key);
    if (!job) {
      asked++;
      job = bridge.knowledge.pages!(query);
      read.set(key, job);
      if (read.size > 60) read.delete(read.keys().next().value!);
      job.catch(() => read.delete(key));
    }
    return job.catch(() => { failed++; return []; });
  };
  if (!bridge.knowledge.pages) return { tracks: [], leftOut: [], sources: [], method: '', unreachable: true, unsearched: 0 };

  const docs = new Map<string, WikiDoc>();
  const order: Found[] = [];
  const keep = (list: WikiDoc[]) => {
    for (const d of list) {
      if (docs.has(d.url)) continue;
      docs.set(d.url, d);
      order.push(...foundIn(d, premise));
    }
  };

  // 1) Qué cosas cumplen la premisa: las categorías que dicen justo eso, en cada idioma, y sus artículos.
  options.onProgress?.(`Buscando qué cumple «${premise.text}»…`);
  const place = premise.places.map((c) => countryByCode(c)?.name ?? '').filter(Boolean);
  const typedEnglish = /\b(?:songs?|music|from|by|about|the|bands?|artists?|movies?|films?)\b/i.test(premise.text);
  const wordsIn = (lang: 'es' | 'en') => premise.terms.map((t) => { const w = wordIn(t, lang); return w === t ? premise.typed[t] ?? t : w; });
  // Las canciones de cada siglo tienen su categoría: cruzada con la del lugar deja justo las que interesan.
  const old: Partial<Record<WikiLang, string>> = {};
  if (!premise.terms.length && premise.years) {
    const { roman, ordinal } = centuryName(premise.years.from);
    old.es = `Canciones del siglo ${roman}`;
    old.en = `${ordinal}-century songs`;
  }
  const fromCategories = async () => {
    const song = (lang: 'es' | 'en') => (premise.topical || !premise.terms.length ? [lang === 'es' ? 'canciones' : 'songs'] : []);
    const search = (lang: 'es' | 'en', extra: string[]) => pages({ lang, namespace: 14, limit: 50, search: [...song(lang), ...wordsIn(lang), ...extra].map((w) => `intitle:${w.includes(' ') ? `"${w}"` : w}`).join(' ') });
    const lists = old.es && !place.length ? [] : await Promise.all([
      search('es', place.slice(0, 1).map((p) => p.replace(/\s*\([^)]*\)/, ''))),
      // En inglés el lugar va como gentilicio: solo se busca directo si se escribió así.
      !place.length ? search('en', []) : typedEnglish ? search('en', (/\b[A-Z][a-z]+(?:an|ese|ish|ch|i)\b/.exec(premise.text) ?? [countryByCode(premise.places[0])?.nameEn ?? '']).slice(0, 1)) : Promise.resolve([]),
    ]);
    const roots = new Map<string, { lang: WikiLang; title: string }>();
    if (old.es && !place.length) for (const lang of ['es', 'en'] as const) roots.set(lang, { lang, title: old[lang]! });
    for (const list of lists) {
      const fitting = list.filter((c) => categoryFits(c.title, premise, c.lang))
        // La más general primero: contiene a las demás.
        .sort((a, b) => Number(/\d{4}/.test(a.title)) - Number(/\d{4}/.test(b.title)) || a.title.length - b.title.length);
      const top = fitting.filter((c) => !/\d{4}/.test(c.title)).slice(0, 2);
      // Sin la general entre los resultados, se deduce de «Películas de Chile de 2005».
      const parents = top.length ? top : fitting.slice(0, 3).map((c) => ({ ...c, title: c.title.replace(/\s*(?:\bde(?: los años)?\b\s*)?\b\d{4}s?\b\s*/, ' ').replace(/:\s+/, ':').trim(), links: undefined }));
      for (const c of parents) {
        roots.set(`${c.lang}|${c.title}`, c);
        for (const [lang, title] of Object.entries(c.links ?? {})) if (MUSIC[lang as WikiLang]) roots.set(`${lang}|${title}`, { lang: lang as WikiLang, title });
      }
    }
    await Promise.all([...roots.values()].filter((r) => !old.es || old[r.lang]).slice(0, 6).map(async ({ lang, title }) => {
      const name = bare(title);
      const direct = premise.topical || premise.onlyArtist || /^(?:canciones|sencillos|himnos|songs|cancões)\b|\bsongs$/i.test(name);
      // La época y el lugar de quien canta acotan una categoría inmensa.
      const near = [
        old.es ? (old[lang] && old[lang] !== name ? `deepcat:"${old[lang]}"` : '') : premise.years && premise.years.to - premise.years.from < 12 ? `(${Array.from({ length: premise.years.to - premise.years.from + 1 }, (_, i) => premise.years!.from + i).join(' OR ')})` : '',
        ...premise.artistPlaces.slice(0, 1).map((c) => (lang === 'en' ? countryByCode(c)?.nameEn : countryByCode(c)?.name) ?? ''),
      ].filter(Boolean).map((w) => ` ${w}`).join('');
      const page = Math.max(0, (options.variant ?? 0) % 3) * 50;
      const first = await pages({ lang, search: `deepcat:"${name}"${direct ? '' : ` ${MUSIC[lang]}`}${near}`, limit: 50, text: true, offset: page });
      keep(first.length || !page ? first : await pages({ lang, search: `deepcat:"${name}"${direct ? '' : ` ${MUSIC[lang]}`}${near}`, limit: 50, text: true }));
    }));
  };
  // 2) Artículos que lo digan con sus palabras.
  const fromText = async () => {
    const extra = (lang: 'es' | 'en') => (premise.onlyArtist ? '' : lang === 'es' ? 'canción' : 'song');
    const lists = await Promise.all((['es', 'en'] as const).map((lang) => pages({
      lang, limit: 25, text: true,
      search: [...wordsIn(lang), ...premise.genres.slice(0, 1), ...[...premise.places, ...premise.artistPlaces].slice(0, 1).map((c) => (lang === 'es' ? countryByCode(c)?.name : countryByCode(c)?.nameEn) ?? ''), extra(lang), old[lang] ? `deepcat:"${old[lang]}"` : ''].filter(Boolean).join(' '),
    })));
    lists.forEach(keep);
  };
  // 3) Donde dice tu IA que hay que mirar.
  let leads: Lead[] = [];
  const fromLeads = async () => {
    leads = (await options.leads?.()) ?? [];
    const titles = new Map<WikiLang, Set<string>>();
    for (const p of leads.flatMap((l) => l.pages)) {
      const lang = p.slice(0, 2) as WikiLang;
      titles.set(lang, (titles.get(lang) ?? new Set()).add(p.slice(3)));
    }
    await Promise.all([...titles].map(async ([lang, set]) => {
      const all = [...set];
      for (let i = 0; i < all.length && i < 80; i += 40) keep(await pages({ lang, titles: all.slice(i, i + 40), text: true }));
    }));
    const said = () => [...docs.values()];
    const proven = (l: Lead) => order.some((f) => f.title && sameSong(f, l));
    for (const l of leads) {
      if (proven(l)) continue;
      const hit = said().map((d) => leadIn(d, l, premise)).find(Boolean);
      if (hit) order.push(hit);
    }
    // Las que faltan se buscan por su nombre: puede que conste en otro artículo.
    await eachOf(leads.filter((l) => !proven(l)).slice(0, 10), 3, async (l) => {
      const lang: WikiLang = l.pages[0]?.startsWith('en') ? 'en' : 'es';
      const got = await pages({ lang, search: `"${titleKey(l.title)}" "${l.artist.replace(/"/g, '')}"`, limit: 4, text: true });
      keep(got);
      if (proven(l)) return;
      const hit = got.map((d) => leadIn(d, l, premise)).find(Boolean);
      if (hit) order.push(hit);
    }, aborted);
  };

  // 4) La grabación de cada canción, repartiendo entre fuentes y artistas.
  const chosen: Track[] = [];
  const lost: LeftOut[] = [];
  const tried = new Set<string>();
  const perArtist = new Map<string, number>();
  const perPage = new Map<string, number>();
  const ids = new Set<string>();
  let unsearched = 0;
  /** Lo que se puede llegar a buscar: una lista corta y cierta vale más que cientos de consultas. */
  const mostTries = Math.max(40, count * 5);
  const pageCap = Math.max(2, Math.ceil(count / 5));
  const lose = (f: Found, why: WhyOut, t?: Track) => lost.push({ why, track: { ...(t ?? { id: `fuente:${artistKeyOf(f.artist)}:${songKey(f.title)}`, artist: f.artist, title: f.title }), evidence: evidenceOf(f, premise, t, t ? 'partial' : 'insufficient') } });

  const locate = async (f: Found): Promise<void> => {
    const key = `${normalize(f.artist)}|${normalize(f.title)}`;
    if (tried.has(key) || aborted() || tried.size >= mostTries) return;
    tried.add(key);
    const results = await bridge.ytm.search(`${f.artist} ${f.title}`.trim(), { limit: 12, kinds: f.title ? ['song', 'video'] : ['song'] }).catch(() => null);
    if (aborted()) return;
    // Que no conteste no es que no exista.
    if (!results) { unsearched++; return; }
    const usable = results.filter((t) => t.videoId && isSingleTrack(t, { allowCovers: true }));
    const names = f.either ? [[f.artist, f.title], [f.title, f.artist]] : [[f.artist, f.title]];
    let hit: Track | null = null;
    let asSaid = { artist: f.artist, title: f.title };
    if (f.title) {
      for (const [artist, title] of names) {
        hit = bestRecording(usable, artist, title);
        if (hit) { asSaid = { artist, title }; break; }
      }
      if (!hit && f.work) hit = usable.find((t) => t.kind === 'song' && ofWork(f, t)) ?? null;
    } else hit = usable.filter((t) => leadArtist(f.artist, t.artist) && !t.nameShared && !ids.has(t.id))[(options.variant ?? 0) % 3] ?? usable.find((t) => leadArtist(f.artist, t.artist) && !t.nameShared && !ids.has(t.id)) ?? null;
    if (!hit) return void (f.title && !f.either && !f.loose && lose(f, 'norecording'));
    const said = { ...f, ...asSaid };
    if (ids.has(hit.id) || options.exclude?.(hit) || (hit.kind === 'video' && looksLikeChannel(hit.artist) && !sameArtist(asSaid.artist, hit.artist) && !normalize(hit.title).includes(normalize(asSaid.artist)))) return;
    if (!f.work && otherVersion(said, hit)) return void lose(said, 'unproven', hit);
    if (premise.years && !f.dated && !(hit.year && !hit.estimatedYear && inYears(hit.year, premise.years))) return void lose(said, 'year', hit);
    const evidence = evidenceOf(said, premise, hit, 'verified');
    if ((premise.genres.length && !f.styled) || artistsFrom?.length) {
      const list = (await identifyArtists(bridge, [asSaid.artist], { signal }).catch(() => new Map())).get(identityKey(asSaid.artist));
      if (aborted()) return;
      const who = chooseTrackIdentity(list, hit);
      const url = who && identityUrl(who.identity);
      if (premise.genres.length && !f.styled) {
        const tags = who && !who.ambiguous ? plausibleTags(who.identity) : [];
        if (!matchesGenre(tags, premise.genres)) return void lose(said, tags.length ? 'genre' : 'unproven', hit);
        if (url) evidence.sources.push({ label: `${who!.identity.name}, en su ficha`, url, says: `Hace ${tags.filter((t) => matchesGenre([t], premise.genres))[0] ?? premise.genres[0]}` });
      }
      if (artistsFrom?.length) {
        const code = who?.certain ? who.identity.countryCode : undefined;
        if (!code || !artistsFrom.includes(code)) return void lose(said, code ? 'country' : 'unproven', hit);
        if (url) evidence.sources.push({ label: `${who!.identity.name}, en su ficha`, url, says: `Es de ${countryByCode(code)?.name ?? code}` });
      }
    }
    if (ids.has(hit.id) || chosen.some((t) => sameSong(t, hit!))) return;
    ids.add(hit.id);
    const track: Track = { ...hit, origin: hit.origin ?? 'ytm-search', note: said.claim, evidence };
    if (popularity !== 'any' && !applyPopularity([track], popularity, 0).kept.length) return void lost.push({ track, why: 'popularity' });
    if (chosen.length >= count) return void lost.push({ track, why: 'spare' });
    const who = artistKeyOf(hit.artist);
    perArtist.set(who, (perArtist.get(who) ?? 0) + 1);
    perPage.set(f.from, (perPage.get(f.from) ?? 0) + 1);
    chosen.push(track);
    if (!aborted()) options.onPartial?.([...chosen]);
  };
  /** Una canción de cada artículo por turno, para que una sola obra no llene la lista. */
  const pickNext = (limits: { artist: number; page: number }): Found[] => {
    const byPage = new Map<string, Found[]>();
    for (const f of order) {
      if (doubted.has(f) || tried.has(`${normalize(f.artist)}|${normalize(f.title)}`)) continue;
      if ((perArtist.get(artistKeyOf(f.artist)) ?? 0) >= limits.artist || (perPage.get(f.from) ?? 0) >= limits.page) continue;
      byPage.set(f.from, [...(byPage.get(f.from) ?? []), f]);
    }
    const queues = options.variant ? shuffle([...byPage.values()]) : [...byPage.values()];
    const out: Found[] = [];
    for (let i = 0; queues.some((q) => q[i]) && i < limits.page; i++) for (const q of queues) if (q[i]) out.push(q[i]);
    return out;
  };
  const record = async () => {
    for (const limits of [{ artist: 2, page: pageCap }, { artist: 4, page: count }]) {
      for (let round = 0; round < 8 && unsearched < 5 && chosen.length < count && tried.size < mostTries && !aborted(); round++) {
        const batch = pickNext(limits).slice(0, Math.max(8, Math.ceil((count - chosen.length) * 1.4)));
        if (!batch.length) break;
        options.onProgress?.(`Comprobé ${order.length} canciones en ${new Set(order.map((f) => f.from)).size} fuentes. Buscando sus grabaciones…`);
        await eachOf(batch, 5, locate, () => aborted() || unsearched >= 5 || chosen.length >= count);
      }
    }
  };

  const doubted = new Set<Found>();
  const judged = new Set<Found>();
  /** Lo que tu IA lee en las citas que no dicen lo pedido sale antes de buscar su grabación. */
  const review = async () => {
    const items = order.filter((f) => f.phrase && !judged.has(f)).slice(0, 40);
    if (!options.judge || !items.length || aborted()) return;
    items.forEach((f) => judged.add(f));
    const no = await options.judge(items.map((f) => ({ song: `${f.title || 'cualquier canción'}, de ${f.artist}`, quote: clip(f.quote, 380) }))).catch(() => new Set<number>());
    items.forEach((f, i) => { if (no.has(i + 1)) { doubted.add(f); lose(f, 'unproven'); } });
  };

  const ai = fromLeads().catch(() => undefined);
  await Promise.all([fromCategories(), fromText()]);
  await review();
  if (!aborted()) await record();
  if (chosen.length < count && !aborted()) {
    if (options.leads) options.onProgress?.('Comprobando lo que propone tu IA…');
    await ai;
    await review();
    await record();
  }

  // Lo que propuso tu IA y ninguna fuente respalda se dice, con su motivo.
  for (const l of leads) {
    if (order.some((f) => sameSong(f, l)) || lost.some((r) => sameSong(r.track, l))) continue;
    lost.push({ why: 'unproven', track: { id: `ai:${artistKeyOf(l.artist)}:${songKey(l.title)}`, artist: l.artist, title: l.title, origin: 'ai', note: l.link } });
  }
  const used = new Set(chosen.flatMap((t) => t.evidence?.sources.map((s) => s.label) ?? []).filter((s) => !s.startsWith('Categoría')));
  return {
    tracks: chosen,
    leftOut: lost,
    sources: [...used],
    method: [
      `Leí ${docs.size} artículos. ${new Set(order.map((f) => f.from)).size} cumplen «${premise.text}» y nombran canciones: ${order.length} en total.`,
      `Busqué la grabación de ${tried.size} y encontré ${chosen.length} que corresponden.`,
      unsearched ? `YouTube Music no contestó a ${unsearched} búsquedas.` : '',
      leads.length ? `Tu IA propuso ${leads.length}; solo entraron las que una fuente confirma.` : '',
    ].filter(Boolean).join(' '),
    unreachable: asked > 0 && failed >= asked && !docs.size,
    unsearched,
  };
}

function evidenceOf(f: Found, premise: Premise, t: Track | undefined, status: Evidence['status']): Evidence {
  return {
    premise: premise.text,
    claim: f.claim,
    context: f.context,
    sources: f.sources.map((s) => ({ ...s })),
    match: {
      asked: { artist: f.artist, title: f.title },
      found: t ? { artist: t.artist, title: t.title, album: t.album } : { artist: '', title: '' },
      kind: !f.title ? 'artist' : f.work && t && !sameArtist(f.artist, t.artist) ? 'work' : t && titleKey(t.title) === titleKey(f.title) ? 'exact' : 'variant',
    },
    status,
    checkedAt: Date.now(),
  };
}
