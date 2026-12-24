import { creditsDeny } from './soundProof';
import type { ArtistIdentity, ArtistLookup, Track } from '@shared/types';
import { IDENTIFY_BATCH, musicBrainzRetryAt } from '@shared/musicbrainz';
import { plausibleTags } from '@shared/genreEra';
import { bridge } from '@/platform/bridge';
import { artistKey, useLibrary } from '@/stores/library';
import { useExplore, type LateTrackUpdate } from '@/stores/explore';
import { artistKeyOf, knownAudience, probeArtistFame } from './discovery';
import { underReview } from './leftOut';
import { distinctiveName } from './catalog';
import { countryByAi, countryGuessed } from './origins';
import { artistReferences, chooseIdentity, chooseTrackIdentity, describeArtist, genresOf, identifyArtists, identityKey, identitySource, identityUrl, knownIdentities, resolveAreaCountries } from './identity';

/**
 * Una cola de fondo para artistas y créditos. Mientras MusicBrainz está ocupado se
 * aceptan nuevos trabajos, pero un único temporizador despierta la cola al recuperarse.
 */
const pending = new Map<string, ArtistLookup>();
const creditPending = new Map<string, Pick<Track, 'artist' | 'title'>>();
const MAX_RETRIES = 4;
/** Intentos de créditos por pista antes de dejarla (vuelve a probarse en otra exploración). */
const MAX_CREDIT_TRIES = 3;
const creditTries = new Map<string, number>();
let running = false;
let pausedUntil = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

const listeners = new Set<() => void>();
/** Avisa cuando cambia lo que la cola está averiguando. */
export const onArtistQueue = (listener: () => void): void => void listeners.add(listener);
const notify = () => listeners.forEach((listener) => listener());
/** Los artistas por los que se está preguntando. Si la cola se rindió, ninguno. */
export const artistsInQueue = (): ReadonlySet<string> => new Set(running || retryTimer ? pending.keys() : []);
/** Lo que pide la lista que se está mirando pasa delante de una importación. */
let urgent = new Set<string>();

export function queueArtists(lookups: ArtistLookup[]): void {
  const added = new Set<string>();
  for (const lookup of lookups) {
    const key = artistKey(lookup.name);
    if (!key || !identityKey(lookup.name)) continue;
    added.add(key);
    if (!pending.has(key)) pending.set(key, lookup);
  }
  if (!added.size) return;
  urgent = added;
  wake(true);
}

/** Pregunta a los catálogos por los artistas cuyo país solo dijo la IA: sin eso, el pasaporte no los sella. */
export function confirmGuesses(tracks: Track[], max = 40): void {
  const cache = useLibrary.getState().artistCountry;
  const guessed = tracks.filter((t) => countryGuessed(t) && !(t.artistId && cache[t.artistId]) && !cache[artistKey(t.artist)]);
  const references = artistReferences(guessed);
  const lookups = new Map(guessed.map((t) => [artistKey(t.artist), references.get(identityKey(t.artist)) ?? { name: t.artist }]));
  queueArtists([...lookups.values()].slice(0, max));
}

export function resumeArtists(): void {
  if (pending.size) wake(false);
}

/** Con trabajo nuevo, Wikidata puede contestar aunque MusicBrainz siga en pausa. */
function wake(fresh: boolean): void {
  if (fresh && bridge.wikidata && retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    pausedUntil = 0;
  }
  void drain();
}

function artistDetails(list?: ArtistIdentity[], track?: Track): LateTrackUpdate | undefined {
  const chosen = track ? chooseTrackIdentity(list, track) : chooseIdentity(list);
  if (!chosen || chosen.ambiguous) return;
  const { identity } = chosen;
  return {
    countryCode: chosen.certain ? identity.countryCode : undefined,
    city: identity.area,
    places: identity.places,
    about: describeArtist(identity),
    ...(genresOf(identity).length ? { genreTags: plausibleTags(identity) } : {}),
    countrySource: chosen.certain ? identitySource(identity) : undefined,
    aboutSource: identitySource(identity),
    aboutUrl: identityUrl(identity),
  };
}

