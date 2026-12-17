import type { AtlasBridge } from '@shared/bridge';
import type { ArtistIdentity } from '@shared/types';
import { IDENTIFY_BATCH, artistLookupKey } from '@shared/musicbrainz';
import { countryForCity } from '@shared/cityCountry';
import { countryByCode } from '@/data/countries';

/**
 * Quién es cada artista según MusicBrainz: de qué país, ciudad, estilo y época.
 * Sirve para dos cosas: no colar artistas de otro país cuando pides uno («Chile» no es
 * «Chili Peppers») y describir cada canción. Se recuerda entre sesiones (MusicBrainz pide
 * una consulta por segundo, así que la caché hace que la segunda vez sea instantánea).
 */

const STORE_KEY = 'atlas.identity.v1';
const MAX_ENTRIES = 5000;
const TTL_MS = 90 * 24 * 3600 * 1000;

type Entry = { at: number; list: ArtistIdentity[] };
const memory: Map<string, Entry> = (() => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORE_KEY) : null;
    const rows = raw ? (JSON.parse(raw) as Array<[string, Entry]>) : [];
    const now = Date.now();
    return new Map(rows.filter(([, e]) => now - e.at < TTL_MS));
  } catch {
    return new Map<string, Entry>();
  }
})();

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function save() {
  if (typeof localStorage === 'undefined' || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify([...memory].slice(-MAX_ENTRIES)));
    } catch {
      // sin espacio: no pasa nada
    }
  }, 1500);
}

export const identityKey = artistLookupKey;

/** Lo que ya se sabe de estos artistas, sin consultar nada. */
export function knownIdentities(names: string[]): Map<string, ArtistIdentity[]> {
  const out = new Map<string, ArtistIdentity[]>();
  for (const name of names) {
    const key = identityKey(name);
    const hit = key ? memory.get(key) : undefined;
    if (hit) out.set(key, hit.list);
  }
  return out;
}

/**
 * Identifica artistas en lotes (una consulta a MusicBrainz por cada 10 nombres). Avisa con
 * `onChunk` cada vez que llega un lote, para ir mostrando resultados verificados.
 */
export async function identifyArtists(
  bridge: AtlasBridge,
  names: string[],
  options: {
    signal?: AbortSignal;
    onChunk?: (found: Map<string, ArtistIdentity[] | null>) => void;
    /** Tarea de fondo: espera a que no haya consultas de una búsqueda en curso. */
    background?: boolean;
  } = {},
): Promise<Map<string, ArtistIdentity[] | null>> {
  const result = new Map<string, ArtistIdentity[] | null>();
  const todo: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const key = identityKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const hit = memory.get(key);
    if (hit) result.set(key, hit.list);
    else todo.push(name);
  }
  if (result.size) options.onChunk?.(new Map(result));
  for (let i = 0; i < todo.length; i += IDENTIFY_BATCH) {
    if (options.signal?.aborted) break;
    const batch = todo.slice(i, i + IDENTIFY_BATCH);
    const chunk = new Map<string, ArtistIdentity[] | null>();
    try {
      const found = await bridge.musicbrainz.identify(batch, options.background ? { background: true } : undefined);
      for (const name of batch) {
        const key = identityKey(name);
        const list = found[key] ?? [];
        applyAreas(list);
        memory.set(key, { at: Date.now(), list });
        chunk.set(key, list);
      }
      save();
    } catch {
      // MusicBrainz ocupado o sin red: estos quedan «sin verificar» (no se guardan).
      for (const name of batch) chunk.set(identityKey(name), null);
    }
    for (const [k, v] of chunk) result.set(k, v);
    options.onChunk?.(chunk);
  }
  return result;
}

/* ───────────── Ciudades sin país ───────────── */

/**
 * MusicBrainz guarda muchos artistas con su ciudad («Santiago») y no su país. Se averigua el
 * país de la ciudad (una consulta por ciudad) y se recuerda para siempre: las ciudades no se mudan.
 */
const AREA_KEY = 'atlas.areas.v1';
const areas: Map<string, string | null> = (() => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(AREA_KEY) : null;
    return new Map(raw ? (JSON.parse(raw) as Array<[string, string | null]>) : []);
  } catch {
    return new Map<string, string | null>();
  }
})();

function applyAreas(list: ArtistIdentity[]): boolean {
  let changed = false;
  for (const a of list) {
    if (a.countryCode) continue;
    const code = (a.areaId ? areas.get(a.areaId) : undefined) ?? countryForCity(a.area);
    if (code) {
      a.countryCode = code;
      changed = true;
    }
  }
  return changed;
}

