import type { AtlasBridge } from '@shared/bridge';
import { COUNTRY_GEONAME } from '@shared/geonames';
import { artistLookupKey } from '@shared/musicbrainz';
import { normalize, shuffle } from '@shared/text';
import type { IndieOrder } from '@shared/bandcamp';
import type { ArtistIdentity, Track } from '@shared/types';
import { COUNTRIES, countryByCode } from '@/data/countries';
import { artistKeyOf, audienceViews, knownAudience, probeArtistFame } from './discovery';
import { formatAudience } from './format';
import { crateIdentities } from './crates';
import { indieIdentities, indieSong } from './indie';
import { describeArtist } from './identity';
import { isSingleTrack, looksLikeChannel } from './quality';

/**
 * Hallazgos: unas pocas canciones que la app sale a buscar sola, sin que nadie las pida. Cada una trae
 * su porqué, y ese porqué solo dice lo que se comprobó: cuándo salió, de dónde es o cuánta gente la oye.
 */
export interface Find {
  /** `crate`: un disco viejo del catálogo de Discogs guardado en el equipo. */
  kind: 'new' | 'cross' | 'deep' | 'crate';
  why: string;
  track: Track;
}

/** Estilos con patria, para buscarlos lejos de ella: cumbia en Japón, tango en Finlandia, gamelán en Francia. */
const TRAVELLERS: Array<{ label: string; tag: string; homes: string }> = [
  { label: 'Cumbia', tag: 'cumbia', homes: 'CO AR PE MX CL EC BO PA VE UY PY SV' },
  { label: 'Tango', tag: 'tango', homes: 'AR UY' },
  { label: 'Bossa nova', tag: 'bossa nova', homes: 'BR' },
  { label: 'Afrobeat', tag: 'afrobeat', homes: 'NG GH BJ TG' },
  { label: 'Dub', tag: 'dub', homes: 'JM GB' },
  { label: 'Klezmer', tag: 'klezmer', homes: 'IL PL UA' },
  { label: 'Flamenco', tag: 'flamenco', homes: 'ES' },
  { label: 'Fado', tag: 'fado', homes: 'PT' },
  { label: 'Surf', tag: 'surf', homes: 'US AU' },
  { label: 'Gamelán', tag: 'gamelan', homes: 'ID' },
  { label: 'Ska', tag: 'ska', homes: 'JM GB US' },
  { label: 'Forró', tag: 'forro', homes: 'BR' },
  { label: 'Raga', tag: 'raga', homes: 'IN PK BD NP LK' },
  { label: 'Krautrock', tag: 'krautrock', homes: 'DE' },
  { label: 'Canto difónico', tag: 'throat singing', homes: 'MN RU' },
  { label: 'Ethio-jazz', tag: 'ethio jazz', homes: 'ET' },
  { label: 'Salsa', tag: 'salsa', homes: 'CU PR CO VE US PA DO' },
  { label: 'City pop', tag: 'city pop', homes: 'JP' },
  { label: 'Highlife', tag: 'highlife', homes: 'GH NG' },
  { label: 'Música andina', tag: 'andean', homes: 'PE BO EC CL AR CO' },
];
/** Donde hay tanta música publicada que un hallazgo al azar no es ningún hallazgo. */
const CROWDED = new Set(['US', 'GB', 'CA', 'DE', 'FR', 'AU']);
/** Con escena propia en Bandcamp suficiente para que un estilo ajeno aparezca. */
const HOSTS = 'JP FI PL CZ SE NO DK NL BE AT CH IT ES PT GR TR HU RO RS HR SI EE LV LT UA IL ZA KE NG EG MA ID MY SG TH VN PH TW KR CN IN NZ BR AR CL MX CO PE UY CR IS IE'.split(' ');
const RECENT_DAYS = 45;
const DAY = 86_400_000;
/** En reproducciones: unos 20 mil oyentes al mes o 5 mil suscriptores. */
const SMALL = 400_000;
const TRIES = 3;

