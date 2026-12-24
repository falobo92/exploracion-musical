import type { AtlasBridge } from '@shared/bridge';
import { isSound, SOUND_IDS, SOUNDS, type SoundAsk, type SoundId } from '@shared/conditions';
import { normalize } from '@shared/text';
import { leadArtist, songKey } from '@shared/trackMatch';
import type { SoundProof } from '@shared/types';
import type { WikiDoc, WikiLang } from '@shared/wikiPages';
import { plainText, readDoc, sentencesOf, stripMarkup, type Doc } from '@shared/wikiSongs';
import { cacheGet, cacheSet } from './cache';
import { distinctiveName } from './catalog';

/**
 * Quién toca qué, según Wikipedia. Es lo que permite saber si un grupo lleva guitarra sin preguntarle a
 * nadie: el artículo lista a sus integrantes con su instrumento, y a veces lo dice con todas sus letras
 * («guitarless trio»). Del disco se leen los músicos que acredita, que hablan de esa grabación concreta.
 */

export interface Player {
  /** «Claudio Narea – guitarra, teclado». */
  line: string;
  plays: string[];
  /** Ya no está, o solo acompañó: su instrumento no define al grupo. */
  aside?: 'former' | 'guest';
}

export interface Lineup {
  title: string;
  url: string;
  /** Una persona: que cante y toque el piano no dice nada de quién la acompaña. */
  solo?: boolean;
  players: Player[];
  /** Los nombra el texto («formado por el guitarrista…»), no una lista: que falte alguien no significa nada. */
  told?: boolean;
  /** Integrantes listados sin decir qué tocan: con varios, la lista no sirve para descartar nada. */
  unsaid: number;
  /** La frase donde dice que no lo lleva. */
  lacks: Partial<Record<SoundId, string>>;
  /** Una frase suelta («ese año, sin guitarra») en un artículo que la nombra a cada rato: fue por un tiempo. */
  once: Partial<Record<SoundId, string>>;
  /** Discos y canciones que nombra: sirven para saber que se habla de este artista y no de otro igual llamado. */
  works: string[];
  /** Lo que el artículo nombra en alguna parte. */
  mentions: SoundId[];
  /** Es largo: que no nombre un sonido significa algo. */
  long?: boolean;
}

