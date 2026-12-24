import { archiveArt, type ArchiveArt, type ArchiveCollection, type ArchiveQuery, type ArchiveSummary } from '@shared/archiveOrg';
import type { IndieQuery, IndieRelease } from '@shared/bandcamp';
import type { CrateDisc, CrateQuery } from '@shared/crates';
import type { ArchivalQuery, ArchivalRelease } from '@shared/musicbrainz';
import { normalize } from '@shared/text';
import type { ArtistIdentity, Track } from '@shared/types';
import { findArchivalLabel } from '@/data/archivalLabels';
import type { Years } from '@shared/searchIntent';
import { ARCHIVE_ROOMS, type ArchiveRoom } from '@/data/archiveRooms';
import { countryByCode } from '@/data/countries';

export type ArchaeologyChamber = '78rpm' | 'single-edition' | 'labels' | 'undigitized';

export type ArchaeologyPlayable =
  | { kind: 'archive'; archiveId: string; streamUrl?: string }
  | { kind: 'youtube'; videoId: string; track: Track }
  | null;

export interface ArchaeologyEvidence {
  label: string;
  url?: string;
}

export interface ArchaeologyItem {
  id: string;
  title: string;
  artist: string;
  year?: number;
  countryCode?: string;
  /** Ese país es donde se editó el disco, que puede no ser el de su música. */
  editedThere?: boolean;
  label?: string;
  catalogNumber?: string;
  format?: string;
  editionsCount?: number;
  imageUrl?: string;
  /** Solo en los del archivo: si `imageUrl` es la etiqueta del disco o una portada. */
  art?: ArchiveArt;
  detailsUrl?: string;
  /** Cómo consta el país, cuando no lo dice la edición misma. */
  proof?: string;
  playable: ArchaeologyPlayable;
  /** Puntuación 0–100 basada exclusivamente en hechos comprobables (nunca inventada por IA). */
  rarityScore: number;
  rarityReasons: string[];
  evidence: ArchaeologyEvidence[];
}

export interface ArchaeologyOptions {
  countryCode?: string;
  yearFrom?: number;
  yearTo?: number;
  label?: string;
  query?: string;
  limit?: number;
}

/** Subconjunto mínimo del puente para facilitar pruebas unitarias sin acoplar IPC ni red real. */
export interface ArchaeologyBridge {
  archive?: {
    search(query: ArchiveQuery): Promise<ArchiveSummary[]>;
  };
  crates?: {
    byLabel?(label: string, limit?: number): Promise<CrateDisc[]>;
    archaeology?(query: CrateQuery): Promise<CrateDisc[]>;
  };
  musicbrainz?: {
    labelReleases?(label: string, limit?: number): Promise<ArchivalRelease[]>;
    archivalReleases?(query: ArchivalQuery): Promise<ArchivalRelease[]>;
  };
  indie?: {
    releases(query: IndieQuery): Promise<IndieRelease[]>;
  };
  catalog?: {
    artists(query: { countryCode?: string; tags?: string[]; beginTo?: number; limit?: number }): Promise<ArtistIdentity[]>;
  };
}

export interface RarityInput {
  year?: number;
  format?: string;
  collection?: string;
  editionsCount?: number;
  catalogNumber?: string;
  playable: ArchaeologyPlayable;
}

const ARCHIVE_78_COLLECTIONS: ArchiveCollection[] = ['georgeblood', '78rpm', 'unlockedrecordings', 'folkscanomy_music'];
const PRESERVATION_COLLECTIONS = new Set<string>(ARCHIVE_78_COLLECTIONS);

const is78Format = (value?: string, collection?: string): boolean => {
  const f = (value ?? '').toLowerCase();
  const c = (collection ?? '').toLowerCase();
  return c.startsWith('78rpm') || c === 'georgeblood' || /\b78\s*rpm\b|shellac|goma\s*laca/.test(f);
};

