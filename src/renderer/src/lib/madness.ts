import { PicksReader, type AiJob } from '@shared/aiTasks';
import type { AtlasBridge } from '@shared/bridge';
import { artistLookupKey } from '@shared/musicbrainz';
import { normalize, shuffle } from '@shared/text';
import type { Popularity, Track } from '@shared/types';
import { inYears, type Years } from '@shared/searchIntent';
import { countryByCode, type ContinentCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { crateIdentities } from './crates';
import { activeAi, runAi } from './ai';
import { audienceViews, resolveOnYouTube } from './discovery';
import { findRarities } from './finds';
import { indieSong } from './indie';
import { cardsOf, crossOf, freeStyles, isActive, type Mix } from './mix';
import { isSingleTrack, looksLikeChannel } from './quality';
import { releaseFits } from './relevance';

/**
 * «✦ Locura»: una playlist global de máxima variedad donde ninguna canción consecutiva
 * repite artista, país, continente, estilo ni década cuando hay alternativas disponibles.
 * Mezcla en paralelo hallazgos reales (Bandcamp, cruces raros, Discogs), escenas de
 * distintos continentes y, si hay IA conectada, comodines de contraste extremo.
 */
export type MadnessFlavor = 'balanced' | 'wild' | 'rarities';

export const MADNESS_FLAVORS: Array<{ id: MadnessFlavor; label: string; hint: string }> = [
  { id: 'balanced', label: 'Equilibrada', hint: 'Contraste de países, épocas y rareza' },
  { id: 'wild', label: 'Salvaje', hint: 'Cruces imposibles y giros radicales' },
  { id: 'rarities', label: 'Solo rarezas', hint: 'Joyas poco oídas de todo el mundo' },
];

export interface MadnessOptions {
  bridge: AtlasBridge;
  count: number;
  flavor?: MadnessFlavor;
  /** «Tu mezcla»: qué escenas entran. */
  mix?: Mix;
  avoidArtists?: readonly string[];
  heard?: ReadonlySet<string>;
  known?: ReadonlySet<string>;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  onPartial?: (tracks: Track[]) => void;
  random?: () => number;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

export interface MadnessResult {
  tracks: Track[];
  countries: string[];
  usedAi: boolean;
  /** Quedó corta porque YouTube dejó de contestar, no porque no hubiera más. */
  stalled: boolean;
}

const leadOf = (track: Track) => (track.artist.split(',')[0] ?? track.artist).trim();
const artistKey = (track: Track) => normalize(leadOf(track));
const continentOf = (track: Track): ContinentCode | undefined =>
  track.countryCode ? countryByCode(track.countryCode)?.continent : undefined;
const styleKey = (track: Track) => normalize(track.style ?? '');
const decadeOf = (track: Track): string => {
  const year = Number(track.year);
  return Number.isFinite(year) && year >= 1900 ? String(Math.floor(year / 10) * 10) : '';
};

/** Máximo alcance permitido cuando se pide «Solo rarezas» y el servicio informa cifra. */
const RARITY_MAX_VIEWS = 250_000;
const RARITY_MAX_AUDIENCE_VIEWS = 900_000;

function fitsRarity(track: Track): boolean {
  if (track.views !== undefined && track.views > RARITY_MAX_VIEWS) return false;
  if (track.audience && audienceViews(track.audience) > RARITY_MAX_AUDIENCE_VIEWS) return false;
  return true;
}

/**
 * Secuenciador greedy anti-monotonía: ordena las canciones para maximizar la distancia
 * de artista, país, continente, estilo y década respecto a la canción anterior (y la anteúltima).
 */
export function sequenceForMaxVariety(tracks: Track[], random: () => number = Math.random): Track[] {
  if (tracks.length <= 2) return [...tracks];
  const pool = shuffle(tracks, random);
  const out: Track[] = [pool.shift()!];

  const penalty = (candidate: Track, prev: Track, weight: number): number => {
    let p = 0;
    const ca = artistKey(candidate);
    if (ca && ca === artistKey(prev)) p -= 200 * weight;
    if (candidate.countryCode && candidate.countryCode === prev.countryCode) p -= 100 * weight;
    const cc = continentOf(candidate);
    if (cc && cc === continentOf(prev)) p -= 45 * weight;
    const cs = styleKey(candidate);
    if (cs && cs === styleKey(prev)) p -= 35 * weight;
    const cd = decadeOf(candidate);
    if (cd && cd === decadeOf(prev)) p -= 25 * weight;
    return p;
  };

  while (pool.length) {
    const prev = out[out.length - 1];
    const beforePrev = out.length >= 2 ? out[out.length - 2] : undefined;
    let bestIdx = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const candidate = pool[i];
      let score = penalty(candidate, prev, 1) + random() * 4;
      if (beforePrev) score += penalty(candidate, beforePrev, 0.35);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    out.push(pool.splice(bestIdx, 1)[0]);
  }
  return out;
}

/**
 * Buscar «rock uruguayo» también trae a The Beatles. El catálogo de la app dice de dónde es cada artista: quien
 * consta en otro país se va, quien consta en este va primero, y de quien no consta se admite que no se sabe.
 */
async function fromThere(bridge: AtlasBridge, found: Track[], code: string): Promise<Track[]> {
  const known = await bridge.catalog?.identify(found.map((t) => ({ name: leadOf(t), youtubeId: t.artistId }))).catch(() => undefined) ?? {};
  const sure: Track[] = [];
  const unknown: Track[] = [];
  for (const track of found) {
    const own = known[artistLookupKey(leadOf(track))]?.map((a) => a.countryCode ?? a.countryHint).filter(Boolean) ?? [];
    if (own.includes(code)) sure.push({ ...track, countryCode: code, countrySource: 'wikidata' });
    else if (!own.length) unknown.push({ ...track, countryCode: track.countryCode ?? code, countryUnchecked: true });
  }
  return [...sure, ...unknown];
}

interface SceneCard {
  code: string;
  label: string;
  query: string;
  tags: string[];
  cross?: boolean;
}

/**
 * Baraja escenas: primero una por país, alternando continentes y con lo que no se ha oído por delante;
 * después, las demás de cada país.
 */
function deal(all: SceneCard[], heard: ReadonlySet<string>, random: () => number): SceneCard[] {
  const byCountry = new Map<string, SceneCard[]>();
  for (const card of all) byCountry.set(card.code, [...(byCountry.get(card.code) ?? []), card]);
  const byContinent = new Map<ContinentCode, Array<{ code: string; cards: SceneCard[] }>>();
  for (const code of shuffle([...byCountry.keys()], random)) {
    const info = countryByCode(code);
    if (!info || info.continent === 'AN') continue;
    const cards = shuffle(byCountry.get(code)!, random);
    byContinent.set(info.continent, [...(byContinent.get(info.continent) ?? []), { code, cards }]);
  }
  const lands = [...byContinent.values()].map((list) => [...list].sort((a, b) => Number(heard.has(a.code)) - Number(heard.has(b.code))));
  const deck: SceneCard[] = [];
  for (let depth = 0, more = true; more; depth++) {
    more = false;
    for (let turn = 0, any = true; any; turn++) {
      any = false;
      for (const list of shuffle(lands, random)) {
        if (turn >= list.length) continue;
        any = true;
        const card = list[turn].cards[depth];
        if (!card) continue;
        more = true;
        deck.push(card);
      }
    }
  }
  return deck;
}

/** Todas las escenas del atlas. Alcanza para cualquier cantidad sin repetir búsqueda. */
export function sceneDeck(heard: ReadonlySet<string>, random: () => number): SceneCard[] {
  return deal(Object.entries(SCENES).flatMap(([code, scenes]) => scenes.map(({ label, query, tags }) => ({ code, label, query, tags }))), heard, random);
}

/** El mazo de una mezcla: sus escenas y, con caos o estilos sin país, un cruce cada cuatro. */
function mixDeck(mix: Mix, count: number, heard: ReadonlySet<string>, random: () => number): SceneCard[] {
  const deck = deal(cardsOf(mix).map((c) => ({ code: c.place, label: c.style, query: c.query, tags: c.tags })), heard, random);
  if (!mix.moods.includes('chaos') && !freeStyles(mix).length) return deck;
  const wanted = deck.length ? Math.ceil(count / 3) : count * 2;
  const crosses = new Map<string, SceneCard>();
  for (let i = 0; i < wanted * 4 && crosses.size < wanted; i++) {
    const c = crossOf(mix, random);
    if (!c) break;
    crosses.set(c.query, { code: c.place, label: c.style, query: c.query, tags: c.tags, cross: true });
  }
  [...crosses.values()].forEach((card, i) => deck.splice(Math.min(i * 4 + 3, deck.length), 0, card));
  return deck;
}

/** La década que se añade a la consulta: una cualquiera del rango, para no pedir siempre la misma. */
function decadeWords({ from, to }: Years, random: () => number): string {
  const decade = Math.floor((from + Math.floor(random() * (to - from + 1))) / 10) * 10;
  return decade >= 2000 ? `años ${decade}` : `años ${decade % 100}`;
}

function flavorPopularity(flavor: MadnessFlavor): Popularity {
  if (flavor === 'rarities') return 'hidden';
  if (flavor === 'wild') return 'cult';
  return 'any';
}

function aiPromptForFlavor(flavor: MadnessFlavor): string {
  if (flavor === 'rarities') {
    return 'Locura musical extrema y rara: elige joyas muy poco conocidas, caras B, autoediciones y escenas locales de países, continentes, décadas e idiomas completamente distintos. Nunca repitas país, estilo ni década.';
  }
  if (flavor === 'wild') {
    return 'Locura musical salvaje: cruces imposibles, instrumentación insólita, giros radicales de energía, humor o psicodelia. Mezcla continentes, épocas e idiomas distintos sin repetir jamás país, estilo ni década.';
  }
  return 'Locura musical global: arma una mezcla sorprendentemente variada saltando entre continentes, décadas (de los 60 a hoy), idiomas, géneros e intensidades distintas, combinando joyas raras con algunos hallazgos icónicos.';
}

/** Búsquedas de escenas a la vez. */
const LANES = 4;
/** Con unas cien consultas seguidas YouTube deja de contestar a esa conexión: de aquí no se pasa. */
const MAX_SEARCHES = 45;
/** Pasado este tiempo no se abren más búsquedas: lo que falte sale de lo que ya se encontró. */
const PATIENCE = 30_000;
/** Fechar canciones cuesta más consultas. */
const DATED_PATIENCE = 40_000;
/** Lo que pesa en el presupuesto pedir las canciones de un artista. */
const ARTIST_COST = 3;
/** Del presupuesto, lo más que se va en fechar: el resto queda para abrir escenas, o la lista sale corta. */
const DATING_BUDGET = 30;
/** Tantas escenas seguidas sin nada son un servicio caído, no mala suerte. */
const GIVE_UP = 12;
/** Si YouTube frena, se espera un poco y se sigue con otra escena; tras tantos fallos, se deja. */
const BREATH = 3_000;
/** Si no contesta tantas veces, está frenando esta conexión: insistir solo alarga la espera. */
const MAX_FAILURES = 16;

export async function buildMadness(opts: MadnessOptions): Promise<MadnessResult> {
  const {
    bridge,
    count = 20,
    flavor = 'balanced',
    signal,
    onProgress,
    onPartial,
  } = opts;
  const random = opts.random ?? Math.random;
  const now = opts.now ?? Date.now;
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const mix = opts.mix && isActive(opts.mix) ? opts.mix : undefined;
  const years = mix?.years ?? undefined;
  const rare = flavor === 'rarities' || Boolean(mix?.moods.includes('rare'));
  const until = now() + (years ? DATED_PATIENCE : PATIENCE);
  const heard = opts.heard ?? new Set<string>();
  const known = opts.known ?? new Set<string>();
  const avoid = new Set((opts.avoidArtists ?? []).map((a) => normalize(a)).filter(Boolean));

  const seenIds = new Set<string>();
  const seenArtists = new Set<string>();
  /** Rarezas e ideas de la IA: entran siempre. Las escenas completan lo que falte. */
  const finds: Track[] = [];
  const scenes: Track[] = [];
  /** Lo que sobró de cada búsqueda, por si el mazo no alcanza. */
  const spares: Track[] = [];
  /** Con años pedidos, lo que no dice cuándo salió: solo entra si no alcanza. */
  const undated: Track[] = [];
  const perCountry = new Map<string, number>();
  const missing = () => count - finds.length - scenes.length;
  let usedAi = false;

  // Lo que ya está a la vista no cambia de sitio mientras llegan más: solo se agrega al final.
  const shown: Track[] = [];
  const emit = (track: Track) => {
    if (signal?.aborted || shown.length >= count) return;
    shown.push(track);
    onPartial?.([...shown]);
  };

  const accept = (track: Track, into: Track[], perPlace = Infinity): boolean => {
    // Una vez lleno el cupo, no se aceptan tardías que desplacen en `chosen` a canciones ya emitidas.
    if (missing() <= 0) return false;
    if (!isSingleTrack(track) || looksLikeChannel(track.artist)) return false;
    if (seenIds.has(track.id)) return false;
    const ak = artistKey(track);
    if (!ak || seenArtists.has(ak) || avoid.has(ak)) return false;
    if (rare && !fitsRarity(track)) return false;
    const place = track.countryCode ?? '';
    if ((perCountry.get(place) ?? 0) >= perPlace) return false;
    seenIds.add(track.id);
    seenArtists.add(ak);
    perCountry.set(place, (perCountry.get(place) ?? 0) + 1);
    into.push(track);
    emit(track);
    return true;
  };

  onProgress?.(
    mix
      ? 'Armando tu mezcla…'
      : flavor === 'rarities'
      ? 'Buscando rarezas en todos los continentes…'
      : flavor === 'wild'
        ? 'Cruzando fronteras y estilos improbables…'
        : 'Saltando entre continentes, décadas y escenas…',
  );

  const tasks: Array<Promise<void>> = [];

  // 1) Hallazgos reales de Bandcamp, cruces improbables y discos viejos. Cada vuelta trae cuatro como mucho:
  // para listas largas se dan varias, y cada una evita los países que ya salieron.
  const open = !mix || (mix.moods.includes('rare') && !mix.moods.includes('psych') && !mix.families.length && !mix.styles.length && !years);
  if (bridge.indie && open) {
    tasks.push(
      (async () => {
        const rounds = Math.max(1, Math.ceil(count / (flavor === 'balanced' ? 15 : 10)));
        for (let round = 0; round < rounds && !signal?.aborted && now() < until; round++) {
          await findRarities(
            bridge,
            { heard: new Set([...heard, ...perCountry.keys()]), known, avoid: new Set([...avoid, ...seenArtists]), random, signal },
            (find) => {
              if (!signal?.aborted) accept({ ...find.track, note: find.track.note || find.why }, finds);
            },
          ).catch(() => []);
        }
      })(),
    );
  }

  // 2) Las escenas del atlas, una por país, hasta completar lo que se pidió.
  const deck = mix ? mixDeck(mix, count, heard, random) : sceneDeck(heard, random);
  let empty = 0;
  let failures = 0;
  let searches = 0;
  let dating = 0;
  const retries = new WeakMap<SceneCard, number>();
  const MAX_CARD_RETRIES = 2;
  // Una por búsqueda da más países, pero en listas largas son demasiadas consultas. Con pocas tarjetas, cada una da más.
  const base = count > 20 ? 2 : 1;
  const each = mix ? Math.max(base, Math.ceil(count / Math.max(1, deck.length))) : base;
  const perPlace = mix ? Math.max(2, Math.ceil(count / Math.max(1, new Set(deck.map((c) => c.code)).size))) : 2;
  const busy = () => missing() > 0 && searches < MAX_SEARCHES && now() < until && !signal?.aborted;
  // Reserva síncrona antes de cualquier await para no rebasar MAX_SEARCHES entre lanes concurrentes.
  const reserve = (cost = 1): boolean => {
    if (missing() <= 0 || now() >= until || signal?.aborted || searches + cost > MAX_SEARCHES) return false;
    searches += cost;
    return true;
  };

  const dress = (card: SceneCard, t: Track): Track => ({
    ...t,
    style: card.cross ? card.label : t.style ?? card.label,
    // Un cruce no se da por hecho: se dice que se buscó.
    note: card.cross ? `Cruce buscado: ${card.label.toLowerCase()} en ${countryByCode(card.code)?.name ?? card.code}` : t.note ?? card.label,
    origin: t.origin ?? 'ytm-search',
  });

  /** Discos fechados del catálogo local: el año es el de la edición original. */
  const dig = async (card: SceneCard): Promise<number> => {
    if (!years || !bridge.crates || !card.tags.length) return 0;
    const discs = await bridge.crates.dig({ countryCode: card.code, tags: card.tags, years, limit: 20 }).catch(() => []);
    const counted = { ...bridge, ytm: { search: (...args: Parameters<AtlasBridge['ytm']['search']>) => (reserve(1) ? bridge.ytm.search(...args) : Promise.resolve([])) } } as AtlasBridge;
    let taken = 0;
    let tries = 0;
    for (const artist of shuffle(crateIdentities(discs), random)) {
      if (taken >= each || tries > each || !busy()) break;
      const key = normalize(artist.name);
      if (seenArtists.has(key) || avoid.has(key)) continue;
      tries++;
      const song = await indieSong(counted, artist, (t) => isSingleTrack(t) && !looksLikeChannel(t.artist) && releaseFits(t, years));
      if (!song) continue;
      const sure = artist.countryCode === card.code;
      const track = dress(card, { ...song, countryCode: card.code, countrySource: sure ? 'discogs' : undefined, countryUnchecked: sure ? undefined : true, aboutUrl: artist.url });
      if (accept(track, scenes, perPlace)) taken++;
    }
    return taken;
  };

  /** La búsqueda casi nunca trae año: se le piden al artista canciones de esos años. */
  const dated = async (card: SceneCard, candidates: Track[], wanted: number) => {
    let taken = 0;
    const fresh = candidates.filter((t) => !seenArtists.has(artistKey(t)) && !avoid.has(artistKey(t)));
    for (const track of fresh.slice(0, Math.max(2, wanted))) {
      if (taken >= wanted || dating + ARTIST_COST > DATING_BUDGET || !reserve(ARTIST_COST)) break;
      dating += ARTIST_COST;
      const songs = await bridge.ytm.artistSongs(leadOf(track), 20, track.artistId, years).catch(() => []);
      const fits = shuffle(songs.filter((s) => releaseFits(s, years)), random);
      const { countryCode, countrySource, countryUnchecked } = track;
      if (fits.some((s) => accept(dress(card, { ...s, countryCode, countrySource, countryUnchecked }), scenes, perPlace))) taken++;
    }
  };

  const lane = async () => {
    while (empty < GIVE_UP && failures < MAX_FAILURES && busy()) {
      const card = deck.shift();
      if (!card) return;
      let taken = await dig(card);
      if (taken >= each) {
        empty = 0;
        continue;
      }
      if (!reserve(1)) return;
      const query = years ? `${card.query} ${decadeWords(years, random)}` : card.query;
      const found = await bridge.ytm.search(query, { limit: 20, kinds: ['song'] }).catch(() => null);
      if (signal?.aborted) return;
      if (!found) {
        failures++;
        const tried = (retries.get(card) ?? 0) + 1;
        retries.set(card, tried);
        // La escena vuelve al mazo con un tope: en una mezcla pequeña no se reencola infinitamente.
        if (tried <= MAX_CARD_RETRIES) deck.push(card);
        await wait(BREATH);
        continue;
      }
      const mixed = (await fromThere(bridge, shuffle(found, random), card.code)).map((t) => dress(card, t));
      // Lo que no se conoce va antes; pidiendo rarezas, además, lo menos oído.
      let picks = [...mixed].sort((a, b) =>
        Number(known.has(artistKey(a))) - Number(known.has(artistKey(b)))
        || Number(Boolean(a.countryUnchecked)) - Number(Boolean(b.countryUnchecked))
        || (rare ? (a.views ?? RARITY_MAX_VIEWS) - (b.views ?? RARITY_MAX_VIEWS) : 0));
      let unknown: Track[] = [];
      if (years) {
        unknown = picks.filter((t) => !t.year && releaseFits(t, years, true));
        picks = picks.filter((t) => releaseFits(t, years));
        undated.push(...unknown);
      }
      const rest = picks.filter((t) => !(taken < each && missing() > 0 && accept(t, scenes, perPlace) && ++taken));
      if (years && taken < each) await dated(card, unknown, each - taken);
      empty = found.length ? 0 : empty + 1;
      spares.push(...(mix ? rest : rest.slice(0, 6)));
    }
  };
  for (let i = 0; i < LANES; i++) tasks.push(lane());

  // 3) Comodines de contraste extremo con IA (opcional, si el usuario tiene una conectada).
  // La IA no conoce los filtros de una mezcla.
  const ai = mix ? null : activeAi();
  if (ai && !signal?.aborted) {
    const job: AiJob = {
      task: 'picks',
      input: {
        text: aiPromptForFlavor(flavor).slice(0, 295),
        popularity: flavorPopularity(flavor),
        count: Math.min(12, Math.max(6, Math.ceil(count * 0.5))),
        lean: true,
        avoidArtists: [...avoid].slice(0, 60),
      },
    };
    tasks.push(
      (async () => {
        try {
          const res = await runAi(job, { signal });
          const reader = new PicksReader();
          reader.push(res.text);
          if (!reader.picks.length) return;
          usedAi = true;
          for (const pick of shuffle(reader.picks, random).slice(0, 12)) {
            if (signal?.aborted || missing() <= 0) break;
            const resolved = await resolveOnYouTube(bridge, pick.artist, pick.title).catch(() => null);
            if (signal?.aborted || missing() <= 0) break;
            if (!resolved) continue;
            const candidate: Track = {
              ...resolved,
              year: resolved.year ?? pick.year,
              estimatedYear: !resolved.year && Boolean(pick.year),
              countryCode: resolved.countryCode ?? pick.countryCode,
              city: pick.city ?? resolved.city,
              cityUnchecked: Boolean(pick.city) || undefined,
              style: pick.genre ?? resolved.style,
              bpm: pick.bpm,
              bpmSource: pick.bpm ? 'ai' : undefined,
              instruments: pick.instruments,
              instrumentsSource: pick.instruments?.length ? 'ai' : undefined,
              origin: 'ai',
              note: pick.why ?? (pick.genre && pick.countryCode ? `${pick.genre} · ${countryByCode(pick.countryCode)?.name ?? pick.countryCode}` : `Propuesta de ${ai.label}`),
            };
            accept(candidate, finds);
          }
        } catch {
          // Si la IA falla o se corta, las otras fuentes siguen completando la mezcla.
        }
      })(),
    );
  }

  await Promise.allSettled(tasks);

  // Si el mazo o el tiempo no alcanzaron, se completa con lo que sobró, repitiendo países lo menos posible.
  for (const pool of [spares, undated]) {
    for (const cap of [2, 3, Infinity]) {
      for (const track of pool) {
        if (missing() <= 0 || signal?.aborted) break;
        accept(track, scenes, cap);
      }
    }
  }

  const chosen = [...finds, ...scenes].slice(0, count);
  // Con años pedidos, lo que no tiene fecha queda al final.
  const sure = years ? chosen.filter((t) => t.year && inYears(t.year, years)) : chosen;
  const ordered = [...sequenceForMaxVariety(sure, random), ...sequenceForMaxVariety(chosen.filter((t) => !sure.includes(t)), random)];
  const countries = [...new Set(ordered.map((t) => t.countryCode).filter((c): c is string => Boolean(c)))];
  return { tracks: ordered, countries, usedAi, stalled: ordered.length < count && failures > 0 };
}
