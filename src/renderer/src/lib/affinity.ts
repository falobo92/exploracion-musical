import type { AtlasBridge } from '@shared/bridge';
import type { TaggedSong } from '@shared/listenbrainz';
import { plausibleTags } from '@shared/genreEra';
import { inYears } from '@shared/searchIntent';
import { normalize } from '@shared/text';
import { namesTheme, type Theme } from '@shared/themes';
import { leadArtist, sameArtist, songKey } from '@shared/trackMatch';
import type { AiPick, Evidence, EvidenceSource, Popularity, Track } from '@shared/types';
import { COUNTRIES, countryByCode } from '@/data/countries';
import { applyPopularity, artistKeyOf, resolveOnYouTube } from './discovery';
import { artistReferences, chooseTrackIdentity, describeArtist, genresOf, identifyArtists, identityKey, identitySource, identityUrl } from './identity';
import { namesCountry, type Interpretation } from './interpret';
import type { LeftOut, WhyOut } from './leftOut';
import { formsOf, type Premise } from './premise';
import { isHateMusic, isSingleTrack, isUsefulList, listFitsExclusion, looksLikeChannel, mentionsAny } from './quality';
import { matchesGenre } from './relevance';

/**
 * Los caminos paralelos de una búsqueda por tema. Ninguno demuestra por sí solo que una canción cumpla lo
 * pedido, y ninguno la descarta: cada uno deja una señal con su motivo. Con dos señales independientes la
 * canción es muy afín; con una, queda para explorar. Solo sale lo que un dato contradice.
 */
export type SignalKind = 'list' | 'scene' | 'title' | 'tag' | 'catalog' | 'near' | 'ai' | 'radio' | 'related';

export interface Signal {
  kind: SignalKind;
  /** «Lista «Punk antisistema»»: se lee en la fila. */
  says: string;
  source?: EvidenceSource;
}

/** Cuánto dice cada camino. Las palabras de un título o el estilo de una lista dicen menos que lo demás. */
const WEIGHT: Record<SignalKind, number> = { near: 1.4, tag: 1.3, catalog: 1.2, list: 1.1, ai: 1, related: 1, title: 0.8, radio: 0.8, scene: 0.7 };

export interface AffinityOptions {
  bridge: AtlasBridge;
  premise: Premise;
  interp: Interpretation;
  count: number;
  popularity: Popularity;
  /** Países de los que pueden ser los artistas, si se eligieron aparte de la frase. */
  artistsFrom?: string[];
  /** Tu IA propone canciones: se buscan en cuanto las escribe. */
  picks?: (onPick: (pick: AiPick) => void) => Promise<void>;
  /** Canciones que una fuente une con un tema vecino («de protesta» para «antisistema»). */
  neighbours?: (onSong: (track: Track, theme: Theme) => void) => Promise<void>;
  /** Qué buscar, si ya se sabe. */
  plans?: { lists: string[]; songs: string[] };
  /** Estilos hermanos: canciones cuyo título los nombra. */
  kin?: Array<{ query: string; word: string; says: string }>;
  /**
   * Quien no consta de dónde es espera fuera: `always`, siempre (lejos de la cuna de un estilo, lo probable es
   * que sea de allí); `titles`, si además solo lo trae una palabra de su título. Lo que propone tu IA y los
   * estilos hermanos, que son de otra parte, no esperan.
   */
  placed?: 'always' | 'titles';
  /** Cuánto se espera a los caminos sin IA, en ms. */
  patience?: number;
  exclude?: (t: Track) => boolean;
  variant?: number;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  onUpdate?: (tracks: Track[]) => void;
}

export interface AffinityResult {
  tracks: Track[];
  leftOut: LeftOut[];
  method: string;
  /** Ningún camino contestó. */
  silent: boolean;
}

interface Candidate {
  track: Track;
  signals: Signal[];
  /** La lista o el título nombran el estilo pedido. */
  styled?: boolean;
  order: number;
}

const uniq = <T>(items: T[]): T[] => [...new Set(items)];
const flat = (s: string) => ` ${normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const songOf = (t: Pick<Track, 'artist' | 'title'>) => `${artistKeyOf(t.artist)}|${songKey(t.title)}`;
/** «⚔️ROCK RADICAL VASCO ☠ PUNK | Playlist» → «Rock radical vasco punk». */
const tidy = (title: string): string => {
  const clean = title.replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, ' ').replace(/\s*\|\s*playlist\s*$/i, '').replace(/\s+/g, ' ').trim() || title;
  return clean === clean.toUpperCase() && clean.length > 12 ? clean[0] + clean.slice(1).toLowerCase() : clean;
};
const playlistUrl = (id: string) => `https://music.youtube.com/playlist?list=${id.replace(/^VL/, '')}`;

