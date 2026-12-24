import type { AtlasBridge } from '@shared/bridge';
import type { AiProviderStatus, AiRunResult } from '@shared/types';
import type { LinkClient } from './linkClient';

/** El puente del computador, usado desde el teléfono: lo mismo que ve su ventana, menos lo que cambia cuentas o claves. */

export function deskParts(desk: LinkClient) {
  const running = new Map<string, AbortController>();
  return {
    ytm: {
      search: (...a) => desk.call('ytm.search', a),
      searchPlaylists: (...a) => desk.call('ytm.searchPlaylists', a),
      playlistTracks: (...a) => desk.call('ytm.playlistTracks', a),
      radio: (...a) => desk.call('ytm.radio', a),
      artistSongs: (...a) => desk.call('ytm.artistSongs', a),
      artists: (...a) => desk.call('ytm.artists', a),
      artistPage: (...a) => desk.call('ytm.artistPage', a),
      album: (...a) => desk.call('ytm.album', a),
      suggestions: (...a) => desk.call<string[]>('ytm.suggestions', a).catch(() => []),
      myPlaylists: () => desk.call('ytm.myPlaylists', []),
      likedSongs: (...a) => desk.call('ytm.likedSongs', a),
      createPlaylist: (...a) => desk.call('ytm.createPlaylist', a),
      rate: (...a) => desk.call('ytm.rate', a),
    } satisfies AtlasBridge['ytm'],
    spotify: {
      search: (...a) => desk.call('spotify.search', a),
      searchPlaylists: (...a) => desk.call('spotify.searchPlaylists', a),
      myPlaylists: () => desk.call('spotify.myPlaylists', []),
      playlistTracks: (...a) => desk.call('spotify.playlistTracks', a),
      createPlaylist: (...a) => desk.call('spotify.createPlaylist', a),
    } satisfies Omit<AtlasBridge['spotify'], 'open'>,
    musicbrainz: {
      artists: (...a) => desk.call('musicbrainz.artists', a),
      recordings: (...a) => desk.call('musicbrainz.recordings', a),
      locate: (...a) => desk.call('musicbrainz.locate', a),
      identify: (...a) => desk.call('musicbrainz.identify', a),
      areaCountries: (...a) => desk.call('musicbrainz.areaCountries', a),
      status: () => desk.call('musicbrainz.status', []),
      credits: (...a) => desk.call('musicbrainz.credits', a),
      labelReleases: (...a) => desk.call('musicbrainz.labelReleases', a),
      archivalReleases: (...a) => desk.call('musicbrainz.archivalReleases', a),
    } satisfies AtlasBridge['musicbrainz'],
    wikidata: {
      artists: (...a) => desk.call('wikidata.artists', a),
      identify: (...a) => desk.call('wikidata.identify', a),
    } satisfies NonNullable<AtlasBridge['wikidata']>,
    indie: { releases: (...a) => desk.call('indie.releases', a) } satisfies NonNullable<AtlasBridge['indie']>,
    crates: {
      info: () => desk.call('crates.info', []),
      dig: (...a) => desk.call('crates.dig', a),
      alive: (...a) => desk.call('crates.alive', a),
      past: (...a) => desk.call('crates.past', a),
      discs: (...a) => desk.call('crates.discs', a),
      byLabel: (...a) => desk.call('crates.byLabel', a),
      archaeology: (...a) => desk.call('crates.archaeology', a),
    } satisfies NonNullable<AtlasBridge['crates']>,
    archive: {
      search: (...a) => desk.call('archive.search', a),
      item: (...a) => desk.call('archive.item', a),
    } satisfies NonNullable<AtlasBridge['archive']>,
    radio: {
      stations: (...a) => desk.call('radio.stations', a),
    } satisfies NonNullable<AtlasBridge['radio']>,
    knowledge: {
      summary: (...a) => desk.call('knowledge.summary', a),
      scene: (...a) => desk.call('knowledge.scene', a),
      pages: (...a) => desk.call('knowledge.pages', a),
      tagged: (...a) => desk.call('knowledge.tagged', a),
      tempos: (...a) => desk.call('knowledge.tempos', a),
    } satisfies AtlasBridge['knowledge'],
    ai: {
      providers: async (): Promise<AiProviderStatus[]> => (await desk.call<{ providers: AiProviderStatus[] }>('ai.status', [])).providers,
      async run(job, provider, choice, streamId, onDelta): Promise<AiRunResult> {
        const id = streamId ?? `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        const controller = new AbortController();
        running.set(id, controller);
        try {
          return await desk.run<AiRunResult>([job, provider, choice, id], (text) => onDelta({ id, text }), controller.signal);
        } finally {
          running.delete(id);
        }
      },
      /** `false`: esa tarea no es del computador. */
      cancel(streamId: string): boolean {
        const controller = running.get(streamId);
        if (!controller) return false;
        controller.abort();
        void desk.call('ai.cancel', [streamId]).catch(() => undefined);
        return true;
      },
      limits: (...a: Parameters<AtlasBridge['ai']['limits']>) => desk.call<Awaited<ReturnType<AtlasBridge['ai']['limits']>>>('ai.limits', a),
      keyStatus: (...a: Parameters<AtlasBridge['ai']['keyStatus']>) => desk.call<Awaited<ReturnType<AtlasBridge['ai']['keyStatus']>>>('ai.keyStatus', a),
    } satisfies {
      providers(): Promise<AiProviderStatus[]>;
      run(job: Parameters<AtlasBridge['ai']['run']>[0], provider: Parameters<AtlasBridge['ai']['run']>[1], choice: Parameters<AtlasBridge['ai']['run']>[2], streamId: string | undefined, onDelta: (event: { id: string; text: string }) => void): Promise<AiRunResult>;
      cancel(streamId: string): boolean;
      limits: AtlasBridge['ai']['limits'];
      keyStatus: AtlasBridge['ai']['keyStatus'];
    },
  };
}
