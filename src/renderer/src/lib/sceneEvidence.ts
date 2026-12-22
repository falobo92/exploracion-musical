import { inYears } from '@shared/searchIntent';
import { plausibleTags } from '@shared/genreEra';
import { normalize } from '@shared/text';
import type { ArtistIdentity, Track } from '@shared/types';
import { bringsSong } from './indie';
import { chooseIdentity, genresOf, identityKey, identitySource } from './identity';
import { matchesGenre } from './relevance';
import type { ScenePlan } from './sceneIntent';

/**
 * Evidencia independiente y regla única de admisión para «escena primero».
 * Dos modelos que citan Wikipedia cuentan como UNA fuente (`wikipedia`), y un homónimo sin
 * resolver en MusicBrainz nunca entra por coincidencia nominal.
 */

export interface SceneCandidate {
  key: string;
  name: string;
  countryCode?: string;
  genre?: string;
  /** Año real de formación del grupo (nunca fecha de nacimiento ni primer lanzamiento). */
  formed?: number;
  /** Primera publicación documentada (útil para solistas o cuando falta formación). */
  debut?: number;
  /** Discogs conoce a otra banda antigua con ese nombre y ninguna canción aclara si es la misma. */
  nameInDoubt?: boolean;
  city?: string;
  /** Fuentes independientes que respaldan el origen/pertenencia (sin duplicar citas a Wikipedia). */
  originSources: Set<string>;
  /** Todas las fuentes que propusieron al artista (para depuración/UI). */
  sources: Set<string>;
  /** URLs públicas HTTPS asociadas. */
  evidenceUrls: Set<string>;
  catalog?: ArtistIdentity;
  /** Ficha hecha con sus discos (Bandcamp o Discogs): dice qué canción buscar. */
  indie?: ArtistIdentity;
  /** Todas las fichas del catálogo, para detectar homónimos. */
  catalogCandidates?: ArtistIdentity[];
  catalogChecked: boolean;
  catalogAmbiguous?: boolean;
  wikiUrl?: string;
  wikidataId?: string;
  /** Confirmado en categoría Wikipedia específica del género pedido. */
  wikiGenreConfirmed?: boolean;
  /** Evidencia editorial explícita del género (URL no Wikipedia). */
  editorialGenreConfirmed?: boolean;
}

export interface RawSceneCandidate {
  name: string;
  countryCode?: string;
  genre?: string;
  formed?: number | null;
  debut?: number | null;
  city?: string | null;
  source: 'wikipedia' | 'musicbrainz' | 'wikidata' | 'bandcamp' | 'discogs' | 'ai-web' | 'cache';
  /** Identificador de proveedor/modelo cuando viene de IA web (si no hay URLs distintas). */
  provider?: string;
  urls?: string[];
  wikiUrl?: string;
  wikidataId?: string;
  wikiGenreConfirmed?: boolean;
  catalogCandidates?: ArtistIdentity[];
}

export interface AdmissionResult {
  status: 'verified' | 'unchecked' | 'rejected';
  reason?: string;
  countryCode?: string;
  countryUnchecked?: boolean;
  formed?: number;
  city?: string;
}

function sourceBucketFromUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'wikipedia.org' || host.endsWith('.wikipedia.org') || host === 'wikidata.org' || host.endsWith('.wikidata.org')) return 'wikipedia';
    if (host === 'musicbrainz.org' || host.endsWith('.musicbrainz.org')) return 'musicbrainz';
    // Subdominios de prensa conocidos mantienen identidad por host base.
    return `web:${host}`;
  } catch {
    return null;
  }
}

export function candidateKey(name: string): string {
  return identityKey(name) || normalize(name);
}