/** ¿El texto nombra ese estilo? «Anarcopunk latino» nombra «anarcopunk»; «Punk» a secas, no «punk político». */
const namesAll = (text: string, words: string) => {
  const has = flat(text);
  return flat(words).trim().split(' ').filter((w) => w.length > 2).every((w) => has.includes(` ${w.replace(/s$/, '')}`));
};

/** Lo que se busca, dicho de varias maneras: la frase, el tema con otras palabras y sus escenas. */
export function plansFor(premise: Premise, interp: Interpretation): { lists: string[]; songs: string[] } {
  const themes = interp.themes ?? [];
  // Los estilos con el nombre que se les da; ni el tema, ni el lugar, ni «Todos menos Chile».
  const named = interp.chips.filter((c) => premise.genres.some((g) => flat(g).trim().split(' ').some((w) => w.length > 2 && flat(c).includes(` ${w} `))) && !themes.some((t) => t.label === c)).map((c) => c.split(' / ')[0]);
  const styles = premise.genres.length ? (named.length ? named.slice(0, 2) : premise.genres.slice(0, 1)) : [];
  const style = styles.join(' ');
  const where = [...premise.places, ...premise.artistPlaces][0];
  const place = countryByCode(where)?.name.replace(/\s*\([^)]*\)/, '') ?? '';
  const join = (...parts: string[]) => parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  // Lo que no se quiere no se busca: nombrarlo lo traería.
  const text = premise.text.replace(/\s*,?\s*(?:pero\s+)?(?:que\s+)?\b(?:excepto|salvo|menos|except|excluding|without|but not|sin|no\s+(?:sean?|quiero|tengan?))\b.*$/i, '').trim() || themes[0]?.es[0] || premise.text;
  if (interp.likeTo) return { lists: [`similar a ${interp.likeTo}`, `${interp.likeTo} y más`], songs: [] };
  // Las escenas que comparten el estilo pedido van primero: «anarcopunk» para «punk antisistema».
  const scenes = themes.flatMap((t) => t.scenes).filter((s) => !mentionsAny(s, interp.avoid));
  const ofStyle = scenes.filter((s) => premise.genres.some((g) => flat(s).includes(normalize(g).split(/[ -]/)[0])));
  const lists = uniq([
    text,
    ...themes.flatMap((t) => [join(style || 'música', t.es[0], place), join(style || 'songs', t.en[0])]),
    ...(premise.genres.length && ofStyle.length ? ofStyle : scenes).slice(0, 3).map((s) => join(s, place)),
    ...(text === premise.text ? interp.queries.slice(0, themes.length ? 1 : 3) : []),
  ].map((q) => q.trim()).filter(Boolean));
  const songs = uniq([text, ...themes.flatMap((t) => [join(style, t.es[0], place), join(style, t.es[1] ?? '', place), join(style, t.en[0])])]).filter((q) => q.length > 2);
  return { lists: lists.slice(0, 6), songs: songs.slice(0, 3) };
}

