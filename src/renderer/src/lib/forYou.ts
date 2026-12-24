import { PicksReader, type AiJob } from '@shared/aiTasks';
import type { AtlasBridge } from '@shared/bridge';
import { normalize, shuffle } from '@shared/text';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { activeAi, runAi } from './ai';
import { resolveOnYouTube } from './discovery';
import { isSingleTrack, looksLikeChannel } from './quality';
import { countryListening, knownMusic, type ListeningInput } from './listening';

/**
 * Playlist «Para mí» (decisión del usuario 20-12-2026):
 * - Por defecto 100 % local usando radios de YouTube Music a partir de tus favoritas, «Me gusta»
 *   e historial, excluyendo artistas y canciones que ya conoces.
 * - Solo si activas el interruptor explícito en Ajustes (`aiTasteSummary`), envía un resumen
 *   compacto de tus gustos a la IA (nunca el historial crudo) para proponer hallazgos afines.
 */

export interface TasteProfile {
  /** Semillas diversas (un artista por semilla) para radios locales. */
  seeds: Track[];
  /** Artistas más escuchados o favoritos. */
  topArtists: string[];
  /** Países más frecuentes (ISO-2). */
  topCountries: string[];
  /** Estilos/géneros más frecuentes. */
  topStyles: string[];
  /** Total de pistas consideradas. */
  totalSignals: number;
}

