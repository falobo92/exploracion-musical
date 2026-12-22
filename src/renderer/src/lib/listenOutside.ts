import type { Track } from '@shared/types';

/** Un enlace por servicio. Si no conocemos la grabación, la acción debe decir que es una búsqueda. */
export function listeningLinks(track: Pick<Track, 'artist' | 'title' | 'videoId' | 'spotifyUri'>) {
  const query = encodeURIComponent(`${track.artist} ${track.title}`.trim());
  const video = /^[\w-]{11}$/.test(track.videoId ?? '') ? track.videoId : undefined;
  const spotify = /^spotify:track:([a-zA-Z0-9]{22})$/.exec(track.spotifyUri ?? '')?.[1];
  return [
    {
      label: video ? 'YouTube Music' : 'Buscar en YouTube Music',
      href: video ? `https://music.youtube.com/watch?v=${video}` : `https://music.youtube.com/search?q=${query}`,
    },
    {
      label: spotify ? 'Spotify' : 'Buscar en Spotify',
      href: spotify ? `https://open.spotify.com/track/${spotify}` : `https://open.spotify.com/search/${query}`,
    },
  ];
}
