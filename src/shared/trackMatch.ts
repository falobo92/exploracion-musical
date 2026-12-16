import { artistLookupKey } from './musicbrainz';
import { cleanTitle, normalize, splitArtistTitle } from './text';
import type { Track } from './types';

/** Mantiene palabras cortas y alfabetos no latinos. «Fe» no equivale a «Fe en ti». */
export function titleKey(title: string): string {
  return normalize(cleanTitle(title))
    .replace(/(?:\s+|\s*[([])(?:feat\.?|ft\.?|featuring)\s+.*$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function sameArtist(wanted: string, actual: string): boolean {
  const key = artistLookupKey(wanted);
  return Boolean(key && key === artistLookupKey(actual));
}

/** No compensa un artista equivocado con un título exacto, ni al revés. */
export function bestRecording(results: Track[], artist: string, title: string): Track | null {
  const wanted = titleKey(title);
  if (!wanted) return null;
  let best: Track | null = null;
  let highest = 0;
  for (const candidate of results) {
    const split = candidate.kind === 'video' ? splitArtistTitle(candidate.title) : undefined;
    const embedded = split?.artist && sameArtist(artist, split.artist);
    if (!embedded && !sameArtist(artist, candidate.artist)) continue;
    const actual = titleKey(embedded && split ? split.title : candidate.title);
    const exact = actual === wanted;
    const variant = actual.replace(/ (?:live|en vivo|remaster(?:ed|izado)?|version en vivo|official video|official audio|video oficial)(?: \d{4})?$/, '');
    if (!exact && variant !== wanted) continue;
    const score = (exact ? 3 : 1) + (candidate.kind === 'song' ? 1 : 0);
    if (score > highest) {
      best = candidate;
      highest = score;
    }
  }
  return best;
}

export function spotifyTrackQuery(artist: string, title: string): string {
  return `track:"${cleanTitle(title).replace(/"/g, '')}" artist:"${artist.split(',')[0].replace(/"/g, '')}"`;
}