export function locateArtists(tracks: Track[], max = 50): void {
  const cache = useLibrary.getState().artistCountry;
  const explore = useExplore.getState();
  const listed = underReview(useExplore.getState());
  const visible = new Set(listed.map((t) => t.id));
  const references = artistReferences([...listed, ...tracks]);
  const profiles = knownIdentities(listed.map((t) => t.artist), references);
  const cachedUpdates: Record<string, LateTrackUpdate> = {};
  let added = 0;
  for (const t of tracks) {
    const key = artistKey(t.artist);
    const lookup = identityKey(t.artist);
    if (!key || key === 'desconocido' || !lookup) continue;
    // Antes se guardaba '' para siempre, incluso tras una búsqueda incompleta.
    const known = t.countryCode && !t.countryUnchecked && !countryByAi(t) ? t.countryCode
      : (t.artistId && cache[t.artistId]) || (Object.hasOwn(cache, key) && cache[key]);
    if (known) {
      // Una lista guardada puede tener el país sin la ficha que llegó en segundo plano.
      if (!visible.has(t.id)) continue;
      const details = artistDetails(profiles.get(lookup), t);
      cachedUpdates[t.id] = details?.countryCode === known ? details : { countryCode: known };
    } else if (added < max && !pending.has(key)) {
      pending.set(key, references.get(lookup) ?? { name: t.artist });
      added++;
    }
  }
  if (Object.keys(cachedUpdates).length) explore.applyLateFilter(cachedUpdates);
  if (added && bridge.wikidata && retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    pausedUntil = 0;
  }
  enrichCredits(tracks);
}

/** El público de cada artista que se ve en la lista, según YouTube Music. Se recuerda en el equipo. */
export async function measureAudience(tracks: Track[]): Promise<void> {
  const pendingAudience = tracks.filter((t) => !t.audience && !(t.nameShared && !t.artistId));
  if (!bridge.ytm.artists || !pendingAudience.length) return;
  const channels = artistReferences(pendingAudience);
  const names = [...new Map(pendingAudience.map((t) => [artistKeyOf(t.artist), t.artist.split(',')[0].trim()])).values()];
  const publish = () => {
    const patches = new Map<string, Partial<Track>>();
    for (const t of underReview(useExplore.getState())) {
      const audience = t.audience ? undefined : knownAudience(t.artist);
      if (audience && !(t.nameShared && !t.artistId)) patches.set(t.id, { audience });
    }
    if (patches.size) useExplore.getState().patchTracks(patches);
  };
  // De a doce: la lista se va completando sin repintarse por cada artista.
  for (let i = 0; i < names.length; i += 12) {
    await probeArtistFame(bridge, names.slice(i, i + 12), undefined, undefined, channels).catch(() => undefined);
    publish();
  }
}

/** Un reintento manual despierta la cola aunque se haya quedado esperando a otro trabajo. */
export function retryArtistVerification(tracks: Track[]): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = undefined;
  pausedUntil = 0;
  // El cliente comprueba el plazo de MusicBrainz antes de hacer una petición de red.
  locateArtists(tracks.filter((t) => t.countryUnchecked));
}

/** Se comprueban primero los países y luego los créditos de las pistas sin instrumentos. */
export function enrichCredits(tracks: Track[], max = 2): void {
  const sounds = Boolean(useExplore.getState().note?.conditions?.without.length);
  // Si se excluyó un sonido, los créditos deciden: se miran más, primero los de las que nada confirma.
  if (sounds) {
    max = 12;
    tracks = [...tracks].filter((t) => t.sound?.state !== 'ok');
  }
  if (bridge.musicbrainz?.credits) {
    let added = 0;
    for (const t of tracks) {
      if (added >= max) break;
      if (t.instrumentsSource === 'verified' || (t.instruments?.length && !sounds) || creditPending.has(t.id)) continue;
      creditPending.set(t.id, { artist: t.artist, title: t.title });
      added++;
    }
  }
  void drain();
}

async function checkArtists(): Promise<void> {
  // La selección visible va antes que una importación de toda la biblioteca.
  const visible = new Set(underReview(useExplore.getState()).map((t) => artistKey(t.artist)));
  const first = (key: string) => (visible.has(key) ? 2 : urgent.has(key) ? 1 : 0);
  const batch = [...pending].sort(([a], [b]) => first(b) - first(a)).slice(0, IDENTIFY_BATCH);
  let failure: unknown;
  const onError = (error: unknown) => { failure = error; };
  const references = new Map(batch.map(([, lookup]) => [identityKey(lookup.name), lookup]));
  const found = await identifyArtists(bridge, batch.map(([, lookup]) => lookup.name), { background: true, onError, references });
  const ready = new Map<string, ArtistIdentity[]>();
  const cities = new Map<string, ArtistIdentity[]>();
  for (const [key, lookup] of batch) {
    const list = found.get(identityKey(lookup.name));
    if (!list) continue;
    if (list.some((a) => a.areaId && !a.countryCode)) cities.set(key, list);
    else ready.set(key, list);
  }
  // No demorar fichas ya verificadas mientras se resuelven ciudades de otros artistas.
  publishArtists(ready, Boolean(failure));
  if (!failure && cities.size) {
    await resolveAreaCountries(bridge, [...cities.values()], { max: IDENTIFY_BATCH, onError });
    publishArtists(cities, Boolean(failure));
  }
  if (failure) throw failure;
  // La identificación por alias pudo fallar después de resolver parte del lote.
  if (ready.size + cities.size < batch.length) throw new Error('Los catálogos devolvieron un lote incompleto.');
}

