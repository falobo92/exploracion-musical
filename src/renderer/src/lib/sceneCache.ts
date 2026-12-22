import { SCENE_PROMPT_VERSION } from '@shared/aiTasks';
import { cacheGet, cacheSet } from './cache';

/**
 * Caché de listas de artistas de escena:
 * - Completa: 30 días
 * - Parcial: 1 hora
 * - Fallida (IA web): 15 minutos
 * Conserva la procedencia para evitar volver a mezclar citas de la misma fuente.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const SCENE_CACHE_OK_MS = 30 * DAY;
export const SCENE_CACHE_PARTIAL_MS = HOUR;
export const SCENE_CACHE_FAIL_MS = 15 * MIN;

export interface CachedSceneArtist {
  name: string;
  countryCode?: string;
  genre?: string;
  formed?: number | null;
  debut?: number | null;
  city?: string | null;
  source: 'wikipedia' | 'musicbrainz' | 'wikidata' | 'ai-web';
  provider?: string;
  urls?: string[];
  wikiUrl?: string;
  wikidataId?: string;
  wikiGenreConfirmed?: boolean;
}

export interface CachedSceneEntry {
  status: 'ok' | 'partial' | 'failed';
  artists: CachedSceneArtist[];
  sources: string[];
  at: number;
}

export function sceneCacheKey(sceneKey: string, scope: { source: 'wiki' | 'ai'; provider?: string; model?: string }): string {
  return JSON.stringify([
    'scene.v3',
    SCENE_PROMPT_VERSION,
    scope.source,
    scope.provider ?? '',
    scope.model ?? '',
    sceneKey,
  ]);
}

export async function readSceneCache(key: string): Promise<CachedSceneEntry | null> {
  const hit = await cacheGet<CachedSceneEntry>(key);
  return hit ? hit.v : null;
}

export async function writeSceneCache(key: string, entry: Omit<CachedSceneEntry, 'at'>): Promise<void> {
  const ttl = entry.status === 'ok' ? SCENE_CACHE_OK_MS : entry.status === 'partial' ? SCENE_CACHE_PARTIAL_MS : SCENE_CACHE_FAIL_MS;
  await cacheSet<CachedSceneEntry>(key, { ...entry, at: Date.now() }, ttl);
}