const isPhysicalFormat = (value?: string): boolean => {
  if (!value) return false;
  return /\b(vinyl|vinilo|lp|45\s*rpm|7"|10"|12"|cassette|casete|reel|cinta|mono|shellac|78|cd)\b/i.test(value);
};

/**
 * Calcula un índice de rareza (0–100) estrictamente con hechos documentados.
 * Cualquier puntuación o certeza declarada por IA se ignora deliberadamente.
 */
export function scoreRarity(input: RarityInput): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  if (input.editionsCount === 1) {
    score += 35;
    reasons.push('Edición única documentada en MusicBrainz (+35)');
  } else if (input.editionsCount === 2) {
    score += 18;
    reasons.push('Solo 2 ediciones documentadas en MusicBrainz (+18)');
  }

  if (is78Format(input.format, input.collection)) {
    score += 28;
    reasons.push(`Formato 78 RPM / goma laca${input.format ? ` (${input.format})` : ''} (+28)`);
  } else if (isPhysicalFormat(input.format)) {
    score += 16;
    reasons.push(`Formato físico documentado: ${input.format} (+16)`);
  }

  if (typeof input.year === 'number' && Number.isFinite(input.year)) {
    if (input.year < 1945) {
      score += 28;
      reasons.push(`Anterior a 1945 (${input.year}) (+28)`);
    } else if (input.year < 1960) {
      score += 22;
      reasons.push(`Anterior a 1960 (${input.year}) (+22)`);
    } else if (input.year < 1975) {
      score += 15;
      reasons.push(`Anterior a 1975 (${input.year}) (+15)`);
    } else if (input.year < 1985) {
      score += 10;
      reasons.push(`Anterior a 1985 (${input.year}) (+10)`);
    } else if (input.year < 1996) {
      score += 5;
      reasons.push(`Publicada antes de 1996 (${input.year}) (+5)`);
    }
  }

  if (input.playable === null) {
    score += 15;
    reasons.push('Sin audio en streaming confirmado (+15)');
  }

  if (input.collection && PRESERVATION_COLLECTIONS.has(input.collection)) {
    score += 8;
    reasons.push(`Preservada en colección ${input.collection} (+8)`);
  }

  if (input.catalogNumber?.trim()) {
    score += 6;
    reasons.push(`Catálogo documentado: ${input.catalogNumber.trim()} (+6)`);
  }

  return {
    score: Math.min(100, Math.max(0, score)),
    reasons,
  };
}

export const dedupeKey = (item: Pick<ArchaeologyItem, 'artist' | 'title'>): string =>
  `${normalize(item.artist).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}::${normalize(item.title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`;