interface Plan {
  kind: Find['kind'];
  countryCode: string;
  order: IndieOrder;
  style?: { label: string; tag: string };
}

export interface FindsInput {
  /** Países de los que ya escuchó algo: se prefieren los demás. */
  heard: ReadonlySet<string>;
  /** Artistas (normalizados) que ya conoce. */
  known: ReadonlySet<string>;
  /** Lo que acaba de salir, para no repetirlo. */
  avoid?: ReadonlySet<string>;
  random?: () => number;
  now?: number;
  signal?: AbortSignal;
}

const LANDS = COUNTRIES.filter((c) => COUNTRY_GEONAME.has(c.code) && !CROWDED.has(c.code) && c.continent !== 'AN');

/** Qué se va a buscar: varios intentos por casilla, sin repetir país entre casillas. */
export function planFinds({ heard, random = Math.random }: Pick<FindsInput, 'heard' | 'random'>): Plan[][] {
  const used = new Set<string>();
  const take = (codes: string[]): string | undefined => {
    const free = shuffle(codes.filter((c) => !used.has(c)), random);
    const code = free.find((c) => !heard.has(c)) ?? free[0];
    if (code) used.add(code);
    return code;
  };
  const styles = shuffle(TRAVELLERS, random);
  const lands = LANDS.map((c) => c.code);
  const slot = (kind: Plan['kind'], order: IndieOrder) =>
    Array.from({ length: TRIES }, (): Plan | null => {
      const style = kind === 'cross' ? styles.pop() : undefined;
      const homes = style?.homes.split(' ');
      const countryCode = take(homes ? HOSTS.filter((c) => !homes.includes(c)) : kind === 'new' ? HOSTS : lands);
      return countryCode ? { kind, order, countryCode, style } : null;
    }).filter((p): p is Plan => p !== null);
  return [slot('new', 'new'), slot('cross', 'top'), slot('deep', 'rand'), slot('cross', 'top')];
}

const dayOf = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('es', { day: 'numeric', month: 'long', timeZone: 'UTC' });

async function tryPlan(bridge: AtlasBridge, plan: Plan, input: FindsInput): Promise<Find | null> {
  const now = input.now ?? Date.now();
  const country = countryByCode(plan.countryCode)!;
  let list = await bridge.indie!.releases({ countryCode: plan.countryCode, tag: plan.style?.tag, order: plan.order }).catch(() => []);
  if (plan.kind === 'new') {
    list = list.filter((r) => {
      const age = r.date ? now - Date.parse(r.date) : NaN;
      return age >= 0 && age <= RECENT_DAYS * DAY;
    });
  }
  const dates = new Map(list.map((r) => [r.url, r.date]));
  const artists = indieIdentities([{ tag: plan.style?.tag, list }], { countryCode: plan.countryCode, tags: [], popularity: 'any' })
    // Sin sello de por medio: solo así el lugar es el del artista.
    .filter((a) => a.countryCode && a.name.length < 60 && !input.known.has(normalize(a.name)) && !input.avoid?.has(artistLookupKey(a.name)));
  for (const artist of shuffle(artists, input.random).slice(0, 4)) {
    if (input.signal?.aborted) return null;
    const song = await indieSong(bridge, artist, (t) => isSingleTrack(t) && !looksLikeChannel(t.artist));
    if (!song) continue;
    await probeArtistFame(bridge, [song.artist], input.signal, undefined, new Map(song.artistId ? [[artistKeyOf(song.artist), { youtubeId: song.artistId }]] : [])).catch(() => undefined);
    const audience = song.audience ?? knownAudience(song.artist);
    if (plan.kind === 'deep' && audience && audienceViews(audience) > SMALL) continue;
    return { kind: plan.kind, why: reason(plan, artist, country.name, dates.get(artist.releases![0].url), audience), track: dress(song, artist, plan, audience) };
  }
  return null;
}

