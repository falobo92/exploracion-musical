import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Track } from '@shared/types';
import { bridge, errorMessage } from '@/platform/bridge';
import { locateArtists } from '@/lib/enrich';
import { useAccounts } from './accounts';

/**
 * Tus «Me gusta» y listas de YouTube Music / Spotify, leídos para el mapa de calor y para
 * saber qué ya conoces. Solo en la app de escritorio (donde están tus sesiones).
 */

type Slim = Pick<Track, 'id' | 'title' | 'artist' | 'countryCode' | 'videoId'>;

interface ExternalStore {
  liked: Slim[];
  playlists: Slim[];
  fetchedAt: number;
  status: 'idle' | 'loading' | 'error';
  error?: string;
  importLibrary(): Promise<void>;
}

const slim = (t: Track): Slim => ({ id: t.id, title: t.title, artist: t.artist, countryCode: t.countryCode, videoId: t.videoId });

export const useExternal = create<ExternalStore>()(
  persist(
    (set, get) => ({
      liked: [],
      playlists: [],
      fetchedAt: 0,
      status: 'idle',
      importLibrary: async () => {
        if (get().status === 'loading') return;
        const accounts = useAccounts.getState().accounts;
        if (!accounts.youtube.connected && !accounts.spotify.connected) return;
        set({ status: 'loading', error: undefined });
        try {
          const liked: Track[] = [];
          const fromLists: Track[] = [];
          if (accounts.youtube.connected) {
            liked.push(...(await bridge.ytm.likedSongs(500).catch(() => [])));
            const lists = await bridge.ytm.myPlaylists().catch(() => []);
            for (const list of lists.filter((l) => l.id !== 'LM' && l.id !== 'VLLM').slice(0, 12)) {
              fromLists.push(...(await bridge.ytm.playlistTracks(list.id, 100).catch(() => [])));
            }
          }
          if (accounts.spotify.connected) {
            const lists = await bridge.spotify.myPlaylists().catch(() => []);
            for (const list of lists.slice(0, 12)) fromLists.push(...(await bridge.spotify.playlistTracks(list.id, 100).catch(() => [])));
          }
          set({ liked: liked.map(slim), playlists: fromLists.map(slim), fetchedAt: Date.now(), status: 'idle' });
          // Ubica a sus artistas en el mapa poco a poco (MusicBrainz, 1 por segundo, con caché).
          locateArtists([...liked, ...fromLists], 250);
        } catch (error) {
          set({ status: 'error', error: errorMessage(error) });
        }
      },
    }),
    { name: 'atlas.external.v1', partialize: (s) => ({ liked: s.liked, playlists: s.playlists, fetchedAt: s.fetchedAt }) },
  ),
);