export async function findAffinities(options: AffinityOptions): Promise<AffinityResult> {
  const { bridge, premise, interp, count, popularity, signal } = options;
  const aborted = () => Boolean(signal?.aborted);
  const themes = interp.themes ?? [];
  const loose = premise.terms.filter((t) => !themes.some((theme) => namesTheme(t, theme) || theme.es[0] === t));
  const pool = new Map<string, Candidate>();
  const lost: LeftOut[] = [];
  /** En qué listas aparece cada artista, aunque sea con otra canción. */
  const listsOf = new Map<string, Map<string, { source: EvidenceSource; direct: boolean }>>();
  let answered = 0;
  let lists = 0;
  const wantedPlaces = premise.artistPlaces.length ? premise.artistPlaces : premise.places;
  const avoid = interp.avoid;
  const placeWords = [...premise.places, ...premise.artistPlaces];

  /** ¿Lo dice? Con un tema conocido, vale cualquiera de sus formas; si no, todas las palabras pedidas. */
  const saysIt = (text: string): boolean => {
    const has = flat(text);
    if (interp.likeTo) return has.includes(flat(interp.likeTo));
    if (themes.length) return themes.some((t) => namesTheme(text, t));
    return loose.length > 0 && loose.every((t) => formsOf(t).some((f) => has.includes(` ${f.replace(/s$/, '')}`)));
  };
  const saysStyle = (text: string) => !premise.genres.length || premise.genres.some((g) => namesAll(text, g) || flat(text).includes(flat(g)));
  const saysPlace = (text: string) => !placeWords.length || namesCountry(text, placeWords);
  const sceneIn = (text: string) => themes.flatMap((t) => t.scenes).find((s) => namesAll(text, s));

  // Sin grabación de YouTube solo pasa lo que otro camino conoce con nombre y apellido: se busca al tocarla.
  const usable = (t: Track) => Boolean(t.videoId || t.id.startsWith('later:') || t.spotifyUri) && !isHateMusic(t.artist, [], t.title) && !(interp.likeTo && sameArtist(t.artist.split(',')[0], interp.likeTo)) && !/^\d{1,2}\s*[-.]/.test(t.artist) && isSingleTrack(t) && (t.kind !== 'video' || !looksLikeChannel(t.artist)) && !options.exclude?.(t);
  const add = (t: Track, sign: Signal | null, extra: { styled?: boolean } = {}): void => {
    if (!usable(t)) return;
    const key = songOf(t);
    let c = pool.get(key);
    if (!c) pool.set(key, (c = { track: t, signals: [], order: pool.size }));
    else if (!c.track.videoId && t.videoId) c.track = t;
    if (extra.styled) c.styled = true;
    // Dos listas distintas son dos personas distintas; la misma razón repetida no suma.
    if (sign && !c.signals.some((s) => s.says === sign.says) && c.signals.filter((s) => s.kind === sign.kind).length < 2) c.signals.push(sign);
  };

  /* ───────── Quién es cada uno ───────── */
  const who = new Map<string, NonNullable<Awaited<ReturnType<typeof identifyArtists>> extends Map<string, infer V> ? V : never>>();
  const asked = new Set<string>();
  let identifying: Promise<unknown> = Promise.resolve();
  const identify = () => {
    const names = uniq([...pool.values()].filter((c) => c.signals.length).map((c) => c.track.artist.split(',')[0].trim())).filter((n) => !asked.has(identityKey(n))).slice(0, 80 - asked.size);
    if (!names.length || aborted()) return;
    names.forEach((n) => asked.add(identityKey(n)));
    const references = artistReferences([...pool.values()].map((c) => c.track));
    const job = identifyArtists(bridge, names, { signal, references, places: wantedPlaces, onChunk: (found) => {
      for (const [k, v] of found) if (v) who.set(k, v);
      emit();
    } }).catch(() => undefined);
    identifying = Promise.all([identifying, job]);
  };

  const kinSays = new Set((options.kin ?? []).map((k) => k.says));
  const kinOf = (signals: Signal[], placed: 'always' | 'titles') => placed === 'always' && signals.some((s) => kinSays.has(s.says)) && !signals.some((s) => s.kind === 'title');

  /* ───────── Qué tan afín es ───────── */
  interface Judged { track: Track; score: number; strong: boolean; order: number }
  const judge = (c: Candidate): Judged | { track: Track; why: WhyOut } => {
    let track = c.track;
    const chosen = chooseTrackIdentity(who.get(identityKey(track.artist.split(',')[0])), track, wantedPlaces);
    const known = chosen && !chosen.ambiguous ? chosen.identity : undefined;
    const signals = [...c.signals];
    // El mismo artista, en otra lista armada por otra persona: no es casualidad.
    const other = signals.length ? [...(listsOf.get(artistKeyOf(track.artist)) ?? [])].filter(([title]) => !signals.some((s) => s.says.includes(title))).sort((a, b) => Number(b[1].direct) - Number(a[1].direct))[0] : undefined;
    if (other) signals.push({ kind: other[1].direct ? 'list' : 'scene', says: `Su autor está en la lista «${other[0]}»`, source: other[1].source });
    let facts = 0;
    let gaps = 0;
    if (known) {
      const source = identitySource(known);
      const about = describeArtist(known);
      track = {
        ...track,
        ...(chosen!.certain && known.countryCode ? { countryCode: known.countryCode, countrySource: source, countryUnchecked: undefined } : {}),
        ...(known.area && !track.city ? { city: known.area } : {}),
        ...(about ? { about, aboutSource: source, aboutUrl: identityUrl(known) } : {}),
      };
      const tags = plausibleTags(known);
      if (isHateMusic(known.name, tags)) return { track, why: 'other' };
      if (avoid.length && tags.some((tag) => mentionsAny(tag, avoid))) return { track, why: 'genre' };
      const telling = themes.flatMap((t) => t.tags).find((tag) => tags.some((x) => flat(x).includes(` ${tag} `)));
      if (telling && !signals.some((s) => s.kind === 'tag')) {
        const url = identityUrl(known);
        signals.push({ kind: 'catalog', says: `Hace ${telling}`, source: url ? { label: `${known.name}, en su ficha`, url, says: `Hace ${telling}` } : undefined });
      }
      if (premise.genres.length) {
        if (matchesGenre([...tags, ...genresOf(known)], premise.genres)) {
          facts++;
          track = { ...track, genreSource: source };
        } else if (tags.length && !c.styled) return { track, why: 'genre' };
        else gaps++;
      }
    } else if (premise.genres.length && !c.styled) gaps++;
    const from = options.artistsFrom?.length ? options.artistsFrom : wantedPlaces;
    if (from.length) {
      if (track.countryCode && !track.countryUnchecked) {
        // «Películas chilenas»: el país es de la película, y la canción puede ser de cualquiera.
        if (from.includes(track.countryCode)) facts++;
        else if (options.artistsFrom?.length || premise.artistPlaces.length || !c.signals.some((s) => s.kind === 'list' || s.kind === 'ai')) return { track, why: 'country' };
        else gaps++;
      } else if (options.placed && !(track.countryHint && track.origin === 'ai' && from.includes(track.countryHint)) && !kinOf(signals, options.placed) && (options.placed === 'always' || signals.every((s) => s.kind === 'title'))) return { track, why: 'unsure' };
      else gaps++;
    }
    if (premise.years) {
      const year = track.year && !track.estimatedYear ? track.year : undefined;
      if (year && !inYears(year, premise.years)) return { track, why: 'year' };
      if (year) facts++;
      else gaps++;
    }
    if (!signals.length) return { track, why: 'unproven' };
    const weight = signals.reduce((sum, s) => sum + WEIGHT[s.kind], 0);
    // Hace falta algo que hable del tema, no solo de un estilo unido a él, y algo más que lo respalde.
    const direct = signals.some((s) => s.kind !== 'scene' && s.kind !== 'catalog');
    const strong = !gaps && direct && (signals.length >= 2 || (facts > 0 && weight >= 1 && signals.some((s) => s.kind !== 'ai' && s.kind !== 'scene')));
    return { track: { ...track, evidence: evidenceFor(premise.text, track, signals, strong), match: { tier: strong ? 'strong' : 'maybe', why: signals.sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind]).map((s) => s.says) } }, score: weight + facts * 0.5 - gaps * 0.4 - (track.kind === 'video' ? 0.6 : 0), strong, order: c.order };
  };

  /** Lo que hay hasta ahora, de lo más afín a lo que menos, sin que un artista o una lista lo llenen todo. */
  let unfit = new Set<string>();
  const build = (): Track[] => {
    const rows = [...pool.values()].map(judge).filter((r): r is Judged => 'score' in r);
    rows.sort((a, b) => Number(b.strong) - Number(a.strong) || b.score - a.score || a.order - b.order);
    const fit = new Set(applyPopularity(rows.map((r) => r.track), popularity, count).kept.map((t) => t.id));
    unfit = new Set(rows.map((r) => r.track.id).filter((id) => !fit.has(id)));
    const byArtist = new Map<string, number>();
    const byReason = new Map<string, number>();
    const first: Track[] = [];
    const later: Track[] = [];
    for (const { track } of rows) {
      if (!fit.has(track.id)) continue;
      const artist = artistKeyOf(track.artist);
      const reason = track.match!.why[0];
      const n = byArtist.get(artist) ?? 0;
      const m = byReason.get(reason) ?? 0;
      if (n >= (count <= 20 ? 2 : 3)) continue;
      byArtist.set(artist, n + 1);
      byReason.set(reason, m + 1);
      (n >= (count <= 12 ? 1 : 2) || m >= Math.max(3, Math.ceil(count / 6)) ? later : first).push(track);
    }
    return [...first, ...later].sort((a, b) => Number(b.match!.tier === 'strong') - Number(a.match!.tier === 'strong'));
  };
  let queued: ReturnType<typeof setTimeout> | undefined;
  const emit = () => {
    if (queued || aborted()) return;
    // Varios caminos contestan casi a la vez: se pinta una sola vez.
    queued = setTimeout(() => { queued = undefined; if (!aborted()) options.onUpdate?.(build()); }, 120);
  };
  const arrived = () => { answered++; identify(); emit(); };
  const step = (job: () => Promise<void>) => job().catch(() => undefined);

  /* ───────── Los caminos ───────── */
  const plans = options.plans ?? plansFor(premise, interp);
  const rotate = <T>(items: T[]) => { const by = (options.variant ?? 0) % Math.max(1, items.length); return [...items.slice(by), ...items.slice(0, by)]; };

  /** Listas hechas por personas: quien las armó ya decidió qué canciones hablan de eso. */
  const fromLists = async () => {
    const seen = new Set<string>();
    await Promise.all(plans.lists.map((query) => step(async () => {
      const found = (await bridge.ytm.searchPlaylists(query, 8)).filter((l) => isUsefulList(l.title) && listFitsExclusion(l.title, avoid) && !mentionsAny(l.title, avoid));
      answered++;
      if (aborted()) return;
      const rated = found.map((l) => ({ l, direct: saysIt(l.title), scene: sceneIn(l.title), place: saysPlace(l.title), style: saysStyle(l.title) }))
        .filter((r) => r.direct || r.scene)
        .sort((a, b) => Number(b.direct) - Number(a.direct) || Number(b.place) + Number(b.style) - Number(a.place) - Number(a.style));
      const chosen = rotate(rated).filter(({ l }) => !seen.has(l.id) && !seen.has(normalize(l.title))).slice(0, 2);
      chosen.forEach(({ l }) => { seen.add(l.id); seen.add(normalize(l.title)); });
      await Promise.all(chosen.map(({ l, direct, scene, style }) => step(async () => {
        const tracks = await bridge.ytm.playlistTracks(l.id, 60);
        if (aborted()) return;
        // Una lista de un solo artista es su discografía, se llame como se llame.
        const counts = new Map<string, number>();
        for (const t of tracks) counts.set(artistKeyOf(t.artist), (counts.get(artistKeyOf(t.artist)) ?? 0) + 1);
        if (tracks.length >= 4 && Math.max(0, ...counts.values()) > tracks.length * 0.5) return;
        // Hay listas «antisistema» que son propaganda neonazi: basta una banda conocida de esas para saber de cuál se trata.
        if (tracks.some((t) => isHateMusic(t.artist, [], t.title))) return;
        lists++;
        options.onProgress?.(`Escuchando la lista «${l.title}»…`);
        const name = tidy(l.title);
        const says = `Lista «${name}»`;
        const source = { label: `Lista «${name}», en YouTube Music`, url: playlistUrl(l.id), says: direct ? 'La armó una persona sobre lo que pediste' : `La armó una persona sobre ${scene}, un estilo muy unido a ese tema` };
        for (const artist of counts.keys()) listsOf.set(artist, (listsOf.get(artist) ?? new Map<string, { source: EvidenceSource; direct: boolean }>()).set(name, { source, direct }));
        // Primero las grabaciones del catálogo: en un vídeo, el «artista» suele ser quien lo subió.
        for (const t of tracks.filter(usable).sort((x, y) => Number(x.kind === 'video') - Number(y.kind === 'video')).slice(0, 24)) {
          add({ ...t, origin: 'ytm-playlist', note: `De la lista «${l.title}», armada por una persona` }, { kind: direct ? 'list' : 'scene', says, source }, { styled: premise.genres.length > 0 && style });
          if (saysIt(t.title)) add(t, titleSign(t));
        }
        arrived();
      })));
    })));
  };
  const titleSign = (t: Track): Signal => ({ kind: 'title', says: 'Lo dice su título', source: t.videoId ? { label: 'La grabación, en YouTube Music', url: `https://music.youtube.com/watch?v=${t.videoId}`, says: `Se llama «${t.title}»` } : undefined });

  /** Canciones que se llaman así. Lo que solo aparece por sus palabras espera otra señal. */
  const fromTitles = async () => {
    await Promise.all(plans.songs.map((query) => step(async () => {
      const found = await bridge.ytm.search(query, { limit: 25, kinds: ['song'] });
      if (aborted()) return;
      for (const t of found) add({ ...t, origin: t.origin ?? 'ytm-search', note: `Encontrada buscando «${query}»` }, saysIt(t.title) ? titleSign(t) : saysIt(t.album ?? '') ? { kind: 'title', says: `Lo dice su disco, «${t.album}»` } : null, { styled: premise.genres.length > 0 && saysStyle(`${t.title} ${t.album ?? ''}`) });
      arrived();
    })));
  };

  const fromKin = async () => {
    await Promise.all((options.kin ?? []).map(({ query, word, says }) => step(async () => {
      const found = await bridge.ytm.search(query, { limit: 20, kinds: ['song'] });
      if (aborted()) return;
      for (const t of found) if (flat(`${t.title} ${t.album ?? ''}`).includes(flat(word)) && (word.includes('cumbia') || !/\b(?:cumbia|salsa|bolero|merengue)\b/i.test(t.title))) add({ ...t, origin: t.origin ?? 'ytm-search', note: `Encontrada buscando «${query}»` }, { kind: 'scene', says });
      arrived();
    })));
  };

  let resolving = 0;
  let refused = 0;
  const waiting: Array<() => void> = [];
  /** Como mucho seis grabaciones buscándose a la vez. */
  const locate = async (artist: string, title: string, other?: Track): Promise<Track | null> => {
    const later = (): Track => ({ ...other, id: other?.id ?? `later:${artistKeyOf(artist)}:${songKey(title)}`, artist, title, videoId: undefined, unheard: true });
    if (resolving >= 6) await new Promise<void>((next) => waiting.push(next));
    resolving++;
    try {
      // Si YouTube dejó de contestar, insistir solo lo empeora.
      if (aborted()) return null;
      if (refused >= 4) return later();
      const found = await resolveOnYouTube(bridge, artist, title);
      refused = 0;
      return found;
    } catch {
      refused++;
      return aborted() ? null : later();
    } finally {
      resolving--;
      waiting.shift()?.();
    }
  };

  /** Las listas públicas de Spotify: otra gente y otro buscador, así que valen como segunda opinión. Solo con tu conexión oficial. */
  const fromSpotify = async () => {
    const search = bridge.spotify?.searchPlaylists;
    if (!search) return;
    const seen = new Set<string>();
    const wanted: Array<{ t: Track; sign: Signal; styled: boolean }> = [];
    // Un cupo de Spotify es para todas tus apps: pocas consultas y bien elegidas.
    await Promise.all(plans.lists.slice(0, 2).map((query) => step(async () => {
      const found = (await search(query, 8)).filter((l) => isUsefulList(l.title) && listFitsExclusion(l.title, avoid) && !mentionsAny(l.title, avoid) && !seen.has(l.id));
      const chosen = rotate(found.map((l) => ({ l, direct: saysIt(l.title), scene: sceneIn(l.title), style: saysStyle(l.title) })).filter((r) => r.direct || r.scene).sort((a, b) => Number(b.direct) - Number(a.direct))).slice(0, 2);
      chosen.forEach(({ l }) => seen.add(l.id));
      await Promise.all(chosen.map(({ l, direct, style }) => step(async () => {
        const tracks = await bridge.spotify.playlistTracks(l.id, 50);
        const counts = new Map<string, number>();
        for (const t of tracks) counts.set(artistKeyOf(t.artist), (counts.get(artistKeyOf(t.artist)) ?? 0) + 1);
        if (aborted() || (tracks.length >= 4 && Math.max(0, ...counts.values()) > tracks.length * 0.5) || tracks.some((t) => isHateMusic(t.artist, [], t.title))) return;
        lists++;
        const name = tidy(l.title);
        const source = { label: `Lista «${name}», en Spotify`, url: l.url ?? `https://open.spotify.com/playlist/${l.id}`, says: 'La armó una persona' };
        for (const artist of counts.keys()) listsOf.set(artist, (listsOf.get(artist) ?? new Map<string, { source: EvidenceSource; direct: boolean }>()).set(name, { source, direct }));
        const sign: Signal = { kind: direct ? 'list' : 'scene', says: `Lista «${name}», en Spotify`, source };
        for (const t of tracks) {
          if (pool.has(songOf(t))) add({ ...pool.get(songOf(t))!.track }, sign);
          else wanted.push({ t, sign, styled: premise.genres.length > 0 && style });
        }
        arrived();
      })));
    })));
    // Primero quien ya apareció por otro camino, y un artista cada vez.
    const artists = new Set<string>();
    const picked = wanted.sort((a, b) => (listsOf.get(artistKeyOf(b.t.artist))?.size ?? 0) - (listsOf.get(artistKeyOf(a.t.artist))?.size ?? 0))
      .filter(({ t }) => { const key = artistKeyOf(t.artist); return !artists.has(key) && Boolean(artists.add(key)); }).slice(0, Math.min(14, Math.ceil(count * 0.6)));
    await Promise.all(picked.map(async ({ t, sign, styled }) => {
      const found = await locate(t.artist, t.title, t);
      if (!found || aborted()) return;
      add({ ...found, spotifyUri: t.spotifyUri, year: found.year ?? t.year, origin: 'spotify', note: 'De una lista pública de Spotify' }, sign, { styled });
      arrived();
    }));
  };

  /** Lo que la comunidad de MusicBrainz etiquetó con el tema o con sus estilos. */
  const fromTags = async () => {
    if (!bridge.knowledge.tagged || !themes.length) return;
    const own = themes.flatMap((t) => [...t.tags.slice(0, 3), t.en[0]]).filter((tag) => !mentionsAny(tag, avoid)).slice(0, 5);
    // Es el camino que más se atrasa: si no contesta pronto, los demás no lo esperan.
    const songs = await Promise.race([bridge.knowledge.tagged({ tags: own, limit: 50 }), new Promise<TaggedSong[]>((r) => setTimeout(() => r([]), 9000))]);
    if (aborted()) return;
    const artists = new Set<string>();
    const countryOf = (s: TaggedSong) => COUNTRIES.find((c) => c.nameEn === s.area || c.name === s.area)?.code;
    const from = options.artistsFrom?.length ? options.artistsFrom : wantedPlaces;
    const fits = rotate(songs)
      .filter((s) => (!from.length || !countryOf(s) || from.includes(countryOf(s)!)) && (!premise.years || !s.year || inYears(s.year, premise.years)) && (!premise.genres.length || matchesGenre(s.tags, premise.genres)))
      .filter((s) => { const key = artistKeyOf(s.artist); return !artists.has(key) && Boolean(artists.add(key)); })
      .slice(0, Math.min(12, Math.ceil(count * 0.5)));
    await Promise.all(fits.map(async (s) => {
      const t = await locate(s.artist, s.title);
      if (!t || aborted()) return;
      const on = s.on === 'artist' ? 'Su autor está etiquetado' : s.on === 'release' ? 'Su disco está etiquetado' : 'Está etiquetada';
      const code = countryOf(s);
      add({ ...t, ...(code && !t.countryCode ? { countryCode: code, countrySource: 'musicbrainz' as const } : {}) },
        { kind: 'tag', says: `${on} «${s.tags[0]}»`, source: { label: `${s.artist}, en MusicBrainz`, url: s.url, says: `La comunidad lo etiqueta «${s.tags.join('», «')}»` } }, { styled: premise.genres.length > 0 });
      arrived();
    }));
  };

  const fromAi = async () => {
    const jobs: Array<Promise<void>> = [];
    await options.picks?.((pick) => {
      if (aborted() || jobs.length >= 34) return;
      if (options.artistsFrom?.length && pick.countryCode && !options.artistsFrom.includes(pick.countryCode)) return;
      jobs.push(locate(pick.artist, pick.title).then((t) => {
        if (aborted()) return;
        if (!t) return void lost.push({ why: 'missing', track: { id: `ai:${artistKeyOf(pick.artist)}:${songKey(pick.title)}`, artist: pick.artist, title: pick.title, album: pick.album, origin: 'ai', note: pick.why } });
        add({ ...t, origin: 'ai', certainty: pick.certainty, style: t.style ?? pick.genre, countryHint: pick.countryCode, note: pick.why },
          { kind: 'ai', says: pick.why ? `Tu IA: ${pick.why.replace(/\.$/, '')}` : 'La propone tu IA' }, { styled: premise.genres.length > 0 && Boolean(pick.genre && matchesGenre([pick.genre], premise.genres)) });
        // Quien ya estaba conserva su sitio, y gana la explicación.
        arrived();
      }));
    });
    await Promise.all(jobs);
  };

  /** Una fuente la une con un tema vecino: no es exactamente lo pedido, pero se puede abrir y leer. */
  const fromNeighbours = async () => {
    await options.neighbours?.((t, theme) => {
      const cited = t.evidence?.sources.find((s) => s.quote) ?? t.evidence?.sources[0];
      // Vale si la cita habla del tema, o si es una categoría de canciones sobre él. Que el artículo lo toque en otra parte, no.
      if (!/categor[ií]a/i.test(t.evidence?.claim ?? '') && !namesTheme(cited?.quote ?? '', theme)) return;
      add(t, { kind: 'near', says: `${theme.label}: ${t.evidence?.claim ?? 'lo dice Wikipedia'}`, source: cited }, { styled: premise.genres.length > 0 });
      arrived();
    });
  };

  /** Música parecida a la de alguien: sus afines y su radio. */
  const fromLikeness = async () => {
    const name = interp.likeTo;
    if (!name) return;
    const [own, page] = await Promise.all([bridge.ytm.artistSongs(name, 3).catch(() => [] as Track[]), bridge.ytm.artistPage?.(name).catch(() => null) ?? null]);
    if (aborted()) return;
    const seed = own.find((t) => t.videoId && leadArtist(name, t.artist));
    const others = (t: Track) => !sameArtist(t.artist.split(',')[0], name);
    await Promise.all([
      step(async () => {
        if (!seed?.videoId) return;
        for (const t of (await bridge.ytm.radio(seed.videoId, 40)).filter(others)) add({ ...t, origin: 'ytm-radio' }, { kind: 'radio', says: `En la radio de ${name}` });
        arrived();
      }),
      ...(page?.related ?? []).slice(0, 10).map((r) => step(async () => {
        for (const t of (await bridge.ytm.artistSongs(r.name, 3, r.id)).filter(others).slice(0, 2)) add(t, { kind: 'related', says: `${r.name} es afín a ${name}, según YouTube Music` });
        arrived();
      })),
    ]);
  };

  options.onProgress?.('Abriendo varios caminos a la vez…');
  // Ningún camino retiene a los demás: lo que no llegó a tiempo queda fuera de esta vuelta.
  const stopped = new Promise<void>((r) => signal?.addEventListener('abort', () => r(), { once: true }));
  const within = (ms: number, job: Promise<unknown>) => Promise.race([job, stopped, new Promise((r) => setTimeout(r, ms))]);
  await Promise.all([within(options.patience ?? 24_000, Promise.all([fromLists, fromTitles, fromKin, fromSpotify, fromTags, fromNeighbours, fromLikeness].map(step))), within(120_000, step(fromAi))]);
  identify();
  await within(6000, identifying);
  clearTimeout(queued);
  const tracks = aborted() ? [] : build();
  const ids = new Set(tracks.map((t) => t.id));
  for (const c of pool.values()) {
    if (ids.has(c.track.id)) continue;
    const r = judge(c);
    lost.push('score' in r ? { track: r.track, why: unfit.has(r.track.id) ? 'popularity' : 'spare' } : r);
  }
  return {
    tracks, leftOut: lost, silent: answered === 0,
    method: `En paralelo miré ${lists} ${lists === 1 ? 'lista hecha por una persona' : 'listas hechas por personas'}, títulos, etiquetas de la comunidad y las fichas de ${asked.size} artistas.${tracks.length ? ` ${tracks.filter((t) => t.match?.tier === 'strong').length} coinciden por varios caminos.` : ''}`,
  };
}

function evidenceFor(request: string, t: Track, signals: Signal[], strong: boolean): Evidence {
  const sources = signals.flatMap((s) => (s.source ? [s.source] : []));
  return {
    premise: request,
    claim: signals.map((s) => s.says).join('. '),
    context: strong ? 'Coincide por varios caminos, pero ninguna fuente lo afirma entero.' : 'Una sola señal la une con lo que pediste: escúchala con esa reserva.',
    sources: sources.filter((s, i) => sources.findIndex((o) => o.url === s.url) === i),
    match: { asked: { artist: t.artist, title: t.title }, found: { artist: t.artist, title: t.title, album: t.album }, kind: 'exact' },
    status: strong ? 'partial' : 'insufficient',
    checkedAt: Date.now(),
  };
}
