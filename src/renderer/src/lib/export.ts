import type { Track } from '@shared/types';
import { formatDuration } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { plural } from './format';
import type { ExploreNote } from './exploreRun';
import type { SearchQuery } from './searchQuery';

export type ExportFormat = 'txt' | 'csv' | 'json' | 'm3u';

/** Lo que acompaña a las canciones cuando se exporta una búsqueda. */
export interface ExportSearch {
  query?: SearchQuery | null;
  note?: ExploreNote | null;
}

/** Qué está comprobado de cada canción y en qué catálogo (null = sin comprobar). */
export function evidenceOf(t: Track) {
  return {
    country: !t.countryUnchecked && t.countrySource ? t.countrySource : null,
    genre: t.genreSource && t.genreSource !== 'ai' ? t.genreSource : null,
    year: Boolean(t.year && !t.estimatedYear),
    popularity: t.views !== undefined && !t.popularityUnchecked,
  };
}

export function trackUrl(track: Track): string {
  if (track.videoId) return `https://music.youtube.com/watch?v=${track.videoId}`;
  if (track.spotifyUri) return `https://open.spotify.com/${track.spotifyUri.split(':').slice(1).join('/')}`;
  return `https://music.youtube.com/search?q=${encodeURIComponent(`${track.artist} ${track.title}`)}`;
}

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export function exportTracks(
  tracks: Track[],
  title: string,
  format: ExportFormat,
  countryOf: (t: Track) => string | undefined,
  search?: ExportSearch,
): string {
  const date = new Date().toLocaleDateString('es-CL', { year: 'numeric', month: 'long', day: 'numeric' });
  if (format === 'json') {
    const note = search?.note;
    return JSON.stringify(
      {
        app: 'Atlas Sónico',
        schema: 'atlas.search/1',
        title,
        date: new Date().toISOString(),
        // La búsqueda en forma canónica: con ella se repite o se compara una exploración.
        query: search?.query ?? null,
        note: note
          ? {
              interpretation: note.interpretation || null,
              story: note.story || null,
              storySource: note.source?.label ?? null,
              method: note.method || null,
              selection: note.selection ?? null,
              savedAt: note.cachedAt ? new Date(note.cachedAt).toISOString() : null,
            }
          : null,
        tracks: tracks.map((t) => ({
          artist: t.artist,
          title: t.title,
          album: t.album ?? null,
          year: t.year ?? null,
          country: countryByCode(countryOf(t))?.name ?? null,
          countryCode: countryOf(t) ?? null,
          style: t.style ?? null,
          note: t.note ?? null,
          city: t.city ?? null,
          views: t.views ?? null,
          youtubeVideoId: t.videoId ?? null,
          spotifyUri: t.spotifyUri ?? null,
          url: trackUrl(t),
          verified: evidenceOf(t),
          // Por qué se eligió, con sus fuentes.
          evidence: t.evidence ?? null,
        })),
      },
      null,
      2,
    );
  }
  if (format === 'csv') {
    const header = ['Artista', 'Canción', 'Álbum', 'Año', 'País', 'Estilo', 'Duración', 'Nota', 'Enlace'];
    const rows = tracks.map((t) =>
      [t.artist, t.title, t.album, t.year, countryByCode(countryOf(t))?.name, t.style, formatDuration(t.durationSec), t.note, trackUrl(t)]
        .map(csvCell)
        .join(','),
    );
    return [header.join(','), ...rows].join('\n');
  }
  if (format === 'm3u') {
    return ['#EXTM3U', `#PLAYLIST:${title}`, ...tracks.flatMap((t) => [`#EXTINF:${t.durationSec ?? -1},${t.artist} - ${t.title}`, trackUrl(t)])].join('\n');
  }
  const lines = [`ATLAS SÓNICO — ${title}`, date, plural(tracks.length, 'canción', 'canciones'), ''];
  tracks.forEach((t, i) => {
    const country = countryByCode(countryOf(t));
    lines.push(`${String(i + 1).padStart(2, ' ')}. ${t.artist} — ${t.title}`);
    const meta = [country && `${country.flag} ${country.name}`, t.style, t.year, formatDuration(t.durationSec)].filter(Boolean).join(' · ');
    if (meta) lines.push(`    ${meta}`);
    if (t.note) lines.push(`    ${t.note}`);
    lines.push(`    ${trackUrl(t)}`);
    lines.push('');
  });
  return lines.join('\n');
}

export function downloadText(filename: string, text: string, mime = 'text/plain'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
