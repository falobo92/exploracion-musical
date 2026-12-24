import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ServiceId, Track } from '@shared/types';
import { bridge, errorMessage } from '@/platform/bridge';
import { knowOrigins, learnOrigins } from '@/lib/knowOrigins';
import { countryByAi } from '@/lib/origins';
import { onLogout, useAccounts } from './accounts';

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
  /** Un «Me gusta» puesto o quitado desde aquí. */
  setLiked(track: Track, on: boolean): void;
  /** Al desconectar un servicio se borra lo que venía de él. */
  forget(service: ServiceId): void;
}

// Aquí no viaja la duda, así que un país sin confirmar no se copia.
const slim = (t: Track): Slim => ({ id: t.id, title: t.title, artist: t.artist, countryCode: t.countryUnchecked || countryByAi(t) ? undefined : t.countryCode, videoId: t.videoId });

/** De qué servicio vino (los ids de Spotify empiezan con `sp:`). */
const serviceOf = (t: Slim): ServiceId => (t.id.startsWith('sp:') ? 'spotify' : 'youtube');

const SERVICE_NAMES: Record<ServiceId, string> = { youtube: 'YouTube Music', spotify: 'Spotify' };

const unique = (tracks: Slim[]) => [...new Map(tracks.map((t) => [t.id, t])).values()];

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
          const failed = new Set<ServiceId>();
          let reads = 0;
          /** null = no se pudo leer (distinto de «está vacío»). */
          const read = <T,>(service: ServiceId, job: Promise<T>): Promise<T | null> =>
            job.then(
              (value) => {
                reads++;
                return value;
              },
              () => {
                failed.add(service);
                return null;
              },
            );
          let liked: Track[] | null = null;
          const fromLists: Track[] = [];
          /** Servicios cuyas listas se leyeron enteras: solo ahí se puede reemplazar lo guardado. */
          const complete = new Set<ServiceId>();
          if (accounts.youtube.connected) {
            liked = await read('youtube', bridge.ytm.likedSongs(500));
            const likedFailed = failed.delete('youtube');
            const lists = await read('youtube', bridge.ytm.myPlaylists());
            for (const list of (lists ?? []).filter((l) => l.id !== 'LM' && l.id !== 'VLLM').slice(0, 12)) {
              fromLists.push(...((await read('youtube', bridge.ytm.playlistTracks(list.id, 100))) ?? []));
            }
            if (!failed.has('youtube')) complete.add('youtube');
            if (likedFailed) failed.add('youtube');
          }
          if (accounts.spotify.connected) {
            const lists = await read('spotify', bridge.spotify.myPlaylists());
            for (const list of (lists ?? []).slice(0, 12)) fromLists.push(...((await read('spotify', bridge.spotify.playlistTracks(list.id, 100))) ?? []));
            if (!failed.has('spotify')) complete.add('spotify');
          }
          // Puede haberse desconectado algo mientras leíamos: eso ya no se guarda.
          const now = useAccounts.getState().accounts;
          const kept = get().playlists.filter((t) => !complete.has(serviceOf(t)));
          set({
            liked: (liked ? liked.map(slim) : get().liked).filter(() => now.youtube.connected),
            playlists: unique([...fromLists.map(slim), ...kept]).filter((t) => now[serviceOf(t)].connected),
            fetchedAt: reads ? Date.now() : get().fetchedAt,
            status: failed.size ? 'error' : 'idle',
            error: failed.size ? `No pude leer todo de ${[...failed].map((s) => SERVICE_NAMES[s]).join(' y ')}. Conservo lo que ya tenía.` : undefined,
          });
          // Ubica a sus artistas: el catálogo de la app, todos; en la red (MusicBrainz, 1 por segundo), poco a poco.
          void knowOrigins([...(liked ?? []), ...fromLists], { max: 250 }).catch(() => undefined);
        } catch (error) {
          set({ status: 'error', error: errorMessage(error) });
        }
      },
      setLiked: (track, on) => {
        const others = get().liked.filter((t) => t.id !== track.id && (!track.videoId || t.videoId !== track.videoId));
        set({ liked: on ? [slim(track), ...others] : others });
        learnOrigins([track]);
      },
      forget: (service) => {
        const liked = service === 'youtube' ? [] : get().liked;
        const playlists = get().playlists.filter((t) => serviceOf(t) !== service);
        set({ liked, playlists, fetchedAt: liked.length || playlists.length ? get().fetchedAt : 0, status: 'idle', error: undefined });
      },
    }),
    { name: 'atlas.external.v1', partialize: (s) => ({ liked: s.liked, playlists: s.playlists, fetchedAt: s.fetchedAt }) },
  ),
);


onLogout.add((service) => useExternal.getState().forget(service));
