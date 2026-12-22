import type { AtlasBridge } from '@shared/bridge';
import type { CrateDisc } from '@shared/crates';
import { isCollection, normalize } from '@shared/text';
import { songKey } from '@shared/trackMatch';
import type { ArtistPage, Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { formatAudience } from './format';
import { countriesNamed } from './interpret';
import { leadName, SILENCE } from './past';

/**
 * Lo que los catálogos saben de una canción y de quien la hizo: sus discos, unos pocos datos y qué
 * escuchar después. Sale sin IA, así que no gasta consultas ni depende de lo que un modelo recuerde.
 */
export interface Disc {
  key: string;
  title: string;
  year?: string;
  label?: string;
  thumbnail?: string;
  /** Disco de YouTube Music: se puede poner entero. */
  albumId?: string;
  /** Vídeos de la ficha de Discogs, si no está en YouTube Music. */
  songs?: CrateDisc['songs'];
  /** La canción de la ficha sale en este disco. */
  here: boolean;
}

export interface Nearby {
  key: string;
  title: string;
  subtitle: string;
  thumbnail?: string;
  /** Un artista afín (se busca su música al pulsar) o una canción concreta. */
  artist?: { name: string; id: string };
  track?: Track;
}

export interface SongContext {
  discs: Disc[];
  facts: string[];
  description?: string;
  /** Géneros de sus discos, del más repetido al menos. */
  tags: string[];
}

/** Años a cada lado que todavía son «la misma época». */
const ERA = 3;
const RELATED = 3;
const SCENE = 2;
/** Los géneros grandes de Discogs no describen una escena. */
const BROAD = /^(?:rock|pop|electronic|jazz|latin|classical|hip hop|reggae|blues|funk \/ soul|folk, world, & country|stage & screen|non-music|children's|brass & military)$/i;

const discKey = (title: string) => normalize(title).replace(/\s*[([].*$/, '').trim() || normalize(title);
const titlesOf = (disc: CrateDisc) => [disc.title, ...disc.title.split('/'), ...disc.songs.map((s) => s.title)].map(songKey);

/**
 * Los discos de Discogs que son de este artista y no de otro que se llama igual: consta su país, o
 * coinciden en un disco o en la canción.
 */
export function ownDiscs(discs: CrateDisc[], track: Track, page: ArtistPage | null, countryCode?: string): CrateDisc[] {
  const mine = discs.filter((d) => !countryCode || !d.countryCode || d.countryGuessed || d.countryCode === countryCode);
  const releases = new Set([...(page?.releases ?? []).map((r) => discKey(r.title)), ...(track.album ? [discKey(track.album)] : [])]);
  const song = songKey(track.title);
  const matched = mine.filter((d) => releases.has(discKey(d.title)) || titlesOf(d).includes(song));
  if (!matched.length && !mine.some((d) => countryCode && d.countryCode === countryCode && !d.countryGuessed)) return [];
  // Aunque sean del mismo país pueden ser dos bandas: una carrera no tiene un hueco de tantos años.
  const sure = matched.flatMap((d) => d.year ?? []);
  const active = (sure.length ? sure : [track.estimatedYear ? '' : track.year, ...(page?.releases ?? []).map((r) => r.year)].map(Number)).filter(Boolean);
  if (!active.length) return matched;
  let [from, to] = [Math.min(...active), Math.max(...active)];
  const years = mine.flatMap((d) => d.year ?? []).sort((a, b) => a - b);
  for (const year of [...years].reverse()) if (year < from && from - year <= SILENCE) from = year;
  for (const year of years) if (year > to && year - to <= SILENCE) to = year;
  return mine.filter((d) => matched.includes(d) || (d.year && d.year >= from && d.year <= to));
}

/** ¿La página es de quien suena? Con el nombre compartido hace falta que coincida la canción o el disco. */
export function ownPage(page: ArtistPage | null, track: Track): ArtistPage | null {
  if (!page?.shared || (track.artistId && page.id === track.artistId)) return page;
  const song = songKey(track.title);
  const album = track.album && discKey(track.album);
  return page.songs.some((t) => songKey(t) === song) || page.releases.some((r) => discKey(r.title) === album || songKey(r.title) === song) ? page : null;
}

/** El país de quien grabó la canción, según el disco que la trae: es lo que separa a dos que se llaman igual. */
const countryBySong = (discs: CrateDisc[], track: Track): string | undefined => {
  const codes = new Set(discs.filter((d) => d.countryCode && !d.countryGuessed && titlesOf(d).includes(songKey(track.title))).map((d) => d.countryCode!));
  return codes.size === 1 ? [...codes][0] : undefined;
};

/**
 * El canal de un nombre compartido junta los discos de todos. Si los catálogos saben de otra banda con ese
 * nombre en otro país, solo quedan los discos cercanos en el tiempo a la canción.
 */
export function withoutNamesakes(page: ArtistPage | null, track: Track, discs: CrateDisc[], countryCode?: string): ArtistPage | null {
  const year = track.estimatedYear ? 0 : Number(track.year);
  if (!page || !countryCode || !year || !discs.some((d) => d.countryCode && !d.countryGuessed && d.countryCode !== countryCode)) return page;
  const years = page.releases.map((r) => Number(r.year)).filter(Boolean).sort((a, b) => a - b);
  let [from, to] = [year, year];
  for (const y of [...years].reverse()) if (y < from && from - y <= SILENCE) from = y;
  for (const y of years) if (y > to && y - to <= SILENCE) to = y;
  return { ...page, releases: page.releases.filter((r) => Number(r.year) >= from && Number(r.year) <= to) };
}

/**
 * ¿Este texto habla de quien suena? Si nombra países, el suyo tiene que estar entre ellos; y si el suyo no
 * consta, tampoco se afirma aquí: «un grupo ecuatoriano» puede ser otro con el mismo nombre.
 */
export function agrees(text: string | undefined, countryCode?: string): boolean {
  const named = countriesNamed(opening(text ?? '', 320));
  return !named.length || Boolean(countryCode && named.includes(countryCode));
}

export function mergeDiscs(track: Track, page: ArtistPage | null, crates: CrateDisc[]): Disc[] {
  const out = new Map<string, Disc>();
  const album = track.album ? discKey(track.album) : undefined;
  const song = songKey(track.title);
  const self = normalize(leadName(track));
  for (const d of crates) {
    const name = discKey(d.title);
    // Hay grupos con dos discos homónimos: si no comparten canciones, son dos y no una reedición.
    const twin = name === self ? out.get(name) : undefined;
    const apart = twin?.songs?.length && d.songs.length && String(d.year) !== twin.year && !d.songs.some((s) => twin.songs!.some((t) => songKey(t.title) === songKey(s.title)));
    const key = apart ? `${name} ${d.year}` : name;
    const here = titlesOf(d).includes(song) || (name === album && !apart);
    // Un «grandes éxitos» no cuenta nada de una carrera, ni siquiera si trae la canción.
    if (!key || isCollection(d.title)) continue;
    const known = out.get(key);
    if (known) {
      known.here ||= here;
      known.label ??= d.label;
      if (d.year && (!known.year || d.year < Number(known.year))) known.year = String(d.year);
      continue;
    }
    out.set(key, { key, title: d.title, year: d.year ? String(d.year) : undefined, label: d.label, songs: d.songs, here });
  }
  const albums = page?.releases.some((r) => r.kind === 'album') ?? false;
  for (const r of page?.releases ?? []) {
    const name = discKey(r.title);
    const key = out.has(`${name} ${r.year}`) ? `${name} ${r.year}` : name;
    const here = name === album || songKey(r.title) === song;
    const known = out.get(key);
    if (known) {
      known.thumbnail ??= r.thumbnail;
      known.albumId ??= r.id;
      if (r.year && (!known.year || Number(r.year) < Number(known.year))) known.year = r.year;
      known.here ||= here;
      continue;
    }
    if (!here && (isCollection(r.title) || (r.kind === 'single' && (albums || crates.length)))) continue;
    out.set(key, { key, title: r.title, year: r.year, thumbnail: r.thumbnail, albumId: r.id, here });
  }
  const list = [...out.values()].sort((a, b) => Number(a.year ?? 9999) - Number(b.year ?? 9999));
  // La canción salió en el más antiguo de los que la traen; los demás son ediciones posteriores.
  const first = list.findIndex((d) => d.here);
  return list.map((d, i) => ({ ...d, here: i === first }));
}

/** Datos que se leen en los catálogos. Pocos, y solo si dicen algo que no está ya en la cabecera. */
export function catalogFacts(track: Track, discs: Disc[], page: ArtistPage | null): string[] {
  const facts: string[] = [];
  const dated = discs.filter((d) => d.year);
  const here = discs.find((d) => d.here);
  const year = track.estimatedYear ? undefined : Number(track.year) || undefined;
  if (here?.year && year && Number(here.year) < year) facts.push(`La canción es de ${here.year}: ya estaba en «${here.title}»${here.label ? `, del sello ${here.label}` : ''}.`);
  else if (here?.label && normalize(here.label) !== normalize(leadName(track))) facts.push(`«${here.title}» salió en el sello ${here.label}.`);
  const first = dated[0];
  const last = dated.at(-1);
  if (first && last && dated.length >= 3 && Number(last.year) > Number(first.year)) {
    facts.push(first === here ? `Es el primer disco que se le conoce; el último, «${last.title}», es de ${last.year}.` : `El primer disco que se le conoce es «${first.title}» (${first.year}).`);
  }
  if (page?.audience && page.audience.count < 50_000) facts.push(`Pocos lo conocen: ${formatAudience(page.audience)} en YouTube Music.`);
  return facts;
}

export async function songContext(bridge: AtlasBridge, track: Track, countryCode?: string): Promise<{ context: SongContext; page: ArtistPage | null }> {
  const name = leadName(track);
  const [found, crates] = await Promise.all([
    bridge.ytm.artistPage?.(name, track.artistId).catch(() => null) ?? null,
    bridge.crates?.discs(name).catch(() => []) ?? [],
  ]);
  const code = countryCode ?? countryBySong(crates, track);
  const page = withoutNamesakes(ownPage(found, track), track, crates, code);
  const own = ownDiscs(crates, track, page, code);
  const discs = mergeDiscs(track, page, own);
  const counts = new Map<string, number>();
  for (const tag of own.flatMap((d) => d.tags)) if (!BROAD.test(tag)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return {
    page,
    context: { discs, facts: catalogFacts(track, discs, page), description: agrees(page?.description, countryCode) ? page?.description : undefined, tags: [...counts].sort((a, b) => b[1] - a[1]).map(([tag]) => tag) },
  };
}

/**
 * Qué escuchar después: artistas que comparten público (primero los menos conocidos) y canciones del mismo
 * país, estilo y años. Si no hay nada de eso, lo que YouTube Music pondría a continuación.
 */
export async function nearbyMusic(bridge: AtlasBridge, track: Track, page: ArtistPage | null, context: SongContext, countryCode?: string): Promise<Nearby[]> {
  const me = normalize(leadName(track));
  const related: Nearby[] = (page?.related ?? [])
    .filter((a) => normalize(a.name) !== me)
    .sort((a, b) => (a.audience?.count ?? Infinity) - (b.audience?.count ?? Infinity))
    .slice(0, RELATED)
    .map((a) => ({ key: a.id, title: a.name, subtitle: ['Comparte público', a.audience && formatAudience(a.audience)].filter(Boolean).join(', '), thumbnail: a.thumbnail, artist: { name: a.name, id: a.id } }));
  const scene = await sceneSongs(bridge, track, context, countryCode).catch(() => []);
  const taken = new Set(related.map((r) => normalize(r.title)));
  const both = [...related, ...scene.filter((s) => !taken.has(normalize(s.track!.artist)))];
  if (both.length || !track.videoId) return both;
  const radio = await bridge.ytm.radio(track.videoId, 25).catch(() => []);
  const seen = new Set([me]);
  return radio
    .filter((t) => !seen.has(normalize(leadName(t))) && seen.add(normalize(leadName(t))))
    .slice(0, RELATED)
    .map((t) => ({ key: t.id, title: t.title, subtitle: [leadName(t), 'suele sonar después'].join(', '), thumbnail: t.thumbnail, track: t }));
}

async function sceneSongs(bridge: AtlasBridge, track: Track, context: SongContext, countryCode?: string): Promise<Nearby[]> {
  const year = Number(context.discs.find((d) => d.here)?.year ?? (track.estimatedYear ? '' : track.year)) || undefined;
  const style = context.tags[0] ?? (track.genreSource && track.genreSource !== 'ai' ? track.style : undefined);
  if (!bridge.crates || !countryCode || !year || !style) return [];
  const me = normalize(leadName(track));
  const found = await bridge.crates.dig({ countryCode, tags: [style], years: { from: year - ERA, to: year + ERA }, limit: 12 });
  const options = found.filter((d) => d.songs.length && normalize(d.artist) !== me && !isCollection(d.title)).slice(0, 6);
  // Los vídeos de las fichas tienen años: se ofrece solo lo que todavía suena.
  const alive = await Promise.all(options.map((d) => bridge.crates!.alive(d.songs[0].videoId).catch(() => false)));
  const seen = new Set<string>();
  return options
    .filter((d, i) => alive[i] && !seen.has(normalize(d.artist)) && seen.add(normalize(d.artist)))
    .slice(0, SCENE)
    .map((d) => ({ key: `disc-${d.id}`, title: d.songs[0].title, subtitle: [d.artist, countryByCode(countryCode)?.name, d.year].filter(Boolean).join(', '), track: discTrack(d, d.artist, d.songs[0], countryCode) }));
}

const discTrack = (disc: Pick<CrateDisc, 'title' | 'year'>, artist: string, song: CrateDisc['songs'][number], countryCode?: string): Track => ({
  id: `yt:${song.videoId}`,
  videoId: song.videoId,
  artist,
  title: song.title,
  album: disc.title,
  year: disc.year ? String(disc.year) : undefined,
  countryCode,
  durationSec: song.seconds || undefined,
  origin: 'ytm-search',
});

/** Las canciones de un disco, listas para sonar. */
export async function discTracks(bridge: AtlasBridge, disc: Disc, artist: string, countryCode?: string): Promise<Track[]> {
  const whole = disc.albumId ? await bridge.ytm.album?.(disc.albumId).catch(() => []) : [];
  if (whole?.length) return whole.map((t) => ({ ...t, artist: t.artist === 'Desconocido' ? artist : t.artist, countryCode: t.countryCode ?? countryCode }));
  return (disc.songs ?? []).map((song) => discTrack({ title: disc.title, year: Number(disc.year) || undefined }, artist, song, countryCode));
}

/** «Título (año, sello)», para que la IA no se invente la discografía. */
export const discLines = (discs: Disc[]): string[] => discs.slice(0, 12).map((d) => `${d.title}${d.year || d.label ? ` (${[d.year, d.label].filter(Boolean).join(', ')})` : ''}`);

/** Preguntas que tienen sentido para esta canción. Solo se responden si se pulsan. */
export function questionsFor(track: Track, discs: Disc[], country?: string, tags: string[] = []): string[] {
  const artist = leadName(track);
  const year = Number(discs.find((d) => d.here)?.year ?? (track.estimatedYear ? '' : track.year)) || undefined;
  const own = track.genreSource && track.genreSource !== 'ai' && track.style && !BROAD.test(track.style) ? track.style : undefined;
  const style = own ?? tags[0];
  return [
    country && year ? `¿Qué más se escuchaba en ${country} hacia ${year}?` : undefined,
    style ? `¿De dónde viene el estilo «${style}» y cómo se reconoce?` : undefined,
    discs.length >= 3 ? `¿Por qué disco de ${artist} conviene empezar?` : undefined,
    `¿De qué habla «${track.title.replace(/\s*[([].*$/, '').trim() || track.title}»?`,
    '¿Quién la compuso y cómo se grabó?',
  ].filter((q): q is string => Boolean(q)).slice(0, 3);
}

/** Las primeras frases enteras de un texto largo, para leer de un vistazo. */
export function opening(text: string, max = 280): string {
  const sentences = text.replace(/\s+/g, ' ').trim().match(/.+?[.!?…](?=\s+[\p{Lu}¿¡«"]|$)|.+$/gu) ?? [];
  let out = '';
  for (const sentence of sentences) {
    if (out && out.length + sentence.length > max) break;
    out = `${out} ${sentence.trim()}`.trim();
  }
  return out.length > max * 1.5 ? `${out.slice(0, max).replace(/\s+\S*$/, '')}…` : out;
}

const INSTRUMENTS: Record<string, string> = {
  'drums (drum set)': 'batería', 'drum set': 'batería', drums: 'batería', percussion: 'percusión', guitar: 'guitarra', 'electric guitar': 'guitarra eléctrica', 'acoustic guitar': 'guitarra acústica',
  'classical guitar': 'guitarra clásica', 'bass guitar': 'bajo', bass: 'bajo', 'electric bass guitar': 'bajo', 'double bass': 'contrabajo', keyboard: 'teclado', piano: 'piano', organ: 'órgano', synthesizer: 'sintetizador',
  saxophone: 'saxofón', 'alto saxophone': 'saxo alto', 'tenor saxophone': 'saxo tenor', 'baritone saxophone': 'saxo barítono', trumpet: 'trompeta', trombone: 'trombón', flute: 'flauta', clarinet: 'clarinete', violin: 'violín',
  viola: 'viola', cello: 'chelo', harp: 'arpa', accordion: 'acordeón', harmonica: 'armónica', vibraphone: 'vibráfono', 'drum machine': 'caja de ritmos', programming: 'programación',
};
/** MusicBrainz los escribe en inglés. */
export const instrumentsText = (names: string[]): string => [...new Set(names.map((n) => INSTRUMENTS[n.toLowerCase()] ?? n))].join(', ');
