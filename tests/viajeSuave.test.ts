import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { planJourney } from '@/lib/journey';
import { planSmoothJourney } from '@/lib/smoothJourney';
import { toVec, type Vec } from '@/lib/sphere';

const PLACES: Record<string, [number, number]> = {
  santiago: [-33.45, -70.67],
  valparaiso: [-33.05, -71.62],
  lima: [-12.05, -77.04],
  bogota: [4.71, -74.07],
  madrid: [40.42, -3.7],
  tokio: [35.68, 139.69],
};

const song = (id: string, city: string, extra: Partial<Track> = {}): Track => ({
  id,
  title: id,
  artist: 'A',
  city,
  durationSec: 200,
  ...extra,
});

const pointOf = (t: Track): Vec | undefined => (PLACES[t.city!] ? toVec(...PLACES[t.city!]) : undefined);

describe('transición geográfica suave (planSmoothJourney)', () => {
  it('mejora los saltos de década y BPM verificado frente al orden geográfico puro', () => {
    const tracks = [
      song('a', 'santiago', { year: '1970', bpm: 90, bpmSource: 'verified' }),
      song('b', 'valparaiso', { year: '2024', bpm: 150, bpmSource: 'verified' }),
      song('c', 'lima', { year: '1972', bpm: 92, bpmSource: 'verified' }),
      song('d', 'bogota', { year: '2023', bpm: 148, bpmSource: 'verified' }),
    ];

    const pure = planJourney(tracks, pointOf);
    const smooth = planSmoothJourney(tracks, pointOf, { yearPenaltyKm: 40, decadePenaltyKm: 600, bpmPenaltyKm: 35 });

    const avgGap = (list: Track[], pick: (t: Track) => number) => {
      let sum = 0;
      for (let i = 1; i < list.length; i++) sum += Math.abs(pick(list[i]) - pick(list[i - 1]));
      return sum / (list.length - 1);
    };

    const pureYearJump = avgGap(pure.tracks, (t) => Number(t.year));
    const pureBpmJump = avgGap(pure.tracks, (t) => t.bpm!);

    expect(smooth.avgYearJump).not.toBeNull();
    expect(smooth.avgBpmJump).not.toBeNull();
    expect(smooth.avgYearJump!).toBeLessThan(pureYearJump);
    expect(smooth.avgBpmJump!).toBeLessThan(pureBpmJump);
    expect(smooth.tracks.map((t) => t.id)).toEqual(['a', 'c', 'd', 'b']);
  });

  it('degrada al orden geográfico puro cuando no hay año confirmado ni BPM verificado', () => {
    const tracks = [
      song('cl', 'santiago', { year: '1970', estimatedYear: true, bpm: 90, bpmSource: 'ai' }),
      song('es', 'madrid', { bpm: 140, bpmSource: 'ai' }),
      song('pe', 'lima', { year: '1975', estimatedYear: true }),
      song('jp', 'tokio'),
    ];

    const pure = planJourney(tracks, pointOf);
    const smooth = planSmoothJourney(tracks, pointOf);

    expect(smooth.tracks.map((t) => t.id)).toEqual(pure.tracks.map((t) => t.id));
    expect(smooth.km).toBeCloseTo(pure.km, 5);
    expect(smooth.avgYearJump).toBeNull();
    expect(smooth.avgBpmJump).toBeNull();
  });

  it('ignora años estimados y BPM sugeridos por IA al calcular las métricas', () => {
    const tracks = [
      song('a', 'santiago', { year: '1970', bpm: 90, bpmSource: 'verified' }),
      song('b', 'lima', { year: '2020', estimatedYear: true, bpm: 180, bpmSource: 'ai' }),
    ];

    const smooth = planSmoothJourney(tracks, pointOf);
    expect(smooth.avgYearJump).toBeNull();
    expect(smooth.avgBpmJump).toBeNull();
  });
});