/**
 * Completa el país de los artistas que solo traen ciudad. Consulta como mucho `max` ciudades
 * (las que más artistas aclaran primero). Devuelve cuántos artistas quedaron con país.
 */
export async function resolveAreaCountries(
  bridge: AtlasBridge,
  lists: ArtistIdentity[][],
  options: { signal?: AbortSignal; max?: number } = {},
): Promise<number> {
  const counts = new Map<string, number>();
  for (const list of lists) {
    applyAreas(list);
    for (const a of list) if (!a.countryCode && a.areaId && !areas.has(a.areaId)) counts.set(a.areaId, (counts.get(a.areaId) ?? 0) + 1);
  }
  const ids = [...counts].sort((a, b) => b[1] - a[1]).slice(0, options.max ?? 6).map(([id]) => id);
  if (ids.length && !options.signal?.aborted) {
    try {
      const found = await bridge.musicbrainz.areaCountries(ids);
      for (const id of ids) if (id in found) areas.set(id, found[id] ?? null);
      if (typeof localStorage !== 'undefined') localStorage.setItem(AREA_KEY, JSON.stringify([...areas].slice(-3000)));
    } catch {
      // MusicBrainz ocupado: se queda «sin verificar».
    }
  }
  let fixed = 0;
  for (const list of lists) if (applyAreas(list)) fixed++;
  if (fixed) {
    // Lo aprendido se guarda también en la caché de artistas.
    for (const [, entry] of memory) applyAreas(entry.list);
    save();
  }
  return fixed;
}

/**
 * Entre homónimos, el del país buscado; si no se busca ninguno, el más probable cuando no hay
 * dudas. `certain` = el país se puede afirmar.
 */
export function chooseIdentity(
  list: ArtistIdentity[] | null | undefined,
  prefer: string[] = [],
): { identity: ArtistIdentity; certain: boolean; ambiguous: boolean } | undefined {
  if (!list?.length) return undefined;
  if (prefer.length) {
    const match = list.find((a) => a.countryCode && prefer.includes(a.countryCode));
    // Si un homónimo de otro país es más relevante en MusicBrainz (Tryo francés frente a Tryo
    // chileno), la canción puede ser de cualquiera de los dos: ni se da por buena ni se descarta.
    const rival = match && list.find((a) => a.countryCode && !prefer.includes(a.countryCode) && a.score > match.score);
    if (rival) return { identity: rival, certain: false, ambiguous: true };
    if (match) return { identity: match, certain: true, ambiguous: false };
  }
  const countries = new Set(list.map((a) => a.countryCode).filter(Boolean));
  const withCountry = list.find((a) => a.countryCode) ?? list[0];
  if (countries.size <= 1) return { identity: withCountry, certain: Boolean(withCountry.countryCode), ambiguous: false };
  // Homónimos de varios países y nada que los distinga: no se afirma ni el país ni quién es.
  return { identity: list[0], certain: false, ambiguous: true };
}

/* ───────────── Descripción en español ───────────── */

const TAG_ES: Record<string, string> = {
  'alternative rock': 'rock alternativo',
  'indie rock': 'rock indie',
  'progressive rock': 'rock progresivo',
  'psychedelic rock': 'rock psicodélico',
  'garage rock': 'rock de garaje',
  'hard rock': 'hard rock',
  'folk rock': 'folk rock',
  'latin rock': 'rock latino',
  'latin pop': 'pop latino',
  'pop rock': 'pop rock',
  'art rock': 'art rock',
  'post-rock': 'post-rock',
  psychedelic: 'psicodelia',
  electronic: 'electrónica',
  electronica: 'electrónica',
  'electronic dance music': 'electrónica de baile',
  experimental: 'música experimental',
  'singer-songwriter': 'canción de autor',
  'singer/songwriter': 'canción de autor',
  classical: 'música clásica',
  'contemporary classical': 'clásica contemporánea',
  soundtrack: 'bandas sonoras',
  'world music': 'músicas del mundo',
  world: 'músicas del mundo',
  andean: 'música andina',
  'andean music': 'música andina',
  folklore: 'folclor',
  folk: 'folk',
  'traditional folk': 'folclor tradicional',
  traditional: 'música tradicional',
  'heavy metal': 'heavy metal',
  'thrash metal': 'thrash metal',
  'death metal': 'death metal',
  'black metal': 'black metal',
  'hip hop': 'hip hop',
  'hip-hop': 'hip hop',
  rap: 'rap',
  'r&b': 'R&B',
  'new wave': 'new wave',
  'post-punk': 'post-punk',
  'punk rock': 'punk rock',
  'nueva canción': 'nueva canción',
  'nueva canción chilena': 'nueva canción chilena',
  'nueva trova': 'nueva trova',
  'música popular brasileira': 'MPB',
  mpb: 'MPB',
  ambient: 'ambient',
  'dream pop': 'dream pop',
  shoegaze: 'shoegaze',
  'minimal techno': 'techno minimalista',
  'jazz fusion': 'jazz fusión',
  'latin jazz': 'jazz latino',
  'chamber pop': 'pop de cámara',
  'synth-pop': 'synth-pop',
  synthpop: 'synth-pop',
  bolero: 'bolero',
  balada: 'balada',
  ballad: 'balada',
  'cumbia villera': 'cumbia villera',
  'progressive folk': 'folk progresivo',
  'psychedelic folk': 'folk psicodélico',
  'stoner rock': 'stoner rock',
  'funk rock': 'funk rock',
  'latin alternative': 'alternativo latino',
  'urbano latino': 'urbano latino',
  'avant-prog': 'rock vanguardista',
};

