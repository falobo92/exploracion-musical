import type { AtlasBridge } from '@shared/bridge';
import type { SceneSong } from '@shared/previews';
import { artistLookupKey } from '@shared/musicbrainz';
import { normalize } from '@shared/text';
import type { Years } from '@shared/searchIntent';
import type { ArtistIdentity, Track } from '@shared/types';
import { SCENES } from '@/data/scenes';
import { countryByCode } from '@/data/countries';
import { cached } from './cache';
import { findPreview } from './discArt';
import { chooseIdentity, identifyArtists } from './identity';
import { genreStrength, onlyDuring } from './relevance';

/** Diez segundos de una canción de la escena que se propone: basta para saber si quieres más. */
export const TASTE = 10_000;

/** Un lugar y un estilo de los que se quiere oír algo. */
export interface TasteOf {
  id: string;
  style: string;
  cross?: boolean;
}

export interface Taste {
  song: SceneSong;
  /** La misma canción, lista para ponerla entera. */
  track: Track;
}

interface TasteOptions {
  years?: Years | null;
  /** Solo de quien no pudo grabarla en otra época. */
  active?: Years;
  /** Solo con el catálogo de la app, que contesta al instante. */
  local?: boolean;
  /** Ni siquiera como último recurso alguien que consta que hace otra cosa. */
  strict?: boolean;
  /** Si Apple pide pausa, no se la espera: hay otra fuente. */
  hurry?: boolean;
  skip?: ReadonlySet<string>;
}

const leadOf = (artist: string) => artist.split(/,| & | feat\.? /i)[0].trim();

/** Lo que se le pide a Apple: la búsqueda de la escena, que ya distingue «Rara» de lo raro. */
export function tasteQuery({ id, style, cross }: TasteOf): string {
  const scene = !cross && SCENES[id]?.find((s) => normalize(s.label) === normalize(style));
  return scene ? scene.query : `${style} ${countryByCode(id)?.name ?? ''}`.trim();
}

/** `sure`: consta su origen. Una nacionalidad sola es una pista, y no enseña de dónde es el artista. */
const trackOf = (song: SceneSong, of: TasteOf, sure: boolean): Track => ({
  id: `apple:${normalize(`${song.artist} ${song.title}`).replace(/\W+/g, '-')}`,
  title: song.title,
  artist: song.artist,
  album: song.album,
  thumbnail: song.art,
  durationSec: song.seconds,
  style: of.style,
  ...(sure ? { countryCode: of.id, countrySource: 'wikidata' as const } : { countryHint: of.id }),
  note: 'La del fragmento que oíste',
});

/**
 * Elige una canción de quien consta que es de ahí. Lo demás calla: en la prueba con escenas reales, lo que no constaba
 * eran sobre todo parecidos de nombre, y un fragmento equivocado presenta mal a la escena entera.
 * `skip`: lo que ya sonó en este paseo.
 */
export async function pickTaste(
  bridge: Pick<AtlasBridge, 'catalog'> & Partial<Pick<AtlasBridge, 'musicbrainz' | 'wikidata'>>,
  of: TasteOf,
  songs: SceneSong[],
  { years, active, local: localOnly, strict, skip, random = Math.random }: TasteOptions & { random?: () => number } = {},
): Promise<Taste | null> {
  // El año de Apple puede ser el de una reedición: descarta lo de fuera, pero no demuestra nada.
  const timely = songs.filter((s) => !skip?.has(s.url) && (!years || !s.year || (s.year >= years.from && s.year <= years.to))
    // Lo anterior es de otra época; lo de décadas después, una reedición.
    && (!active || !s.year || s.year >= active.from));
  if (!timely.length) return null;
  const known = await bridge.catalog?.identify(timely.map((s) => ({ name: leadOf(s.artist) }))).catch(() => undefined) ?? {};
  const candidates = new Map<string, ArtistIdentity[]>();
  const missing: string[] = [];
  const hinted = new WeakSet<ArtistIdentity>();
  const place = (a: ArtistIdentity): ArtistIdentity => {
    if (a.countryCode || !a.countryHint) return a;
    const placed = { ...a, countryCode: a.countryHint };
    hinted.add(placed);
    return placed;
  };
  const chosenFor = (song: SceneSong) => chooseIdentity(candidates.get(artistLookupKey(leadOf(song.artist))), [of.id]);
  for (const song of timely) {
    const name = leadOf(song.artist);
    const key = artistLookupKey(name);
    if (!key) continue;
    const list = known[key];
    if (list?.length) {
      candidates.set(key, list.map(place));
    } else if (!missing.some((m) => artistLookupKey(m) === key)) {
      missing.push(name);
    }
  }
  const fromHere = () => timely.filter((song) => {
    const chosen = chosenFor(song);
    return Boolean(chosen && !chosen.ambiguous && chosen.certain && chosen.identity.countryCode === of.id && (!active || onlyDuring(chosen.identity, active)));
  });
  let local = fromHere();
  // Solo si el catálogo local no confirma a nadie se pregunta fuera, que tarda varios segundos.
  if (!localOnly && !local.length && missing.length && (bridge.musicbrainz || bridge.wikidata)) {
    const fallback = await identifyArtists(bridge as AtlasBridge, missing.slice(0, 10), {
      background: true,
      places: [of.id],
    }).catch(() => new Map<string, ArtistIdentity[] | null>());
    for (const [key, list] of fallback) {
      if (list?.length && !candidates.has(key)) {
        candidates.set(key, list.map(place));
      }
    }
    local = fromHere();
  }
  // «Gamelan» en Apple también trae pop de Indonesia: primero quien consta que hace eso, después quien no se sabe.
  const tags = SCENES[of.id]?.find((s) => normalize(s.label) === normalize(of.style))?.tags ?? [];
  const fit = (song: SceneSong) => {
    const own = chosenFor(song)?.identity.tags;
    return !tags.length || !own?.length ? 1 : genreStrength(own, tags) > 0 ? 2 : 0;
  };
  const best = Math.max(...local.map(fit));
  if (strict && best === 0) return null;
  local = local.filter((song) => fit(song) === best);
  // Apple ordena por afinidad: más allá de las primeras, lo que llega se parece solo en el nombre.
  const pool = local.slice(0, 8);
  const song = pool[Math.floor(random() * pool.length)];
  if (!song) return null;
  const identity = chosenFor(song)?.identity;
  return { song, track: trackOf(song, of, Boolean(identity && !hinted.has(identity))) };
}

const DAY = 86_400_000;
export async function findTaste(bridge: AtlasBridge, of: TasteOf, options?: TasteOptions): Promise<Taste | null> {
  const query = tasteQuery(of);
  const songs = await cached(JSON.stringify(['taste.v1', query]), 7 * DAY, async () => {
    if (options?.hurry && !findPreview.free()) throw new Error('Apple pide una pausa.');
    return findPreview.scene(query);
  }, (list) => list.length > 0);
  return pickTaste(bridge, of, songs, options);
}