function mergeEvidence(a: ArchaeologyEvidence[], b: ArchaeologyEvidence[]): ArchaeologyEvidence[] {
  const seen = new Set<string>();
  const out: ArchaeologyEvidence[] = [];
  for (const ev of [...a, ...b]) {
    const key = `${ev.label}|${ev.url ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ev);
  }
  return out;
}

function dedupeAndSort(items: ArchaeologyItem[], limit: number): ArchaeologyItem[] {
  return mergeItems(items)
    .sort((a, b) => b.rarityScore - a.rarityScore || (a.year ?? 9999) - (b.year ?? 9999))
    .slice(0, limit);
}

/** El mismo disco visto por varias fuentes es uno solo, con las pruebas de todas. Conserva el orden de llegada. */
export function mergeItems(items: ArchaeologyItem[]): ArchaeologyItem[] {
  const byKey = new Map<string, ArchaeologyItem>();
  for (const item of items) {
    const key = dedupeKey(item);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, item);
      continue;
    }
    // Se conserva la ficha reproducible si existe, y se combinan las pruebas documentales de ambas.
    const primary = prev.playable === null && item.playable !== null ? item : prev;
    const secondary = primary === prev ? item : prev;
    const merged: ArchaeologyItem = {
      ...primary,
      year: primary.year ?? secondary.year,
      // El país va con lo que dice de él su ficha: dónde se editó no es de dónde viene la música.
      ...(primary.countryCode ? {} : { countryCode: secondary.countryCode, editedThere: secondary.editedThere }),
      label: primary.label ?? secondary.label,
      catalogNumber: primary.catalogNumber ?? secondary.catalogNumber,
      format: primary.format ?? secondary.format,
      editionsCount: primary.editionsCount ?? secondary.editionsCount,
      imageUrl: primary.imageUrl ?? secondary.imageUrl,
      art: primary.imageUrl ? primary.art : secondary.art,
      proof: primary.countryCode ? primary.proof : secondary.proof,
      detailsUrl: primary.detailsUrl ?? secondary.detailsUrl,
      evidence: mergeEvidence(primary.evidence, secondary.evidence),
    };
    const scored = scoreRarity({
      year: merged.year,
      format: merged.format,
      editionsCount: merged.editionsCount,
      catalogNumber: merged.catalogNumber,
      playable: merged.playable,
    });
    // Evita bajar la puntuación si la copia previa venía de una colección preservada de Archive.org.
    if (primary.rarityScore > scored.score) {
      merged.rarityScore = primary.rarityScore;
      merged.rarityReasons = primary.rarityReasons;
    } else {
      merged.rarityScore = scored.score;
      merged.rarityReasons = scored.reasons;
    }
    byKey.set(key, merged);
  }

  return [...byKey.values()];
}

const curatedEvidence = (label?: string): ArchaeologyEvidence[] => {
  const known = findArchivalLabel(label);
  return known ? [{ label: `Ficha curada: ${known.name}`, url: known.url }] : [];
};

export function fromArchive(summary: ArchiveSummary, countryCode?: string): ArchaeologyItem {
  const playable: ArchaeologyPlayable = { kind: 'archive', archiveId: summary.id };
  const format = is78Format(undefined, summary.collection) ? '78 RPM' : undefined;
  const rarity = scoreRarity({
    year: summary.year,
    format,
    collection: summary.collection,
    playable,
  });
  return {
    id: `archive:${summary.id}`,
    title: summary.title,
    artist: summary.artist,
    year: summary.year,
    countryCode,
    label: summary.label,
    format,
    imageUrl: summary.imageUrl,
    art: summary.art ?? archiveArt(summary.id, [summary.collection]),
    detailsUrl: summary.detailsUrl,
    playable,
    rarityScore: rarity.score,
    rarityReasons: rarity.reasons,
    evidence: [
      { label: `Internet Archive (${summary.collection})`, url: summary.detailsUrl },
      ...curatedEvidence(summary.label),
    ],
  };
}

export function fromCrate(disc: CrateDisc): ArchaeologyItem {
  const song = disc.songs?.[0];
  const detailsUrl = `https://www.discogs.com/release/${disc.id}`;
  const playable: ArchaeologyPlayable = song?.videoId
    ? {
        kind: 'youtube',
        videoId: song.videoId,
        track: {
          id: `yt:${song.videoId}`,
          title: song.title || disc.title,
          artist: disc.artist,
          album: disc.title,
          year: disc.year ? String(disc.year) : undefined,
          durationSec: song.seconds || undefined,
          videoId: song.videoId,
          // Discogs dice dónde se editó: no puede quedar guardado como el origen del artista.
          countryCode: disc.countryCode,
          countryUnchecked: disc.countryCode ? true : undefined,
          origin: 'discogs',
          aboutUrl: detailsUrl,
          note: disc.label ? `Sello: ${disc.label}` : undefined,
        },
      }
    : null;
  const format = 'Vinilo / edición física';
  const rarity = scoreRarity({
    year: disc.year,
    format,
    playable,
  });
  return {
    id: `discogs:${disc.id}`,
    title: disc.title,
    artist: disc.artist,
    year: disc.year,
    countryCode: disc.countryCode,
    editedThere: true,
    label: disc.label,
    format,
    detailsUrl,
    playable,
    rarityScore: rarity.score,
    rarityReasons: rarity.reasons,
    evidence: [
      { label: `Discogs #${disc.id}`, url: detailsUrl },
      ...curatedEvidence(disc.label),
    ],
  };
}

export function fromArchivalRelease(release: ArchivalRelease): ArchaeologyItem {
  const rarity = scoreRarity({
    year: release.year,
    format: release.format,
    editionsCount: release.editionsCount,
    catalogNumber: release.catalogNumber,
    playable: null,
  });
  const countText = release.editionsCount === 1
    ? 'MusicBrainz (edición única)'
    : typeof release.editionsCount === 'number'
      ? `MusicBrainz (${release.editionsCount} ediciones)`
      : 'MusicBrainz';
  return {
    id: `mb:${release.id}`,
    title: release.title,
    artist: release.artist,
    year: release.year,
    countryCode: release.countryCode,
    editedThere: true,
    label: release.label,
    catalogNumber: release.catalogNumber,
    format: release.format,
    editionsCount: release.editionsCount,
    detailsUrl: release.url,
    playable: null,
    rarityScore: rarity.score,
    rarityReasons: rarity.reasons,
    evidence: [
      { label: countText, url: release.url },
      ...curatedEvidence(release.label),
    ],
  };
}

export function fromIndie(release: IndieRelease, fallbackCountry?: string): ArchaeologyItem {
  const yearMatch = release.date?.match(/^\d{4}/);
  const year = yearMatch ? Number(yearMatch[0]) : undefined;
  const rarity = scoreRarity({ year, playable: null });
  return {
    id: `bandcamp:${release.url}`,
    title: release.title,
    artist: release.artist,
    year,
    countryCode: fallbackCountry,
    label: release.label,
    imageUrl: release.image,
    detailsUrl: release.url,
    playable: null,
    rarityScore: rarity.score,
    rarityReasons: rarity.reasons,
    evidence: [
      { label: 'Bandcamp (lanzamiento independiente)', url: release.url },
      ...curatedEvidence(release.label),
    ],
  };
}

/** Ninguna fuente contestó: no es lo mismo que no haber nada, y se dice distinto. */
export class SourcesDown extends Error {
  constructor() {
    super('Ninguna de las fuentes del museo respondió.');
  }
}

/** Lo que contesten las fuentes. Una caída se tolera; todas a la vez es un error. */
async function gather(tasks: Array<Promise<ArchaeologyItem[]> | undefined>): Promise<ArchaeologyItem[]> {
  const asked = tasks.filter((t) => t !== undefined);
  const done = await Promise.allSettled(asked);
  if (done.length && done.every((d) => d.status === 'rejected')) throw new SourcesDown();
  return done.flatMap((d) => (d.status === 'fulfilled' ? d.value : []));
}

const each = <T,>(task: Promise<T[]> | undefined, to: (value: T) => ArchaeologyItem): Promise<ArchaeologyItem[]> | undefined => task?.then((list) => list.map(to));

/**
 * Explora un sello discográfico combinando Discogs local, MusicBrainz e Internet Archive.
 * Pensado para reutilizarse desde la ficha del disco, la info de la pista (C7) y Arqueología.
 */
export async function exploreLabel(
  label: string,
  bridge: ArchaeologyBridge,
  options: { limit?: number } = {},
): Promise<ArchaeologyItem[]> {
  const clean = label.trim();
  if (!clean) return [];
  const limit = Math.min(40, Math.max(4, options.limit ?? 20));
  return dedupeAndSort(await gather([
    each(bridge.crates?.byLabel?.(clean, limit), fromCrate),
    each(bridge.musicbrainz?.labelReleases?.(clean, limit), fromArchivalRelease),
    each(bridge.archive?.search({ query: clean, rows: Math.min(limit, 20) }), (entry) => fromArchive(entry)),
  ]), limit);
}

/** Títulos que no son un disco (recopilaciones, fichas sin leer) o que hoy no se pondrían en una vitrina. */
export const NOT_SHOWN = /\bcollection\b|\balbum\b|rehearsal|title in |none legible|\bcoons?\b|nigg|darke?y|darkies|pickaninn/i;
export const plainName = (value: string) => normalize(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Los discos de 78 de una sala: los que firman o tocan quienes ella nombra. `page` trae otros. */
export const openRoom = (room: ArchiveRoom, bridge: ArchaeologyBridge, page = 1): Promise<ArchaeologyItem[]> => creditedTo([room], bridge, page, { from: 1900, to: 1962 });

async function creditedTo(rooms: readonly ArchiveRoom[], bridge: ArchaeologyBridge, page: number, years: Years): Promise<ArchaeologyItem[]> {
  const found = await gather([bridge.archive?.search({ creators: rooms.flatMap((room) => [...room.artists]), yearFrom: years.from, yearTo: years.to, collections: ['georgeblood', '78rpm'], rows: 40, page })
    .then((list) => list.flatMap((entry) => {
      const names = entry.creators?.length ? entry.creators : [entry.artist];
      const credits = plainName(names.join(' '));
      if (NOT_SHOWN.test(entry.title)) return [];
      for (const room of rooms) {
        const who = room.artists.find((name) => credits.includes(plainName(name)));
        // «Vamvakaris» basta para buscar, pero se muestra el nombre completo de la ficha.
        const full = who && (names.find((name) => plainName(name).includes(plainName(who))) ?? who);
        if (full) return [fromArchive({ ...entry, artist: full, title: withoutArtist(entry.title, full) }, room.code)];
      }
      return [];
    }))]);
  const seen = new Set<string>();
  return found.filter((item) => !seen.has(dedupeKey(item)) && seen.add(dedupeKey(item)));
}

/** Discos de 78 grabados justo ese año por alguien de las salas: la época de verdad, no una reedición. */
export async function discsOfYear(year: number, bridge: ArchaeologyBridge): Promise<ArchaeologyItem[]> {
  const found = await creditedTo(ARCHIVE_ROOMS, bridge, 1, { from: year, to: year });
  // Uno por artista: lo que se busca es oír el año, no a una sola persona.
  return [...new Map(found.map((item) => [item.artist, item])).values()];
}

/** «Rita Abatzi - O Perivolaris» ya dice quién canta al lado. */
export function withoutArtist(title: string, artist: string): string {
  const [head, ...rest] = title.split(/\s+-\s+/);
  const clean = rest.length && plainName(artist).split(' ').some((word) => word.length > 3 && plainName(head).includes(word)) ? rest.join(', ') : title;
  // Muchas fichas vienen enteras en mayúsculas.
  return clean === clean.toUpperCase() ? clean.toLowerCase().replace(/(^|[;:(.]\s*)(\p{L})/gu, (all, before: string, letter: string) => before + letter.toUpperCase()) : clean;
}

/** Por qué merece una vitrina, en palabras y solo con lo que consta. */
export function whyRare(item: ArchaeologyItem): string[] {
  const out: string[] = [];
  if (item.editionsCount === 1) out.push('Solo consta una edición');
  else if (item.editionsCount === 2) out.push('Solo constan dos ediciones');
  if (is78Format(item.format)) out.push('Goma laca a 78 vueltas, un formato que dejó de fabricarse hacia 1960');
  if (!item.playable) out.push('No encontramos su sonido en línea');
  return out;
}

/** Separa hallazgos reproducibles ahora dentro de la app de los que solo tienen documentación. */
export function splitByPlayability(items: ArchaeologyItem[]): {
  playable: ArchaeologyItem[];
  undigitized: ArchaeologyItem[];
} {
  const playable: ArchaeologyItem[] = [];
  const undigitized: ArchaeologyItem[] = [];
  for (const item of items) {
    if (item.playable) playable.push(item);
    else undigitized.push(item);
  }
  return { playable, undigitized };
}

/** Devuelve una pista reproducible para el reproductor principal si el hallazgo viene con YouTube. */
export function toPlayableTrack(item: ArchaeologyItem): Track | null {
  return item.playable?.kind === 'youtube' ? item.playable.track : null;
}

/**
 * Orquestador del Modo Arqueología: consulta las fuentes abiertas sin claves según la cámara elegida.
 */
export async function digArchaeology(
  chamber: ArchaeologyChamber,
  options: ArchaeologyOptions,
  bridge: ArchaeologyBridge,
): Promise<ArchaeologyItem[]> {
  const limit = Math.min(40, Math.max(4, options.limit ?? 24));
  const countryCode = options.countryCode?.trim().toUpperCase() || undefined;
  const country = countryByCode(countryCode);
  const yearFrom = options.yearFrom ?? 1900;
  const yearTo = options.yearTo ?? 1995;
  const years = { from: Math.min(yearFrom, yearTo), to: Math.max(yearFrom, yearTo) };

  if (chamber === '78rpm') {
    // El país solo aparece en el texto de la ficha: no prueba de dónde es el disco, y no se le pone.
    const found = await gather([each(bridge.archive?.search({
      query: options.query?.trim() || undefined,
      country: country?.nameEn,
      yearFrom: years.from,
      yearTo: years.to,
      collections: ARCHIVE_78_COLLECTIONS,
      rows: Math.min(limit, 30),
    }), (entry) => fromArchive(entry))]);
    return dedupeAndSort(found.filter((item) => !NOT_SHOWN.test(item.title)), limit);
  }

  if (chamber === 'labels') {
    const target = (options.label ?? options.query ?? '').trim();
    if (!target) return [];
    return exploreLabel(target, bridge, { limit });
  }

  if (chamber === 'single-edition') {
    const indieQuery: IndieQuery = countryCode
      ? { countryCode, order: 'rand' }
      : options.query?.trim()
        ? { tag: options.query.trim(), order: 'rand' }
        : { tag: 'folk', order: 'rand' };

    return dedupeAndSort(await gather([
      bridge.musicbrainz?.archivalReleases?.({
        countryCode,
        tag: options.query?.trim() || undefined,
        yearFrom: years.from,
        yearTo: years.to,
        limit: Math.min(limit, 25),
      }).then((list) => list.filter((item) => item.editionsCount === 1).map(fromArchivalRelease)),
      each(bridge.crates?.archaeology?.({ countryCode, years, guesses: true, limit }), fromCrate),
      bridge.indie?.releases(indieQuery).then((list) => list.slice(0, 8).map((item) => fromIndie(item, countryCode))),
    ]), limit);
  }

  // Cámara 'undigitized': piezas físicas sin audio confirmado, con enlaces documentales para investigar.
  return dedupeAndSort(await gather([
    bridge.crates?.archaeology?.({ countryCode, years, guesses: true, limit }).then((list) => list.filter((disc) => !disc.songs?.length).map(fromCrate)),
    each(bridge.musicbrainz?.archivalReleases?.({
      countryCode,
      tag: options.query?.trim() || undefined,
      yearFrom: years.from,
      yearTo: years.to,
      limit: Math.min(limit, 25),
    }), fromArchivalRelease),
  ]), limit);
}
