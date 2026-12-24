import type { AtlasBridge } from '@shared/bridge';
import type { Conditions } from '@shared/conditions';
import { genreFamily, genreId } from '@shared/genreTree';
import { normalize } from '@shared/text';
import { leadArtist, songKey } from '@shared/trackMatch';
import type { Track } from '@shared/types';
import type { WikiDoc } from '@shared/wikiPages';
import { plainText, readDoc } from '@shared/wikiSongs';
import { countryByCode } from '@/data/countries';
import { applyPopularity, type Criteria } from './discovery';
import { chooseTrackIdentity, identifyArtists, identityKey } from './identity';
import type { Interpretation } from './interpret';
import { lackPhrases, lineupKey, lineupOf, playsSound, speaksOf, type Lineup } from './lineup';
import { placeScope } from './placeFilter';
import { isSingleTrack, looksLikeChannel } from './quality';
import { matchesGenre } from './relevance';
import type { SoundFacts } from './soundProof';

/**
 * Encontrar por cómo suena alguien. Ningún buscador de música entiende «sin guitarras», pero las
 * enciclopedias lo cuentan («a guitarless trio»). De ahí salen los grupos, y de YouTube Music sus canciones.
 */

async function eachOf<T>(items: T[], workers: number, run: (item: T) => Promise<void>, stop: () => boolean) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, async () => {
    while (next < items.length && !stop()) await run(items[next++]);
  }));
}

/** Los estilos de la ficha del artículo, en minúsculas. */
function stylesOf(text: string): string[] {
  const field = /^\s*\|\s*(?:genres?|g[eé]neros?)\s*=\s*([\s\S]*?)(?=^\s*\|\s*[\p{L}_ ]+=|^\s*\}\})/imu.exec(text)?.[1] ?? '';
  const flat = field.replace(/\{\{\s*(?:hlist|flatlist|plainlist|ubl|unbulleted list|nowrap)\s*\|?/gi, ' ').replace(/\}\}/g, ' ').replace(/<br\s*\/?>|\n|\*|•/gi, ', ').replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2');
  return plainText(flat).split(/\s*[,;|/]\s*/).map((s) => s.trim().toLowerCase()).filter((s) => s.length > 1 && s.length < 40).slice(0, 10);
}

interface Found { name: string; url: string; lineup: Lineup; styles: string[]; says: string }