const DAY = 24 * 3600_000;
const SECTION = /\b(?:members?|line ?ups?|personnel|musicians|integrantes|miembros|formacion(?:es)?|alineacion(?:es)?|musicos|personal|creditos|credits|integranti|formazione|membros|besetzung|membres)\b/;
const NOT_SECTION = /\b(?:timeline|cronologia|linea de tiempo|primeros anos|early|formation|historia|history|chart|production|produccion|technical|tecnico|artwork|diseno)\b/;
const FORMER = /\b(?:former|past|ex|previous|antiguos?|anteriores|otros)\b/;
const GUEST = /\b(?:touring|live|session|additional|guests?|invitados?|apoyo|gira|sesion|en vivo|colaboradores|adicionales)\b/;
const asideIn = (name: string): Player['aside'] => (GUEST.test(name) ? 'guest' : FORMER.test(name) ? 'former' : undefined);
const PLAYS_ASIDE = /\b(?:touring|session|live only|apoyo en vivo|sesion|guest|invitad[oa]|on tour)\b/;
const VOICE = /^(?:(?:lead|backing|main|harmony|co-?lead|primera|segunda)\s+)?(?:vocals?|voice|voz|voces|vocalista|coros|rap|rapping|rapper|rapero|rapera|mcs?|emcee|singing|vocalist|vocoder|canto|lyrics|songwriting|composici[oó]n|production|producer|producci[oó]n)\b/i;
/** En qué temas toca: «guitar (track 3)» no habla del disco entero. */
const SOME_TRACKS = /\b(?:on|en|tracks?|temas?|pistas?|canci[oó]n(?:es)?)\b[^,;]*(?:\d|["«“])/i;

const clean = (line: string) => plainText(line.replace(/\{\{\s*(?:spaced ndash|snd|ndash|spnd)\s*\}\}/gi, ' – ').replace(/&ndash;|&mdash;/g, '–')).replace(/\s+/g, ' ').trim();

/** «Mark Sandman – voces, bajo, guitarra (1989–1999)» a su lista de instrumentos. */
function playerOf(raw: string, aside: Player['aside']): Player | null {
  const line = clean(raw.replace(/^[*#:\s]+/, ''));
  const cut = /^(.{2,70}?)\s*(?:\s[-–—]\s*|[–—]|:\s|\s-)(.+)$/.exec(line);
  if (!cut) return null;
  const said = cut[2];
  const plays = said.replace(/\((?![^)]*(?:track|tema|pista))[^)]*\)/gi, ' ').split(/\s*[,;/•]\s*|\s+(?:y|e|and|&)\s+/).map((p) => p.trim()).filter((p) => p.length > 1).slice(0, 14);
  return { line: line.slice(0, 180), plays, ...(PLAYS_ASIDE.test(normalize(said)) ? { aside: 'guest' } : aside ? { aside } : {}) };
}

const ANYTHING = /multi-?instrument|\b(?:all|various|other|several|additional|otros|varios|diversos|todos los)\b.*\binstrument|^(?:instruments?|instrumentos?|everything(?: else)?)$/i;
const known = (p: string) => SOUND_IDS.some((id) => SOUNDS[id].credit.test(p));

/** Las líneas de integrantes (o de músicos de un disco) de un artículo. */
function playersIn(text: string): { players: Player[]; unsaid: number } {
  const players: Player[] = [];
  let unsaid = 0;
  let inside = false;
  let depth = 0;
  let aside: Player['aside'];
  for (const raw of text.split('\n')) {
    const heading = /^(={2,6})\s*(.+?)\s*\1\s*$/.exec(raw);
    if (heading) {
      const name = normalize(clean(heading[2]));
      const level = heading[1].length;
      const own = SECTION.test(name) && !NOT_SECTION.test(name);
      if (own) { if (!inside || level <= depth) depth = level; inside = true; }
      else if (level <= depth || NOT_SECTION.test(name)) inside = false;
      aside = asideIn(name);
      continue;
    }
    if (!inside) continue;
    const mark = /^\s*(?:;|''')(.+)$/.exec(raw);
    if (mark) {
      const name = normalize(clean(mark[1]));
      aside = asideIn(name);
      if (NOT_SECTION.test(name)) inside = false;
      continue;
    }
    if (!/^\s*[*#]/.test(raw)) continue;
    const player = playerOf(raw, aside);
    // «All other instruments»: puede haber de todo, así que de lo que no figura no se deduce nada.
    if (player && player.aside !== 'guest' && player.plays.some((p) => ANYTHING.test(p))) unsaid += 100;
    if (player?.plays.some((p) => known(p) || VOICE.test(p))) players.push(player);
    else if (!aside && clean(raw).length > 3) unsaid++;
  }
  return { players: players.slice(0, 40), unsaid };
}

/** Lo que dice la ficha de una persona: «instrumento = voz, guitarra». */
function boxPlayer(doc: Doc): Player | null {
  const field = /^\s*\|\s*(?:instruments?|instrumentos?(?: ?principal(?:es)?)?)\s*=\s*([\s\S]*?)(?=^\s*\||^\s*\}\})/im.exec(doc.text)?.[1];
  if (!field) return null;
  const said = clean(field.replace(/\{\{\s*(?:hlist|flatlist|plainlist|ubl|unbulleted list)\s*\|/gi, ' ').replace(/\}\}/g, ' ').replace(/[|*•\n]+/g, ', ')).replace(/^[,\s]+/, '');
  const plays = said.split(/\s*[,;/]\s*|\s+(?:y|and)\s+/).filter((p) => p.length > 1).slice(0, 14);
  return plays.some((p) => known(p) || VOICE.test(p)) ? { line: `${doc.name}: ${plays.join(', ')}`.slice(0, 180), plays } : null;
}

/** «No guitar solos» no es no tener guitarra, y «without guitarist John Doe» habla de quien se fue. */
const HALF = /^\s*(?:solos?|riffs?|picks?|parts?|heroes?|heroics|effects?|(?:and|or|y|ni) \w+ solos?|tech|amps?|amplifiers?)\b/i;
const NAMED = /^\s*(?:,\s*)?\p{Lu}\p{Ll}+/u;
const LACK_ES: Partial<Record<SoundId, string[]>> = {
  guitar: ['sin guitarras', 'sin guitarra', 'sin guitarrista', 'ausencia de guitarras', 'prescinde de guitarras', 'prescinden de las guitarras', 'no usa guitarras', 'no utilizan guitarras', 'no tiene guitarrista'],
  bass: ['sin bajista', 'sin bajo', 'ausencia de bajo', 'no tiene bajista'], drums: ['sin baterista', 'sin batería', 'ausencia de batería'],
  keyboard: ['sin teclados', 'sin piano'], synth: ['sin sintetizadores', 'no synthesizers'], accordion: ['sin acordeón'], voice: ['banda instrumental', 'grupo instrumental', 'música instrumental', 'sin vocalista', 'sin voz', 'post-rock instrumental', 'rock instrumental'], sax: ['sin saxofón'],
};
const MORE_EN: Partial<Record<SoundId, string[]>> = {
  guitar: ['lack of guitars', 'absence of guitar', 'absence of guitars', 'lack of guitar', 'lack of a guitarist', 'absence of a guitarist', 'does not feature guitars', 'do not use guitars', 'does not use guitars', 'did not use guitars', 'eschewing guitars', 'eschews guitars', 'eschewed guitars', 'instead of guitars', 'instead of a guitar', 'no electric guitar', 'without electric guitar', 'without electric guitars'],
  drums: ['lack of a drummer', 'absence of drums', 'lack of drums'], bass: ['lack of a bassist', 'lack of a bass player', 'absence of a bassist'], voice: ['instrumental duo', 'instrumental trio', 'instrumental quartet', 'instrumental post-rock', 'instrumental music group'],
};
export const lackPhrases = (id: SoundId, lang: 'en' | 'es'): string[] => (lang === 'es' ? LACK_ES[id] ?? [] : [...SOUNDS[id].lacking, ...(MORE_EN[id] ?? [])]);

function lackIn(sentence: string, id: SoundId, ofAlbum: boolean): boolean {
  const low = sentence.toLowerCase();
  return [...lackPhrases(id, 'en'), ...lackPhrases(id, 'es')].some((phrase) => {
    for (let at = low.indexOf(phrase); at >= 0; at = low.indexOf(phrase, at + 1)) {
      const before = low.slice(Math.max(0, at - 24), at);
      const after = sentence.slice(at + phrase.length);
      if (/\p{L}$/u.test(before) || /^\p{L}/u.test(after)) continue;
      // «Not guitarless», «a song without guitar»: ni eso, ni una sola canción, habla del grupo.
      if (/\b(?:not|never|isn't|wasn't|no es|no era)\s+(?:an?\s+|una?\s+)?$/.test(before)) continue;
      if (id !== 'voice' && (HALF.test(after) || (/(?:guitarist|guitarrista|bassist|bajista|drummer|baterista|player|vocalista)$/.test(phrase) && NAMED.test(after)))) continue;
      if (/\b(?:songs?|tracks?|canci[oó]n|tema|version|versi[oó]n|demo|concert|concierto|show|tour|gira)\b/i.test(low.slice(Math.max(0, at - 60), at + phrase.length + 25))) continue;
      // «El segundo disco no lleva guitarras» habla de ese disco, no de quien lo grabó.
      if (!ofAlbum && /\b(?:albums?|lp|ep|disco|[aá]lbum(?:es)?|record)\b/.test(low.slice(Math.max(0, at - 60), at))) continue;
      return true;
    }
    return false;
  });
}

const FOR_A_WHILE = /\b(?:qued(?:[oó]|aron|a) sin|ya sin|left (?:the band )?without|this time|again in \d{4}|por un tiempo|temporalmente|temporarily|briefly|line-?up changes?|emerge[ds]?|became|se convirti[oó]|pas[oó] a ser|cambios? de formaci[oó]n)\b/i;

const worksIn = (text: string): string[] => [...new Set([...text.matchAll(/''+([^'\n]{2,80}?)''+|["“«]([^"”»\n]{2,80})["”»]/g)]
  .map((m) => songKey(plainText(m[1] ?? m[2]))).filter((w) => w.length > 1))].slice(0, 160);

/** ¿Habla el artículo de quien canta esto? Con un nombre propio de verdad basta; «Tripod» o «Beyond» se llaman muchos. */
export const speaksOf = (of: Lineup, t: { artist: string; title: string; album?: string }): boolean =>
  distinctiveName(lead(t.artist)) || [t.title, t.album ?? ''].some((w) => w && of.works.includes(songKey(w)));

/** Lo que un artículo cuenta de cómo suena alguien, ya sin el artículo. */
export function lineupOf(page: WikiDoc): Lineup | null {
  if (!page.text) return null;
  const doc = readDoc(page.title, page.text, page.description);
  if (doc.kind !== 'artist' && doc.kind !== 'album') return null;
  const group = /^\s*\|\s*(?:background|fondo)\s*=\s*(?:group|grupo)/im.test(doc.text) || /^\s*\|\s*(?:current[_ ]members|past[_ ]members|miembros|otros[_ ]miembros|integrantes)\s*=\s*\S/im.test(doc.text);
  const { players, unsaid } = playersIn(stripMarkup(page.text));
  // Quien nació en una fecha es una persona, aunque su ficha no diga si es solista.
  const person = /\(.{0,120}?\b(?:born|nacid[oa]|n\.)\s|\bis an? (?:[\w-]+ ){0,4}(?:singer|pianist|musician|guitarist|composer|drummer|bassist|saxophonist|trumpeter)\b/i.test(doc.lead.slice(0, 260));
  const solo = doc.kind === 'artist' && (person || !group);
  const box = solo ? boxPlayer(doc) : null;
  const prose = plainText(doc.text.replace(/\{\|[\s\S]*?\|\}/g, ' '));
  const lacks: Lineup['lacks'] = {};
  const once: Lineup['once'] = {};
  for (const sentence of [doc.description, ...sentencesOf(prose)]) {
    // Una fila de tabla o el nombre de un premio («Best Rock Instrumental Performance») no describen a nadie.
    if (sentence.length > 700 || /^\s*[|!]|\bBest\b[^.]*\bPerformance\b|\bGrammy\b/.test(sentence)) continue;
    for (const id of SOUND_IDS) if (!lacks[id] && lackIn(sentence, id, doc.kind === 'album')) lacks[id] = sentence.replace(/\s+/g, ' ').trim().slice(0, 280);
  }
  for (const id of SOUND_IDS) {
    if (!lacks[id] || id === 'voice') continue;
    const named = prose.match(new RegExp(SOUNDS[id].credit.source, 'gi'))?.length ?? 0;
    if (named > 3 || FOR_A_WHILE.test(lacks[id]!)) { once[id] = lacks[id]; delete lacks[id]; }
  }
  // Un músico que se presenta como guitarrista en las primeras frases, aunque no haya lista. De una persona
  // solo vale la primera: después se nombra a quienes tocan con ella («con el baterista Jorge Rossy»).
  const intro = person ? (sentencesOf(doc.lead)[0] ?? '').split(/\s(?:with|con|alongside|junto a)\s/i)[0] : doc.lead;
  const presented = players.length || box ? [] : SOUND_IDS.filter((id) => id !== 'voice' && new RegExp(`(?<![\\p{L}])(?:${{ guitar: 'guitarists?|guitarristas?', bass: 'bassists?|bajistas?', drums: 'drummers?|bateristas?', keyboard: 'keyboardists?|pianists?|tecladistas?|pianistas?', synth: 'synthesist', sax: 'saxophonists?|saxofonistas?', brass: 'trumpeters?|trompetistas?', strings: 'violinists?|violinistas?|cellists?', accordion: 'accordionists?|acordeonistas?', flute: 'flautists?|flautistas?', voice: '' }[id]})(?![\\p{L}])`, 'iu').test(intro));
  return {
    title: page.title, url: page.url, ...(solo ? { solo: true } : {}), ...(presented.length ? { told: true } : {}), lacks, once, unsaid, works: worksIn(doc.text),
    players: [...players, ...(box ? [box] : []), ...presented.map((id): Player => ({ line: doc.lead.slice(0, 180), plays: [id] }))],
    mentions: SOUND_IDS.filter((id) => new RegExp(SOUNDS[id].credit.source, 'i').test(prose) || presented.includes(id)),
    ...(prose.length > 3500 ? { long: true } : {}),
  };
}

const playsIt = (p: string, ask: SoundAsk) => p === ask.id || isSound(p, ask);

/**
 * ¿Lleva ese sonido? `main`: es de lo primero que toca alguien del grupo. `some`: alguna vez, o alguien de paso.
 * `none`: la formación está completa y no figura, o el artículo lo dice. `unknown`: no se puede saber.
 */
export function playsSound(of: Lineup, ask: SoundAsk): { how: 'main' | 'some' | 'none' | 'unknown'; line?: string } {
  let some: string | undefined;
  let first: string | undefined;
  let hits = 0;
  // Un grupo que ya no existe solo tiene «antiguos integrantes»: son los suyos.
  const members = of.players.filter((p) => !p.aside);
  const own = members.length ? members : of.players.filter((p) => p.aside !== 'guest');
  for (const player of of.players) {
    const plays = player.plays.filter((p) => ask.id === 'voice' || !VOICE.test(p));
    const at = plays.findIndex((p) => playsIt(p, ask));
    if (at < 0) continue;
    if (at <= 1 && own.includes(player) && !SOME_TRACKS.test(plays[at])) { hits++; first ??= player.line; }
    some ??= player.line;
  }
  // Un guitarrista de 1971 entre veinte músicos no define a Kraftwerk, y si el artículo dice que no llevan, menos.
  if (first) return { how: of.lacks[ask.id] || of.once[ask.id] || hits / own.length < 0.15 ? 'some' : 'main', line: first };
  if (some) return { how: 'some', line: some };
  if (of.lacks[ask.id]) return { how: 'none', line: of.lacks[ask.id] };
  // Con dos músicos descritos y nadie sin describir, que falte la guitarra ya no es un olvido.
  if (!of.solo && !of.told && own.length >= 2 && of.unsaid * 4 <= own.length && own.some((p) => p.plays.some((x) => !VOICE.test(x)))) return { how: 'none', line: own.map((p) => p.line).slice(0, 5).join(' · ') };
  if (of.once[ask.id]) return { how: 'some', line: of.once[ask.id] };
  return { how: 'unknown' };
}

/** «Emerson, Lake & Palmer» lleva coma y no son tres artistas: se prueba también el nombre entero. */
const whole = (artist: string) => (/,| & /.test(artist) && artist.length < 60 ? [artist.trim()] : []);
const lead = (artist: string) => artist.split(/,| & | feat\.? | ft\.? /i)[0].trim();
const chunks = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const useful = (l: Lineup) => l.players.length > 0 || Object.keys(l.lacks).length > 0;
type Kept = { lineup: Lineup | null };

/** Busca en Wikipedia a cada artista (o disco) por su nombre, por lotes. Lo que no responde no se guarda. */
async function read(bridge: AtlasBridge, wanted: Array<{ key: string; titles: Partial<Record<WikiLang, string[]>>; fits: (page: WikiDoc, doc: Doc) => boolean }>, signal?: AbortSignal): Promise<Map<string, Lineup | null>> {
  const out = new Map<string, Lineup | null>();
  const pages = bridge.knowledge?.pages;
  if (!pages) return out;
  const todo: typeof wanted = [];
  await Promise.all(wanted.map(async (w) => {
    const hit = await cacheGet<Kept>(`lineup.v4|${w.key}`);
    if (hit) out.set(w.key, hit.v.lineup);
    else todo.push(w);
  }));
  const failed = new Set<string>();
  const ambiguous = new Set<string>();
  for (const lang of ['en', 'es'] as const) {
    // Si en inglés hubo homónimos, no aceptamos un artículo único en español como certeza.
    const missing = todo.filter((w) => !ambiguous.has(w.key) && (!out.get(w.key) || !useful(out.get(w.key)!)));
    await Promise.all(chunks(missing, lang === 'en' ? 10 : 14).map(async (group) => {
      if (signal?.aborted) return;
      const titles = [...new Set(group.flatMap((w) => w.titles[lang] ?? []))].slice(0, 40);
      const found = titles.length ? await pages({ lang, titles, text: true }).catch(() => null) : [];
      if (!found) return void group.forEach((w) => failed.add(w.key));
      const docs = found.flatMap((page) => (page.text ? [{ page, doc: readDoc(page.title, page.text, page.description) }] : []));
      for (const w of group) {
        const mine = docs.filter(({ page, doc }) => w.fits(page, doc)).flatMap(({ page }) => lineupOf(page) ?? []);
        // Dos artistas con el mismo nombre: no se sabe cuál es este, ni aunque otra lengua solo tenga uno.
        if (mine.length > 1) {
          ambiguous.add(w.key);
          out.set(w.key, null);
          continue;
        }
        const sure = mine.length === 1 ? mine[0] : null;
        if (sure && (useful(sure) || !out.get(w.key))) out.set(w.key, sure);
      }
    }));
  }
  for (const w of todo) {
    if (signal?.aborted) break;
    const lineup = out.get(w.key) ?? null;
    out.set(w.key, lineup);
    if (!failed.has(w.key)) void cacheSet<Kept>(`lineup.v4|${w.key}`, { lineup }, (lineup ? 60 : 14) * DAY);
  }
  return out;
}

export const lineupKey = (artist: string): string => normalize(lead(artist));
export const albumKey = (artist: string, album: string): string => `${lineupKey(artist)}|${normalize(album.replace(/\s*[([][^)\]]*[)\]]\s*$/, ''))}`;

/** La formación de cada artista, por `lineupKey`. */
export function lineupsOf(bridge: AtlasBridge, artists: string[], signal?: AbortSignal): Promise<Map<string, Lineup | null>> {
  const names = [...new Map(artists.map((a) => [lineupKey(a), { name: lead(a), full: whole(a) }])).entries()].filter(([key]) => key);
  return read(bridge, names.map(([key, { name, full }]) => ({
    key: full.length ? `${key}|${normalize(full[0])}` : key,
    titles: { en: [...full, name, `${name} (band)`, `${name} (musician)`, `${name} (group)`], es: [...full, name, `${name} (banda)`] },
    // El nombre entero manda: «Emerson» a secas sería otra persona.
    fits: (_, doc) => doc.kind === 'artist' && (leadArtist(name, doc.name) || full.some((f) => leadArtist(f, doc.name))),
  })), signal).then((found) => new Map([...found].map(([key, v]) => [key.split('|')[0], v])));
}

/** Los músicos que acredita cada disco, por `albumKey`. */
export function albumsOf(bridge: AtlasBridge, tracks: Array<{ artist: string; album?: string }>, signal?: AbortSignal): Promise<Map<string, Lineup | null>> {
  const albums = new Map(tracks.filter((t) => t.album).map((t) => [albumKey(t.artist, t.album!), { artist: lead(t.artist), album: t.album!.replace(/\s*[([][^)\]]*[)\]]\s*$/, '').trim() }]));
  return read(bridge, [...albums].filter(([, a]) => a.album.length > 1).map(([key, { artist, album }]) => ({
    key: `album|${key}`,
    titles: { en: [album, `${album} (album)`, `${album} (${artist} album)`], es: [album, `${album} (álbum)`] },
    fits: (_, doc) => doc.kind === 'album' && Boolean(doc.artist) && leadArtist(artist, doc.artist) && normalize(doc.name) === normalize(album),
  })), signal).then((found) => new Map([...found].map(([key, v]) => [key.slice(6), v])));
}

export const proofFrom = (of: Lineup, state: SoundProof['state'], says: string, quote?: string): SoundProof => ({ state, says, source: 'wikipedia', url: of.url, ...(quote ? { quote } : {}) });
