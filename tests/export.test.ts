import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { exportTracks, trackUrl } from '@/lib/export';

const tracks: Track[] = [
  { id: 'yt:a', title: 'La Danza del Petrolero', artist: 'Los Mirlos', videoId: 'a', durationSec: 228, countryCode: 'PE', style: 'Cumbia amazónica' },
  { id: 'q:x', title: 'Canción "rara"', artist: 'Alguien, Otro' },
];

describe('exportar', () => {
  it('genera enlaces útiles', () => {
    expect(trackUrl(tracks[0])).toBe('https://music.youtube.com/watch?v=a');
    expect(trackUrl({ id: 's', title: 'x', artist: 'y', spotifyUri: 'spotify:track:123' })).toBe('https://open.spotify.com/track/123');
    expect(trackUrl(tracks[1])).toContain('music.youtube.com/search?q=');
  });

  it('CSV con comillas escapadas y país legible', () => {
    const csv = exportTracks(tracks, 'Prueba', 'csv', (t) => t.countryCode);
    const [header, first, second] = csv.split('\n');
    expect(header.startsWith('Artista,Canción')).toBe(true);
    expect(first).toContain('"Perú"');
    expect(second).toContain('"Canción ""rara"""');
  });

  it('M3U con duración y enlace', () => {
    const m3u = exportTracks(tracks, 'Prueba', 'm3u', () => undefined).split('\n');
    expect(m3u[0]).toBe('#EXTM3U');
    expect(m3u).toContain('#EXTINF:228,Los Mirlos - La Danza del Petrolero');
    expect(m3u).toContain('https://music.youtube.com/watch?v=a');
  });

  it('JSON con todos los datos', () => {
    const data = JSON.parse(exportTracks(tracks, 'Prueba', 'json', (t) => t.countryCode));
    expect(data.tracks[0]).toMatchObject({ artist: 'Los Mirlos', country: 'Perú', youtubeVideoId: 'a' });
  });
});
