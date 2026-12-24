import type { InvokeChannel } from './bridge';
import type { RelayStatus } from './relay';
import type { Track } from './types';

/**
 * El enlace entre el teléfono y la app de escritorio. El teléfono pide por HTTP lo mismo que la interfaz
 * pide por dentro, pero solo lo de esta lista: nada que abra programas, cambie cuentas o guarde claves.
 */

export const LINK_CHANNELS = [
  'accounts.get',
  'ytm.search', 'ytm.searchPlaylists', 'ytm.playlistTracks', 'ytm.radio', 'ytm.artistSongs', 'ytm.artists', 'ytm.artistPage',
  'ytm.album', 'ytm.suggestions', 'ytm.myPlaylists', 'ytm.likedSongs', 'ytm.createPlaylist', 'ytm.rate',
  'spotify.search', 'spotify.searchPlaylists', 'spotify.myPlaylists', 'spotify.playlistTracks', 'spotify.createPlaylist',
  'musicbrainz.artists', 'musicbrainz.recordings', 'musicbrainz.locate', 'musicbrainz.identify', 'musicbrainz.areaCountries',
  'musicbrainz.status', 'musicbrainz.credits', 'musicbrainz.labelReleases', 'musicbrainz.archivalReleases',
  'wikidata.artists', 'wikidata.identify',
  'indie.releases',
  'crates.info', 'crates.dig', 'crates.alive', 'crates.past', 'crates.discs', 'crates.byLabel', 'crates.archaeology',
  'archive.search', 'archive.item',
  'radio.stations',
  'ai.status', 'ai.run', 'ai.cancel', 'ai.limits', 'ai.keyStatus',
  'knowledge.summary', 'knowledge.scene', 'knowledge.pages', 'knowledge.tagged', 'knowledge.tempos',
] as const satisfies readonly InvokeChannel[];

/** Lo que contesta la ventana del computador, donde viven la biblioteca y la cola. */
export const LINK_WINDOW_CHANNELS = ['library.sync', 'desk.play'] as const;

export type LinkChannel = (typeof LINK_CHANNELS)[number] | (typeof LINK_WINDOW_CHANNELS)[number];

const ALLOWED = new Set<string>([...LINK_CHANNELS, ...LINK_WINDOW_CHANNELS]);
export const isLinkChannel = (channel: unknown): channel is LinkChannel => typeof channel === 'string' && ALLOWED.has(channel);

/** Lo que el proceso principal le pregunta a la ventana. */
export interface LinkWindowRequest {
  id: string;
  channel: (typeof LINK_WINDOW_CHANNELS)[number];
  args: unknown[];
}

export interface LinkCall {
  channel: LinkChannel;
  args: unknown[];
}

/** Una respuesta llega en líneas: partes del texto de la IA, latidos para que nadie corte, y al final el resultado. */
export type LinkLine = { delta: string } | { beat: 1 } | { ok: true; value: unknown } | { ok: false; message: string };

/** «Escuchar en el computador»: la lista, por dónde va y en qué segundo. */
export interface DeskPlay {
  tracks: Track[];
  index: number;
  position?: number;
  title?: string;
}

export interface LinkDevice {
  id: string;
  name: string;
  createdAt: number;
  lastSeen: number;
}

/** Cómo está Tailscale en este equipo. */
export type TailscaleState = 'missing' | 'stopped' | 'signedOut' | 'needsPermission' | 'needsHttps' | 'ready' | 'error';

export interface LinkStatus {
  enabled: boolean;
  /** Dirección que se abre en el teléfono (https://equipo.red.ts.net). */
  url?: string;
  tailscale: TailscaleState;
  /** Página de Tailscale donde aprobar algo, si la pide. */
  approveUrl?: string;
  error?: string;
  /** No dejar que el equipo se suspenda solo mientras el enlace está activo. */
  keepAwake: boolean;
  devices: LinkDevice[];
  /** Usuario con el que se entra a la página. Falta mientras sigan los iniciales. */
  user?: string;
  /** La unión con la web, si la hay. */
  relay?: RelayStatus;
}

export interface LinkPairing {
  /** Lo que se escribe a mano: XXXX-XXXX. */
  code: string;
  /** Lo que lleva el QR. */
  url: string;
  expiresAt: number;
}

/** Sin letras ni números que se confunden al leerlos. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const cleanCode = (input: unknown): string => (typeof input === 'string' ? input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) : '');

/** Lee las líneas de una respuesta a medida que llegan. */
export function lineReader(onLine: (line: LinkLine) => void): { push(chunk: string): void; end(): void } {
  let rest = '';
  const take = (raw: string) => {
    if (!raw.trim()) return;
    try {
      onLine(JSON.parse(raw) as LinkLine);
    } catch {
      // una línea cortada: sin el resultado final, quien llama ya lo trata como error
    }
  };
  return {
    push: (chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';
      lines.forEach(take);
    },
    end: () => {
      take(rest);
      rest = '';
    },
  };
}
