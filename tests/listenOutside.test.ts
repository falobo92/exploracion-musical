import { describe, expect, it } from 'vitest';
import { listeningLinks } from '@/lib/listenOutside';

const song = { artist: 'Ana & Eli', title: 'Sol / Mar #2 + más?' };
const videoId = 'aBc_De-1234';
const spotifyId = '1234567890abcdefghijAB';

describe('Abrir la canción en otra app', () => {
  it('enlaza cada grabación cuando están identificadas', () => {
    expect(listeningLinks({ ...song, videoId, spotifyUri: 'spotify:track:' + spotifyId })).toEqual([
      { label: 'YouTube Music', href: 'https://music.youtube.com/watch?v=' + videoId },
      { label: 'Spotify', href: 'https://open.spotify.com/track/' + spotifyId },
    ]);
  });
  it('si solo hay vídeo, usa una búsqueda explícita en Spotify', () => {
    const [yt, sp] = listeningLinks({ ...song, videoId });
    expect(yt.label).toBe('YouTube Music');
    expect(sp.label).toBe('Buscar en Spotify');
    expect(sp.href).toBe('https://open.spotify.com/search/' + encodeURIComponent(song.artist + ' ' + song.title));
  });
  it('descarta los identificadores inválidos y conserva la consulta completa', () => {
    const [yt, sp] = listeningLinks({ ...song, videoId: 'incorrecto&list=otra', spotifyUri: 'spotify:album:' + spotifyId });
    expect(yt.label).toBe('Buscar en YouTube Music');
    expect(new URL(yt.href).searchParams.get('q')).toBe(song.artist + ' ' + song.title);
    expect(sp.label).toBe('Buscar en Spotify');
    expect(new URL(sp.href).pathname.split('/')).toHaveLength(3);
  });
});