export function summarizeTaste(input: ListeningInput, random: () => number = Math.random): TasteProfile {
  const artistWeight = new Map<string, { name: string; score: number }>();
  const styleWeight = new Map<string, number>();
  const seedPool: Array<{ track: Track; weight: number }> = [];

  const bump = (t: Track, weight: number) => {
    const artist = (t.artist.split(',')[0] ?? t.artist).trim();
    const key = normalize(artist);
    if (key && key !== 'desconocido') {
      const prev = artistWeight.get(key);
      artistWeight.set(key, { name: prev?.name ?? artist, score: (prev?.score ?? 0) + weight });
    }
    if (t.style) {
      const sk = t.style.trim().toLowerCase();
      if (sk) styleWeight.set(sk, (styleWeight.get(sk) ?? 0) + weight);
    }
    if (t.videoId || weight >= 2) seedPool.push({ track: t, weight });
  };

  for (const t of input.favorites) bump(t, 4);
  for (const t of input.liked) bump(t, 3);
  for (const h of input.history.slice(0, 80)) bump(h.track, 1.5);
  for (const s of input.saved) for (const t of s.tracks.slice(0, 15)) bump(t, 1);
  for (const t of input.playlists.slice(0, 80)) bump(t, 1);

  // Semillas con variedad de artistas y ligero componente aleatorio para que no repita siempre la misma lista.
  const rankedSeeds = seedPool
    .map((s) => ({ ...s, rank: s.weight * (0.75 + random() * 0.5) + (s.track.videoId ? 1.2 : 0) }))
    .sort((a, b) => b.rank - a.rank);
  const seeds: Track[] = [];
  const usedArtists = new Set<string>();
  const usedIds = new Set<string>();
  for (const { track } of rankedSeeds) {
    const key = normalize((track.artist.split(',')[0] ?? track.artist).trim());
    if (!key || usedArtists.has(key) || usedIds.has(track.id)) continue;
    usedArtists.add(key);
    usedIds.add(track.id);
    seeds.push(track);
    if (seeds.length >= 5) break;
  }

  const topArtists = [...artistWeight.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map((x) => x.name);
  const topCountries = [...countryListening(input).values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((c) => c.code);
  const topStyles = [...styleWeight.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([s]) => s);

  return {
    seeds,
    topArtists,
    topCountries,
    topStyles,
    totalSignals: input.favorites.length + input.liked.length + input.history.length + input.playlists.length,
  };
}

export interface ForYouResult {
  tracks: Track[];
  seedNames: string[];
  topCountries: string[];
  usedAi: boolean;
  aiProblem?: string;
}

export interface ForYouOptions {
  bridge: AtlasBridge;
  input: ListeningInput;
  count: number;
  allowAi: boolean;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  onPartial?: (tracks: Track[]) => void;
  random?: () => number;
}

export async function buildForYou(opts: ForYouOptions): Promise<ForYouResult> {
  const { bridge, input, count, allowAi, signal, onProgress, onPartial } = opts;
  const random = opts.random ?? Math.random;
  const taste = summarizeTaste(input, random);
  const known = knownMusic(input);

  if (!taste.seeds.length) {
    return { tracks: [], seedNames: [], topCountries: taste.topCountries, usedAi: false };
  }

  onProgress?.('Analizando tus favoritas y escuchas…');
  const resolvedSeeds: Track[] = [];
  for (const seed of taste.seeds) {
    if (signal?.aborted) break;
    if (seed.videoId) {
      resolvedSeeds.push(seed);
      continue;
    }
    const match = await resolveOnYouTube(bridge, seed.artist, seed.title).catch(() => null);
    if (match?.videoId) resolvedSeeds.push({ ...seed, videoId: match.videoId });
  }

  const scores = new Map<string, { track: Track; score: number; seeds: string[] }>();
  const addCandidate = (t: Track, boost: number, reason: string) => {
    if (!isSingleTrack(t) || looksLikeChannel(t.artist)) return;
    const artistNorm = normalize((t.artist.split(',')[0] ?? t.artist).trim());
    if (!artistNorm || known.ids.has(t.id) || known.artists.has(artistNorm)) return;
    const existing = scores.get(t.id);
    if (existing) {
      existing.score += boost;
      if (!existing.seeds.includes(reason)) existing.seeds.push(reason);
      return;
    }
    scores.set(t.id, { track: { ...t, note: t.note ?? reason }, score: boost, seeds: [reason] });
  };

  const materialize = (): Track[] => {
    const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
    const out: Track[] = [];
    const byArtist = new Map<string, number>();
    const perArtist = count <= 15 ? 1 : 2;
    for (const item of ranked) {
      const key = normalize((item.track.artist.split(',')[0] ?? item.track.artist).trim());
      const used = byArtist.get(key) ?? 0;
      if (used >= perArtist) continue;
      byArtist.set(key, used + 1);
      out.push(item.track);
      if (out.length >= count) break;
    }
    return out;
  };

  // 1) Local por defecto: radios de YouTube Music a partir de tus semillas.
  onProgress?.(`Armando radios a partir de ${resolvedSeeds.length} de tus canciones…`);
  await Promise.all(
    resolvedSeeds.map(async (seed) => {
      if (signal?.aborted || !seed.videoId) return;
      const related = await bridge.ytm.radio(seed.videoId, 30).catch(() => []);
      if (signal?.aborted) return;
      for (const rel of shuffle(related, random)) {
        addCandidate(
          { ...rel, origin: 'ytm-radio', note: `Afín a «${seed.title}» de ${seed.artist}` },
          1 + random() * 0.25,
          `Afín a «${seed.title}» de ${seed.artist}`,
        );
      }
      const partial = materialize();
      if (partial.length) onPartial?.(partial);
    }),
  );

  // 2) Refuerzo opcional con IA (solo si el usuario activó el permiso explícito en Ajustes).
  let usedAi = false;
  let aiProblem: string | undefined;
  const ai = allowAi ? activeAi() : null;
  if (allowAi && ai && !signal?.aborted) {
    onProgress?.(`Consultando a ${ai.label} con un resumen de tus gustos…`);
    const placesText = taste.topCountries.map((c) => countryByCode(c)?.name ?? c).join(', ');
    const summaryText = [
      'Recomienda canciones poco obvias que probablemente no he escuchado, afines a estos gustos:',
      taste.topArtists.length ? `artistas que me gustan: ${taste.topArtists.slice(0, 10).join(', ')}` : '',
      taste.topStyles.length ? `estilos frecuentes: ${taste.topStyles.join(', ')}` : '',
      placesText ? `países frecuentes: ${placesText}` : '',
    ]
      .filter(Boolean)
      .join('; ');
    const job: AiJob = {
      task: 'picks',
      input: {
        text: summaryText.slice(0, 295),
        popularity: 'any',
        // Solo se usan 15: se pide la lista pelada con un pequeño margen.
        count: Math.min(count, 15),
        lean: true,
        avoidArtists: known.names.slice(0, 80),
      },
    };
    try {
      const res = await runAi(job, { signal });
      const reader = new PicksReader();
      reader.push(res.text);
      usedAi = reader.picks.length > 0;
      for (const pick of reader.picks.slice(0, 15)) {
        if (signal?.aborted) break;
        const resolved = await resolveOnYouTube(bridge, pick.artist, pick.title).catch(() => null);
        if (!resolved) continue;
        addCandidate(
          {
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
            note: pick.why ?? `Sugerida para ti por ${ai.label}`,
          },
          2.2,
          pick.why ?? `Sugerida para ti por ${ai.label}`,
        );
      }
      const partial = materialize();
      if (partial.length) onPartial?.(partial);
    } catch (error) {
      if (!signal?.aborted) aiProblem = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    tracks: materialize(),
    seedNames: resolvedSeeds.map((s) => `${s.artist} — ${s.title}`),
    topCountries: taste.topCountries,
    usedAi,
    aiProblem,
  };
}