/** Calcula las fuentes independientes reales (colapsando múltiples citas a Wikipedia en una sola). */
export function independentBuckets(raw: RawSceneCandidate): string[] {
  const out = new Set<string>();
  if (raw.source === 'wikipedia') out.add('wikipedia');
  else if (raw.source === 'musicbrainz') out.add('musicbrainz');
  else if (raw.source === 'wikidata') out.add('wikidata');
  else if (raw.source === 'bandcamp' || raw.source === 'discogs') out.add(raw.source);
  else if (raw.source === 'ai-web') {
    const buckets = (raw.urls ?? []).map(sourceBucketFromUrl).filter((b): b is string => Boolean(b));
    if (buckets.length) {
      for (const b of buckets) out.add(b);
    } else {
      // Sin URLs válidas, el modelo por sí solo cuenta como una única fuente débil.
      out.add(`ai:${raw.provider ?? 'unknown'}`);
    }
  }
  return [...out];
}

export function mergeSceneCandidate(map: Map<string, SceneCandidate>, raw: RawSceneCandidate): SceneCandidate | null {
  const name = raw.name.trim();
  const key = candidateKey(name);
  if (!key) return null;
  let entry = map.get(key);
  if (!entry) {
    entry = {
      key,
      name,
      originSources: new Set<string>(),
      sources: new Set<string>(),
      evidenceUrls: new Set<string>(),
      catalogChecked: false,
    };
    map.set(key, entry);
  }
  const buckets = independentBuckets(raw);
  for (const b of buckets) entry.sources.add(b);
  for (const url of raw.urls ?? []) {
    if (sourceBucketFromUrl(url)) entry.evidenceUrls.add(url);
  }
  if (raw.wikiUrl) {
    entry.wikiUrl = raw.wikiUrl;
    entry.evidenceUrls.add(raw.wikiUrl);
  }
  if (raw.wikidataId) {
    if (entry.wikidataId && entry.wikidataId !== raw.wikidataId) entry.catalogAmbiguous = true;
    else entry.wikidataId = raw.wikidataId;
  }
  if (raw.wikiGenreConfirmed) entry.wikiGenreConfirmed = true;
  if (raw.source === 'ai-web' && buckets.some((b) => b.startsWith('web:'))) entry.editorialGenreConfirmed = true;

  if (raw.countryCode) {
    const code = raw.countryCode.toUpperCase();
    // No pisar un país confirmado por un catálogo con otro menos fiable.
    if (!entry.catalog?.countryCode) entry.countryCode = code;
    if (raw.source === 'wikipedia' || raw.source === 'musicbrainz' || buckets.length > 0) {
      for (const b of buckets) entry.originSources.add(b === 'wikidata' ? 'wikipedia' : b);
    }
  }
  if (raw.genre && !entry.genre) entry.genre = raw.genre;
  if (typeof raw.formed === 'number' && Number.isInteger(raw.formed)) {
    // Una formación más temprana comprobada (Wikipedia/MB) prevalece sobre un dato reciente erróneo.
    entry.formed = entry.formed === undefined ? raw.formed : Math.min(entry.formed, raw.formed);
  }
  if (typeof raw.debut === 'number' && Number.isInteger(raw.debut)) {
    entry.debut = entry.debut === undefined ? raw.debut : Math.min(entry.debut, raw.debut);
  }
  if (raw.city && !entry.city) entry.city = raw.city;
  if (raw.catalogCandidates) attachCatalogIdentity(entry, raw.catalogCandidates);
  return entry;
}