function reason(plan: Plan, artist: ArtistIdentity, country: string, date: string | undefined, audience: Track['audience']): string {
  const where = artist.area ? `${artist.area}, ${country}` : country;
  if (plan.kind === 'cross') return `${plan.style!.label} hecha en ${country}`.replace(/^(Tango|Afrobeat|Dub|Klezmer|Flamenco|Fado|Surf|Gamelán|Ska|Forró|Krautrock|Canto difónico|Ethio-jazz|City pop|Highlife) hecha/, '$1 hecho');
  if (plan.kind === 'new' && date) return `Salió el ${dayOf(date)} en ${where}`;
  return audience ? `Solo ${formatAudience(audience)}. De ${where}` : `Publicado por su cuenta en ${where}`;
}

function dress(song: Track, artist: ArtistIdentity, plan: Plan, audience: Track['audience']): Track {
  const about = describeArtist(artist);
  return {
    ...song,
    countryCode: artist.countryCode,
    countrySource: 'bandcamp',
    city: artist.area,
    ...(plan.style ? { style: plan.style.label, genreSource: 'bandcamp' as const } : {}),
    ...(about ? { about, aboutSource: 'bandcamp' as const } : {}),
    aboutUrl: artist.url,
    ...(audience ? { audience } : {}),
  };
}

/** Antes de esto apenas hay vídeos; después, ya no es un disco viejo. */
const CRATE_YEARS = { from: 1950, to: 1992 };

/** Un disco viejo de un país del que aún no ha oído nada. `null` si no hay catálogo de Discogs en el equipo. */
async function tryCrate(bridge: AtlasBridge, input: FindsInput): Promise<Find | null> {
  if (!bridge.crates) return null;
  const lands = LANDS.map((c) => c.code);
  const fresh = lands.filter((c) => !input.heard.has(c));
  const discs = await bridge.crates.dig({ countries: shuffle(fresh.length ? fresh : lands, input.random).slice(0, 40), years: CRATE_YEARS, limit: 40 }).catch(() => []);
  const artists = crateIdentities(discs).filter((a) => a.name.length < 60 && !input.known.has(normalize(a.name)) && !input.avoid?.has(artistLookupKey(a.name)));
  for (const artist of shuffle(artists, input.random).slice(0, 8)) {
    if (input.signal?.aborted) return null;
    const disc = artist.releases![0];
    const country = countryByCode(artist.countryCode);
    if (!country || !disc.year) continue;
    const song = await indieSong(bridge, artist, (t) => isSingleTrack(t) && !looksLikeChannel(t.artist));
    if (!song || (song.views ?? 0) > SMALL) continue;
    const about = describeArtist(artist);
    return {
      kind: 'crate',
      why: `Disco de ${disc.year}, ${country.name}${disc.label ? `, sello ${disc.label}` : ''}`,
      track: {
        ...song, countryCode: artist.countryCode, countrySource: 'discogs', aboutUrl: artist.url,
        ...(artist.tags.length ? { style: artist.tags.at(-1), genreSource: 'discogs' as const } : {}),
        ...(about ? { about, aboutSource: 'discogs' as const } : {}),
      },
    };
  }
  return null;
}

/** Va entregando cada hallazgo en cuanto lo tiene. Si una casilla no da nada en tres intentos, se queda vacía. */
export async function findRarities(bridge: AtlasBridge, input: FindsInput, onFind: (find: Find) => void = () => {}): Promise<Find[]> {
  if (!bridge.indie) return [];
  const slots = planFinds(input);
  const found = await Promise.all(slots.map(async (plans, slot) => {
    // Con el catálogo de Discogs en el equipo, la última casilla es para un disco viejo.
    const old = slot === slots.length - 1 ? await tryCrate(bridge, input) : null;
    if (old && !input.signal?.aborted) {
      onFind(old);
      return old;
    }
    for (const plan of plans) {
      if (input.signal?.aborted) return null;
      const find = await tryPlan(bridge, plan, input);
      if (find && !input.signal?.aborted) {
        onFind(find);
        return find;
      }
    }
    return null;
  }));
  return found.filter((f): f is Find => f !== null);
}