function publishArtists(lists: Map<string, ArtistIdentity[]>, retry = false): void {
  const codes: Record<string, string> = {};
  const patches = new Map<string, { list: ArtistIdentity[]; reference?: ArtistLookup }>();
  for (const [key, list] of lists) {
    const info = artistDetails(list);
    const reference = pending.get(key);
    // Si el catálogo alternativo solo aportó género, conservar la comprobación del país pendiente.
    if (!retry || info?.countryCode) pending.delete(key);
    if (info?.countryCode) {
      // Por el nombre solo se recuerda si no puede ser de otro; lo que confirma el canal, además, por el canal.
      const channelled = list.some((a) => a.source === 'wikidata' && (reference?.youtubeId || a.youtubeIds?.length));
      if (!channelled || distinctiveName(reference?.name ?? key)) codes[key] = info.countryCode;
      const channel = reference?.youtubeId;
      if (channel && list.some((a) => a.countryCode === info.countryCode && a.youtubeIds?.includes(channel))) codes[channel] = info.countryCode;
    }
    if (list.length) patches.set(key, { list, reference });
  }
  if (!patches.size) return;
  if (Object.keys(codes).length) useLibrary.getState().setArtistCountries(codes);
  const explore = useExplore.getState();
  const updates: Record<string, LateTrackUpdate> = {};
  for (const t of underReview(useExplore.getState())) {
    if (t.countryCode && !t.countryUnchecked && !countryByAi(t)) continue;
    const entry = patches.get(artistKey(t.artist));
    if (!entry) continue;
    if (entry.reference?.youtubeId && t.artistId && entry.reference.youtubeId !== t.artistId && entry.list.some((a) => a.source === 'wikidata')) continue;
    const info = artistDetails(entry.list, t);
    if (info) updates[t.id] = info;
  }
  if (Object.keys(updates).length) explore.applyLateFilter(updates);
}

async function checkCredits(): Promise<void> {
  const [id, item] = creditPending.entries().next().value!;
  let instruments: string[];
  try {
    instruments = await bridge.musicbrainz.credits!(item.artist, item.title);
  } catch (error) {
    // Al final de la cola: una pista que siempre falla no puede frenar a las demás.
    creditPending.delete(id);
    const tries = (creditTries.get(id) ?? 0) + 1;
    if (tries < MAX_CREDIT_TRIES) {
      creditTries.set(id, tries);
      creditPending.set(id, item);
    } else creditTries.delete(id);
    throw error;
  }
  creditPending.delete(id);
  creditTries.delete(id);
  if (!instruments.length) return;
  const { note, results } = useExplore.getState();
  const track = results.find((t) => t.id === id);
  // Se pidió «sin guitarras» y los créditos de esta grabación la nombran: sale, con su motivo a la vista.
  const denied = track && !track.kept && creditsDeny(instruments, note?.conditions);
  if (denied) useExplore.getState().reject(id, 'sound', { instruments, instrumentsSource: 'verified', sound: denied });
  else useExplore.getState().patchTrack(id, { instruments, instrumentsSource: 'verified' });
}

async function drain(retries = 0): Promise<void> {
  if (running || retryTimer) return;
  running = true;
  notify();
  try {
    while (pending.size || creditPending.size) {
      const wait = pausedUntil - Date.now();
      if (wait > 0) {
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          void drain(retries);
        }, wait);
        return;
      }
      try {
        if (pending.size) await checkArtists();
        else await checkCredits();
        retries = 0;
        pausedUntil = 0;
        notify();
      } catch (error) {
        // Si llegó solo parte del lote, la pausa se consulta en el cliente.
        const retryAt = musicBrainzRetryAt(error) ?? (await bridge.musicbrainz.status?.().catch(() => undefined))?.retryAt;
        pausedUntil = retryAt && retryAt > Date.now() ? retryAt : Date.now() + 3000 * 2 ** retries;
        // Tras una caída prolongada se conserva la cola para la próxima exploración.
        if (++retries > MAX_RETRIES) return;
      }
    }
  } finally {
    running = false;
    notify();
  }
}