/** Adjunta una identidad documentada y conserva los conflictos entre catálogos. */
export function attachCatalogIdentity(entry: SceneCandidate, list: ArtistIdentity[], preferredCountries: string[] = []): void {
  entry.catalogChecked = true;
  const chosen = chooseIdentity(list, preferredCountries);
  if (!chosen) {
    return;
  }
  if (chosen.ambiguous) {
    entry.catalogAmbiguous = true;
    return;
  }
  const identity = chosen.identity;
  const source = identitySource(identity);
  let previous = entry.catalog;
  // El país de Discogs es una deducción: ante cualquier otro catálogo, cede sin discutir.
  if (previous?.countryCode && identity.countryCode && previous.countryCode !== identity.countryCode) {
    if (source === 'discogs') return;
    if (previous.source === 'discogs') {
      previous = entry.catalog = entry.indie = undefined;
      entry.originSources.delete('discogs');
      entry.sources.delete('discogs');
    }
  }
  if (previous && (
    (previous.countryCode && identity.countryCode && previous.countryCode !== identity.countryCode) ||
    (previous.musicBrainzId && identity.musicBrainzId && previous.musicBrainzId !== identity.musicBrainzId) ||
    (previous.wikidataId && identity.wikidataId && previous.wikidataId !== identity.wikidataId)
  )) {
    entry.catalogAmbiguous = true;
    return;
  }
  entry.sources.add(source);
  if (source === 'bandcamp' || (source === 'discogs' && !entry.indie)) entry.indie = identity;
  if (identity.wikidataId) entry.wikidataId ??= identity.wikidataId;
  // Conserva la ficha con país documentado y etiquetas más específicas si ya había una.
  // Lo que declara el artista no reemplaza a un catálogo, y un catálogo sí a lo que declara.
  if (!previous || (!previous.countryCode && identity.countryCode) ||
    (bringsSong(previous.source) && !bringsSong(source) && (identity.countryCode || !previous.countryCode)) ||
    (!bringsSong(source) && Boolean(previous.countryCode) === Boolean(identity.countryCode) && identity.tags.length > previous.tags.length)) {
    entry.catalog = identity;
    entry.catalogCandidates = list;
  }
  if (chosen.identity.countryCode) {
    entry.countryCode = chosen.identity.countryCode;
    entry.originSources.add(source === 'wikidata' ? 'wikipedia' : source);
  }
  if (chosen.identity.area && !entry.city) entry.city = chosen.identity.area;
  const mbYear = Number(chosen.identity.begin?.slice(0, 4));
  if ((chosen.identity.type ?? '').toLowerCase() === 'group' && Number.isInteger(mbYear) && mbYear >= 1900) {
    entry.formed = entry.formed === undefined ? mbYear : Math.min(entry.formed, mbYear);
  }
}

/**
 * Regla única de admisión (Astra §2):
 * 1. País: MB coincidente confirma; MB distinto excluye siempre; homónimo sin resolver fuera;
 *    sin ficha exige 2 fuentes independientes para confirmar o 1 para «País?» (al final, máx. 25%).
 * 2. Género: etiqueta compatible, categoría Wikipedia o evidencia editorial; rechaza contradicciones.
 * 3. Emergente / formación: formación del grupo prevalece sobre debut/lanzamiento reciente;
 *    solo `formation` exige formación real estricta.
 * 4. Bandas: si MB conoce el tipo y no es `group`, rechaza.
 */