export async function findBySound(options: {
  bridge: AtlasBridge; conditions: Conditions; interp: Interpretation; criteria: Criteria; facts: SoundFacts;
  signal?: AbortSignal; exclude: (t: Track) => boolean; onUpdate: (tracks: Track[]) => void;
  /** YouTube Music no contestó por este artista. */
  onSilence?: () => void;
}): Promise<Track[]> {
  const { bridge, conditions, interp, criteria, facts, signal } = options;
  const pages = bridge.knowledge?.pages;
  if (!pages) return [];
  const stop = () => Boolean(signal?.aborted);
  const genres = interp.genres ?? [];
  const scope = placeScope(criteria, interp);
  const place = scope.strict.length === 1 ? countryByCode(scope.strict[0]) : undefined;
  const first = conditions.without[0];
  const queries = [
    ...lackPhrases(first.id, 'en').slice(0, 9).map((phrase) => ({ lang: 'en' as const, search: [`"${phrase}"`, genres[0] ?? '', first.id === 'voice' ? '' : 'band', place?.nameEn ?? ''].filter(Boolean).join(' ') })),
    ...lackPhrases(first.id, 'es').slice(0, 3).map((phrase) => ({ lang: 'es' as const, search: [`"${phrase}"`, genres[0] ?? '', first.id === 'voice' ? '' : 'banda', place?.name ?? ''].filter(Boolean).join(' ') })),
  ];
  const found = new Map<string, Found>();
  // «Rock» también es el indie o el metal: lo dice el árbol de géneros, no el nombre.
  const family = new Set(genres.flatMap((g) => { const id = genreId(g); return id ? genreFamily(id) : []; }));
  const belongs = (styles: string[]) => matchesGenre(styles, genres) || styles.some((s) => { const id = genreId(s); return Boolean(id && family.has(id)); });
  const read = (page: WikiDoc) => {
    const lineup = lineupOf(page);
    if (!lineup || !page.text) return;
    const doc = readDoc(page.title, page.text, page.description);
    if (doc.kind !== 'artist') return;
    // Lo que se cuenta de una persona («esa noche tocó sin guitarra») no describe sus grabaciones.
    if (lineup.solo) return;
    const all = conditions.without.map((s) => playsSound(lineup, s));
    if (!all.every((p) => p.how === 'none')) return;
    // «Con piano» también tiene que constar.
    const played = conditions.with.map((s) => playsSound(lineup, s));
    if (!played.every((p) => p.how === 'main' || p.how === 'some')) return;
    const styles = stylesOf(doc.text);
    if (genres.length && !belongs(styles.length ? styles : [normalize(doc.lead.slice(0, 400))])) return;
    const key = lineupKey(doc.name);
    if (found.has(key)) return;
    facts.lineups.set(key, lineup);
    found.set(key, { name: doc.name, url: page.url, lineup, styles, says: (played[0] ?? all[0]).line ?? '' });
  };
  // Artículos enteros: de a pocos, para no bajar decenas de megas.
  await eachOf(queries, 3, async (q) => { (await pages({ ...q, limit: 14, text: true }).catch(() => [])).forEach(read); }, stop);
  if (stop() || !found.size) return [];

  const artists = [...found.values()].slice(0, Math.max(16, criteria.count + 6));
  // De dónde es cada uno: si se pidió un lugar, sin eso no entra.
  const lookup = identifyArtists(bridge, artists.map((a) => a.name), { signal, places: scope.strict.length ? scope.strict : undefined }).catch(() => new Map<string, null>());
  // Sin un lugar pedido, el país solo adorna: no se hace esperar a la primera canción por él.
  let known: Awaited<typeof lookup> = new Map();
  const settled = lookup.then((found) => { known = found; });
  if (scope.strict.length) await settled;
  const years = interp.intent?.released ?? (interp.decade || criteria.decade ? { from: Number(interp.decade || criteria.decade), to: Number(interp.decade || criteria.decade) + 9 } : undefined);
  // Con lugar obligatorio, no gastamos consultas en YouTube Music para artistas que el catálogo ya descartó.
  const candidates = scope.strict.length
    ? artists.filter((a) => Boolean(known.get(identityKey(a.name))?.some((id) => id.countryCode && scope.strict.includes(id.countryCode))))
    : artists;
  const out: Track[] = [];
  // Con la lista llena se deja de preguntar: tras un centenar de consultas seguidas YouTube corta la conexión.
  const enough = criteria.count + 4;
  const silent = (): Track[] => { options.onSilence?.(); return []; };
  const hasArtistSongs = typeof bridge.ytm.artistSongs === 'function';
  await eachOf(candidates, 4, async (a) => {
    const own = (list: Track[]) => list.filter((t) => t.videoId && !t.nameShared && leadArtist(a.name, t.artist) && isSingleTrack(t) && speaksOf(a.lineup, t) && !looksLikeChannel(t.artist) && !options.exclude(t));
    let artistFailed = false;
    const rawSongs = hasArtistSongs
      ? await bridge.ytm.artistSongs(a.name, 12, undefined, years).catch(() => { artistFailed = true; options.onSilence?.(); return [] as Track[]; })
      : await bridge.ytm.search(a.name, { limit: 12, kinds: ['song'] }).catch(silent);
    let songs = own(rawSongs);
    if (!songs.length && !years && hasArtistSongs && !artistFailed && !stop()) {
      songs = own(await bridge.ytm.search(a.name, { limit: 12, kinds: ['song'] }).catch(silent));
    }
    const titles = new Set<string>();
    for (const t of applyPopularity(songs, criteria.popularity, 0).kept) {
      if (titles.size >= 2 || titles.has(songKey(t.title))) continue;
      const who = chooseTrackIdentity(known.get(identityKey(a.name)), t, scope.strict);
      const code = who?.certain && !who.ambiguous ? who.identity.countryCode : undefined;
      if (scope.strict.length && !(code && scope.strict.includes(code))) return;
      titles.add(songKey(t.title));
      out.push({
        ...t, origin: t.origin ?? 'ytm-search', note: 'Wikipedia describe así a este artista',
        ...(a.styles[0] ? { style: a.styles.find((s) => matchesGenre([s], genres)) ?? a.styles[0], genreSource: 'wikipedia' as const } : genres.length ? { genreSource: 'wikipedia' as const } : {}),
        ...(code ? { countryCode: code, countrySource: who!.identity.source ?? 'musicbrainz' } : {}),
        ...(conditions.with.length ? { match: { tier: 'strong' as const, why: [`Wikipedia: ${a.says}`] } } : {}),
      });
    }
    if (titles.size && !stop()) options.onUpdate([...out]);
  }, () => stop() || out.length >= enough);
  // Una de cada artista antes que la segunda de nadie.
  const turn = new Map<string, number>();
  return out.map((t) => { const k = lineupKey(t.artist); const n = turn.get(k) ?? 0; turn.set(k, n + 1); return { t, n }; }).sort((x, y) => x.n - y.n).map((x) => x.t);
}

/**
 * Más canciones de los artistas que ya encajan. Para una duración o un tempo es lo que más rinde: quien
 * tiene una pieza de doce minutos suele tener otras. Lo que se sabe del artista vale para todas las suyas.
 */
export async function moreFrom(options: { bridge: AtlasBridge; conditions: Conditions; from: Track[]; need: number; have: Set<string>; signal?: AbortSignal; length?: { min?: number; max?: number }; avoid: string[] }): Promise<Track[]> {
  const { bridge, conditions, signal } = options;
  const byArtist = new Map<string, Track>();
  for (const t of options.from) {
    if (conditions.without.length && t.sound?.state !== 'ok') continue;
    if (!byArtist.has(lineupKey(t.artist))) byArtist.set(lineupKey(t.artist), t);
  }
  const out: Track[] = [];
  const inside = (s: number) => (options.length?.min === undefined || s >= options.length.min) && (options.length?.max === undefined || s <= options.length.max);
  await eachOf([...byArtist.values()].slice(0, 18), 4, async (sibling) => {
    const name = sibling.artist.split(',')[0].trim();
    const songs = await bridge.ytm.artistSongs(name, 40, sibling.artistId).catch(() => [] as Track[]);
    let taken = 0;
    for (const t of songs) {
      const key = `${normalize(name)}|${songKey(t.title)}`;
      if (taken >= 3 || options.have.has(key) || !t.videoId || !leadArtist(name, t.artist) || !isSingleTrack(t, { length: options.length })) continue;
      if (options.length && !(t.durationSec && inside(t.durationSec))) continue;
      options.have.add(key);
      taken++;
      const { countryCode, countrySource, countryUnchecked, city, cityUnchecked, style, genreSource, about, aboutSource, aboutUrl, match } = sibling;
      out.push({ ...t, countryCode, countrySource, countryUnchecked, city, cityUnchecked, style, genreSource, about, aboutSource, aboutUrl, match, note: 'De un artista que ya cumplía' });
    }
  }, () => Boolean(signal?.aborted) || out.length >= options.need * 3);
  return out;
}
