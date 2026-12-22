import type { Track } from '@shared/types';

export type TrackSort = 'relevance' | 'bpm-desc' | 'bpm-asc' | 'year-desc' | 'views-asc';

export const TRACK_SORT_OPTIONS: Array<{ value: TrackSort; label: string; hint?: string }> = [
  { value: 'relevance', label: 'Relevancia', hint: 'Verificadas primero' },
  { value: 'bpm-desc', label: 'Más rápida (BPM ↓)', hint: 'Pistas con BPM arriba' },
  { value: 'bpm-asc', label: 'Más lenta (BPM ↑)', hint: 'Pistas con BPM arriba' },
  { value: 'year-desc', label: 'Más reciente', hint: 'Por año de publicación' },
  { value: 'views-asc', label: 'Menos escuchadas', hint: 'Reproducciones de YouTube' },
];

const numYear = (y?: string) => {
  const n = Number(y?.match(/^\d{4}/)?.[0]);
  return Number.isFinite(n) ? n : -1;
};

/** Ordena una lista de resultados sin filtrar ni descartar ninguna canción. */
export function sortTracks(tracks: Track[], sort: TrackSort): Track[] {
  if (sort === 'relevance' || tracks.length <= 1) return tracks;
  const indexed = tracks.map((track, idx) => ({ track, idx }));
  indexed.sort((a, b) => {
    if (sort === 'bpm-desc' || sort === 'bpm-asc') {
      const ab = a.track.bpm;
      const bb = b.track.bpm;
      if (ab !== undefined && bb === undefined) return -1;
      if (ab === undefined && bb !== undefined) return 1;
      if (ab !== undefined && bb !== undefined && ab !== bb) {
        return sort === 'bpm-desc' ? bb - ab : ab - bb;
      }
      return a.idx - b.idx;
    }
    if (sort === 'year-desc') {
      const ay = numYear(a.track.year);
      const by = numYear(b.track.year);
      if (ay !== by) return by - ay;
      return a.idx - b.idx;
    }
    if (sort === 'views-asc') {
      const av = a.track.views;
      const bv = b.track.views;
      if (av !== undefined && bv === undefined) return -1;
      if (av === undefined && bv !== undefined) return 1;
      if (av !== undefined && bv !== undefined && av !== bv) return av - bv;
      return a.idx - b.idx;
    }
    return a.idx - b.idx;
  });
  return indexed.map((x) => x.track);
}