/** Etiquetas que no dicen el estilo: nacionalidades, décadas, «seen live», idioma… */
const NOT_GENRE =
  /^(seen live|favou?rites?|\d0s|\d{4}s?|male vocalists?|female vocalists?|vocal|instrumental|composer|producer|dj|band|spanish|english|latin|latino|world|pop latino|en espanol|en español|español|castellano)$|(?:^|\s)(chile|argentin|mexic|peru|bolivi|colombi|brazil|brasil|ecuador|urugua|paragua|venezuel|cuba|spain|españa|espana|americ|british|english|irish|french|german|italian|japan|korea|chinese|swed|norw|finn|danish|dutch|belgi|portug|russia|polish|african|nigeri|ghana|senegal|malian|kenya|ethiop|indian|turk|greek|arab|iran|israel|austral|canad)/i;

function genreLabel(tag: string): string | undefined {
  const t = tag.trim().toLowerCase();
  const plain = t.normalize('NFD').replace(/\p{M}/gu, '');
  if (!t || NOT_GENRE.test(plain)) return TAG_ES[t] ?? TAG_ES[plain];
  return TAG_ES[t] ?? (/^[\p{L}\p{N}&' /-]{2,32}$/u.test(t) ? t : undefined);
}

/** Hasta dos estilos, sin repetir («rock» sobra si ya está «rock alternativo»). */
export function genresOf(identity: ArtistIdentity): string[] {
  const out: string[] = [];
  const place = identity.area?.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  for (const tag of identity.tags) {
    const label = genreLabel(tag);
    // La ciudad como etiqueta («conchalí», «valparaíso») no es un estilo.
    if (!label || label.normalize('NFD').replace(/\p{M}/gu, '') === place) continue;
    if (out.some((g) => g.includes(label) || label.includes(g))) {
      const i = out.findIndex((g) => label.includes(g));
      if (i >= 0) out[i] = label;
      continue;
    }
    out.push(label);
    if (out.length === 2) break;
  }
  return out;
}

const KIND: Record<string, string> = {
  group: 'Banda',
  person: 'Solista',
  orchestra: 'Orquesta',
  choir: 'Coro',
  character: 'Proyecto',
  other: 'Proyecto',
};

const year = (date?: string) => date?.match(/^\d{4}/)?.[0];

/**
 * «Banda de rock alternativo · Concepción · desde 1999».
 * Solo con datos de MusicBrainz: nada inventado. El país va aparte (columna «Lugar»).
 */
export function describeArtist(identity: ArtistIdentity | undefined): string | undefined {
  if (!identity) return undefined;
  const kind = KIND[(identity.type ?? '').toLowerCase()];
  const genres = genresOf(identity);
  const style = genres.join(' y ');
  const head = kind ? (style ? `${kind} de ${style}` : kind) : style ? style[0].toUpperCase() + style.slice(1) : undefined;
  // El país va en su propia columna: aquí solo la ciudad o región, si se sabe.
  const country = countryByCode(identity.countryCode)?.name;
  const place = identity.area && identity.area !== country ? identity.area : undefined;
  const from = year(identity.begin);
  const to = year(identity.end);
  const person = (identity.type ?? '').toLowerCase() === 'person';
  const time = from ? (person ? `n. ${from}` : to ? `${from}–${to}` : `desde ${from}`) : undefined;
  if (!head && !place) return undefined;
  return [head, place, time].filter(Boolean).join(' · ');
}
