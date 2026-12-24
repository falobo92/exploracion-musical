import type { Track } from '@shared/types';
import { EARTH_KM, planJourney, type Journey, type JourneyOptions, type Leg } from './journey';
import { angle, type Vec } from './sphere';

/**
 * Viaje con transición suave: combina distancia geodésica 2-opt con penalizaciones por saltos
 * bruscos de año/década confirmada y BPM verificado. Si no hay años ni BPM comprobados, degrada
 * al orden geográfico puro de `planJourney`.
 */

export interface SmoothJourneyOptions extends JourneyOptions {
  /** Penalización equivalente en kilómetros por cada año de diferencia. */
  yearPenaltyKm?: number;
  /** Penalización adicional en kilómetros al cambiar de década. */
  decadePenaltyKm?: number;
  /** Penalización equivalente en kilómetros por cada BPM de diferencia verificado. */
  bpmPenaltyKm?: number;
}

export interface SmoothJourney extends Journey {
  /** Salto promedio en años entre pistas consecutivas con año confirmado. */
  avgYearJump: number | null;
  /** Salto promedio en BPM entre pistas consecutivas con BPM verificado. */
  avgBpmJump: number | null;
}

interface SmoothNode {
  track: Track;
  at: Vec;
  year?: number;
  bpm?: number;
}

const DEFAULT_YEAR_PENALTY_KM = 30;
const DEFAULT_DECADE_PENALTY_KM = 250;
const DEFAULT_BPM_PENALTY_KM = 22;

/** Extrae el año solo si no está marcado como estimado por IA. */
function verifiedYear(track: Track): number | undefined {
  if (track.estimatedYear || !track.year) return undefined;
  const match = track.year.match(/\b(1[89]\d{2}|20\d{2}|2100)\b/);
  return match ? Number(match[1]) : undefined;
}

/** Extrae BPM solo si consta como verificado (`bpmSource === 'verified'`). */
function verifiedBpm(track: Track): number | undefined {
  if (track.bpmSource !== 'verified' || typeof track.bpm !== 'number' || !Number.isFinite(track.bpm) || track.bpm <= 0) return undefined;
  return track.bpm;
}

function transitionCost(a: SmoothNode, b: SmoothNode, opts: Required<Pick<SmoothJourneyOptions, 'yearPenaltyKm' | 'decadePenaltyKm' | 'bpmPenaltyKm'>>): number {
  let cost = angle(a.at, b.at) * EARTH_KM;
  if (a.year !== undefined && b.year !== undefined) {
    cost += Math.abs(a.year - b.year) * opts.yearPenaltyKm;
    if (Math.floor(a.year / 10) !== Math.floor(b.year / 10)) cost += opts.decadePenaltyKm;
  }
  if (a.bpm !== undefined && b.bpm !== undefined) {
    cost += Math.abs(a.bpm - b.bpm) * opts.bpmPenaltyKm;
  }
  return cost;
}

function routeSmooth(nodes: SmoothNode[], opts: Required<Pick<SmoothJourneyOptions, 'yearPenaltyKm' | 'decadePenaltyKm' | 'bpmPenaltyKm'>>): number[] {
  const order = [0];
  const left = new Set(nodes.keys());
  left.delete(0);

  while (left.size) {
    const here = order[order.length - 1];
    let best = -1;
    let bestCost = Infinity;
    for (const i of left) {
      const c = transitionCost(nodes[here], nodes[i], opts);
      if (c < bestCost) {
        bestCost = c;
        best = i;
      }
    }
    order.push(best);
    left.delete(best);
  }

  // 2-opt sobre camino abierto con la misma función de coste combinado.
  for (let better = true; better; ) {
    better = false;
    for (let i = 1; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const [a, b, c, d] = [order[i - 1], order[i], order[j], order[j + 1]];
        const before = transitionCost(nodes[a], nodes[b], opts) + (d === undefined ? 0 : transitionCost(nodes[c], nodes[d], opts));
        const after = transitionCost(nodes[a], nodes[c], opts) + (d === undefined ? 0 : transitionCost(nodes[b], nodes[d], opts));
        if (before - after <= 1e-6) continue;
        order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse());
        better = true;
      }
    }
  }
  return order;
}