export function admitSceneArtist(candidate: SceneCandidate, plan: ScenePlan): AdmissionResult {
  const mb = candidate.catalog;
  const mbType = mb?.type?.toLowerCase();

  // 4) Solo bandas
  if (plan.bands && mbType && mbType !== 'group') {
    return { status: 'rejected', reason: 'not-a-group' };
  }

  // 1) País
  let countryUnchecked = false;
  let countryCode = mb?.countryCode ?? candidate.countryCode;
  if (plan.countryCode) {
    if (candidate.catalogAmbiguous) {
      return { status: 'rejected', reason: 'ambiguous-homonym' };
    }
    if (mb?.countryCode) {
      if (mb.countryCode !== plan.countryCode) {
        return { status: 'rejected', reason: 'wrong-country' };
      }
      countryCode = mb.countryCode;
    } else if (candidate.countryCode && candidate.countryCode !== plan.countryCode && candidate.originSources.size >= 1) {
      return { status: 'rejected', reason: 'wrong-country' };
    } else {
      const originCount = candidate.originSources.size;
      if (originCount >= 2) {
        countryCode = plan.countryCode;
      } else if (originCount === 1) {
        countryUnchecked = true;
        countryCode = undefined;
      } else {
        return { status: 'rejected', reason: 'no-origin-evidence' };
      }
    }
  }

  // 2) Género
  if (plan.genres.length) {
    // Solo las etiquetas que la época del artista hace posibles (un catálogo puede equivocarse).
    const mbTags = mb ? plausibleTags(mb) : [];
    const hasMbGenres = mb ? genresOf(mb).length > 0 : false;
    const mbMatches = matchesGenre(mbTags, plan.genres);
    const candMatches = candidate.genre ? matchesGenre([candidate.genre], plan.genres) : false;
    // Una categoría musical específica acredita también los artistas cuya ficha de Wikidata
    // solo enumera géneros más amplios (por ejemplo, rock psicodélico en Tropicália).
    if (hasMbGenres && !mbMatches && !(mb?.source === 'wikidata' && candidate.wikiGenreConfirmed)) {
      return { status: 'rejected', reason: 'wrong-genre' };
    }
    if (!mbMatches && !candidate.wikiGenreConfirmed && !candidate.editorialGenreConfirmed && !candMatches) {
      return { status: 'rejected', reason: 'no-genre-evidence' };
    }
  }

  // 3) Formación y emergente (nunca usar nacimiento de persona ni fecha de una canción encontrada).
  const groupFormed = candidate.formed ?? (mbType === 'group' ? Number(mb?.begin?.slice(0, 4)) || undefined : undefined);
  if (plan.formation && plan.formed) {
    if (!groupFormed || !inYears(String(groupFormed), plan.formed)) {
      return { status: 'rejected', reason: 'formation-mismatch' };
    }
  } else if (plan.emerging && plan.formed) {
    if (groupFormed !== undefined) {
      // Una formación antigua comprobada SIEMPRE prevalece sobre un lanzamiento reciente.
      if (!inYears(String(groupFormed), plan.formed)) {
        return { status: 'rejected', reason: 'not-emerging' };
      }
    } else if (candidate.debut !== undefined) {
      if (!inYears(String(candidate.debut), plan.formed)) {
        return { status: 'rejected', reason: 'not-emerging' };
      }
    } else {
      // Sin evidencia de formación ni debut documentado: no entra como emergente comprobado.
      return { status: 'rejected', reason: 'missing-origin-year' };
    }
  } else if (plan.released && groupFormed !== undefined && groupFormed > plan.released.to) {
    return { status: 'rejected', reason: 'formed-after-period' };
  }
  if (plan.released && mb?.end) {
    const endYear = Number(mb.end.slice(0, 4));
    if (Number.isInteger(endYear) && endYear < plan.released.from) {
      return { status: 'rejected', reason: 'ended-before-period' };
    }
  }

  return {
    status: countryUnchecked ? 'unchecked' : 'verified',
    countryCode,
    countryUnchecked: countryUnchecked || undefined,
    formed: groupFormed,
    city: candidate.city ?? mb?.area,
  };
}

/**
 * Ordena las pistas verificadas primero y limita las marcadas `countryUnchecked` al 25 % del total.
 */
export function enforceUncheckedCap(tracks: Track[], limit: number): Track[] {
  const verified = tracks.filter((t) => !t.countryUnchecked && !t.popularityUnchecked);
  const popOnly = tracks.filter((t) => !t.countryUnchecked && t.popularityUnchecked);
  const countryOnly = tracks.filter((t) => t.countryUnchecked);
  const maxUnchecked = Math.floor(Math.max(0, limit) * 0.25);
  return [...verified, ...popOnly, ...countryOnly.slice(0, maxUnchecked)].slice(0, limit);
}

/** Clave de URL de origen para contar procedencia visible. */
export function summarizeOrigins(candidates: Iterable<SceneCandidate>): string[] {
  const used = new Set<string>();
  for (const c of candidates) {
    for (const s of c.sources) {
      if (s === 'wikipedia') used.add('Wikipedia');
      else if (s === 'musicbrainz') used.add('MusicBrainz');
      else if (s === 'wikidata') used.add('Wikidata');
      else if (s === 'bandcamp') used.add('Bandcamp');
      else if (s === 'discogs') used.add('Discogs');
      else if (s.startsWith('web:') || s.startsWith('ai:')) used.add('investigación web');
    }
  }
  return [...used];
}