function computeAverages(ordered: Track[]): { avgYearJump: number | null; avgBpmJump: number | null } {
  let yearSum = 0;
  let yearPairs = 0;
  let bpmSum = 0;
  let bpmPairs = 0;
  for (let i = 1; i < ordered.length; i++) {
    const yPrev = verifiedYear(ordered[i - 1]);
    const yCurr = verifiedYear(ordered[i]);
    if (yPrev !== undefined && yCurr !== undefined) {
      yearSum += Math.abs(yCurr - yPrev);
      yearPairs++;
    }
    const bPrev = verifiedBpm(ordered[i - 1]);
    const bCurr = verifiedBpm(ordered[i]);
    if (bPrev !== undefined && bCurr !== undefined) {
      bpmSum += Math.abs(bCurr - bPrev);
      bpmPairs++;
    }
  }
  return {
    avgYearJump: yearPairs ? yearSum / yearPairs : null,
    avgBpmJump: bpmPairs ? bpmSum / bpmPairs : null,
  };
}

export function planSmoothJourney(
  tracks: Track[],
  pointOf: (track: Track) => Vec | undefined,
  options: SmoothJourneyOptions = {},
): SmoothJourney {
  const {
    startId,
    countryOf = (t) => t.countryCode,
    yearPenaltyKm = DEFAULT_YEAR_PENALTY_KM,
    decadePenaltyKm = DEFAULT_DECADE_PENALTY_KM,
    bpmPenaltyKm = DEFAULT_BPM_PENALTY_KM,
  } = options;

  const nodes: SmoothNode[] = [];
  const nowhere: Track[] = [];
  let hasSmoothSignal = false;

  for (const track of tracks) {
    const at = pointOf(track);
    if (!at) {
      nowhere.push(track);
      continue;
    }
    const year = verifiedYear(track);
    const bpm = verifiedBpm(track);
    if (year !== undefined || bpm !== undefined) hasSmoothSignal = true;
    nodes.push({ track, at, year, bpm });
  }

  // Sin años confirmados ni BPM verificado, delegamos exactamente al recorrido geográfico puro.
  if (!hasSmoothSignal) {
    const pure = planJourney(tracks, pointOf, { startId, countryOf });
    return { ...pure, avgYearJump: null, avgBpmJump: null };
  }

  if (startId !== undefined) {
    const startIdx = nodes.findIndex((n) => n.track.id === startId);
    if (startIdx > 0) {
      const [first] = nodes.splice(startIdx, 1);
      nodes.unshift(first);
    }
  }

  const visit = nodes.length ? routeSmooth(nodes, { yearPenaltyKm, decadePenaltyKm, bpmPenaltyKm }).map((i) => nodes[i]) : [];
  const legs: Leg[] = [];
  for (let i = 1; i < visit.length; i++) {
    const km = angle(visit[i - 1].at, visit[i].at) * EARTH_KM;
    // Mantiene el contrato de `Journey.legs`: solo transiciones que realmente se desplazan en el mapa.
    if (km > 0.01) {
      legs.push({ from: visit[i - 1].track, to: visit[i].track, km });
    }
  }

  const placedTracks = visit.map((n) => n.track);
  const { avgYearJump, avgBpmJump } = computeAverages(placedTracks);

  return {
    tracks: [...placedTracks, ...nowhere],
    km: legs.reduce((sum, leg) => sum + leg.km, 0),
    legs,
    countries: [...new Set(placedTracks.map(countryOf).filter((c): c is string => Boolean(c)))],
    avgYearJump,
    avgBpmJump,
  };
}
