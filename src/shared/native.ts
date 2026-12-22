import type { PlayerState } from './types';

/**
 * Contrato entre la interfaz del iPhone, la capa nativa (Swift, en `ios/`) y el agente que vive en la
 * página de YouTube Music (`src/phone/agent.ts`).
 *
 * Interfaz → nativo: `window.webkit.messageHandlers.atlas.postMessage(llamada)` devuelve una promesa.
 * Nativo → interfaz: `window.__atlasNative(evento)`.
 * Nativo → agente: `window.__atlasAgent.<método>(…)`. Agente → nativo: `messageHandlers.atlasPlayer.postMessage(mensaje)`.
 */

/** La interfaz vive en `atlas://localhost/`: con ese nombre el teléfono la trata como página segura. */
export const PHONE_ORIGIN = 'atlas://localhost';

export interface NativeFetch {
  op: 'fetch';
  id: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  /** Texto del cuerpo, si lleva. */
  body?: string;
  /**
   * `youtube`: el nativo pone las cookies de tu sesión y su firma. `link`: el token de tu computador, y solo
   * si la dirección es la suya. La interfaz nunca ve ninguno de los dos.
   */
  auth?: 'youtube' | 'link';
}

export type NativeCall =
  /** Contesta con `NativeHead` al llegar las cabeceras; el cuerpo llega en eventos `chunk` y termina con `end` o `fail`. */
  | NativeFetch
  | { op: 'abort'; id: string }
  /** Claves de IA, en el llavero del teléfono. */
  | { op: 'secret.get'; key: string }
  | { op: 'secret.set'; key: string; value: string }
  | { op: 'secret.remove'; key: string }
  /** Empareja con el computador: pide el token y lo guarda en el llavero. Contesta `LinkReply`. */
  | { op: 'link.pair'; url: string; code: string; name: string }
  /** Contesta la dirección del computador emparejado, o `null`. */
  | { op: 'link.info' }
  | { op: 'link.forget' }
  /** Abre la cámara y contesta el texto del QR, o `null` si se cierra. */
  | { op: 'scan' }
  | { op: 'youtube.session' }
  /** Abre la página de Google. Contesta si quedó iniciada la sesión. */
  | { op: 'youtube.login' }
  | { op: 'youtube.logout' }
  | { op: 'player'; method: AgentMethod; args: unknown[] }
  /** Dónde se ve el vídeo, en puntos de la pantalla. `null`: escondido. */
  | { op: 'player.rect'; rect: { x: number; y: number; width: number; height: number } | null }
  | { op: 'open'; url: string }
  /** Abre el menú de compartir con un archivo de texto. */
  | { op: 'share'; name: string; text: string }
  | { op: 'copy'; text: string }
  /** El tema de la app: también cambia el color de la hora y la batería. */
  | { op: 'theme'; theme: 'system' | 'light' | 'dark' }
  | { op: 'version' };

export interface NativeHead {
  status: number;
  headers: Record<string, string>;
}

export type LinkReply = { ok: true } | { ok: false; message: string };

export type NativeEvent =
  | { type: 'chunk'; id: string; /** Base64. */ data: string }
  | { type: 'end'; id: string }
  | { type: 'fail'; id: string; message: string }
  | { type: 'player'; message: AgentMessage }
  /** La app vuelve a primer plano. */
  | { type: 'resume' }
  /** La sesión de YouTube empezó o terminó. */
  | { type: 'session'; connected: boolean };

/** Lo que suena después, con la pantalla apagada incluida: la lista entera y por dónde va. */
export interface AgentQueue {
  /** `null`: todavía no se sabe qué vídeo es. */
  ids: Array<string | null>;
  index: number;
  repeat: 'off' | 'one' | 'all';
  /** Cambia cada vez que la interfaz elige canción: un avance de antes de esa elección ya no cuenta. */
  rev: number;
}

export const AGENT_METHODS = ['load', 'queue', 'prepare', 'play', 'pause', 'seek', 'stop', 'rate', 'sync'] as const;
export type AgentMethod = (typeof AGENT_METHODS)[number];

export interface Agent {
  load(videoId: string, options?: { autoplay?: boolean; start?: number }): void;
  queue(queue: AgentQueue): void;
  prepare(videoId: string): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  stop(): void;
  rate(videoId: string, rating: 'like' | 'dislike' | 'none'): Promise<void>;
  /** Lo que pasó mientras la interfaz dormía. */
  sync(): AgentSync;
}

export interface AgentSync {
  state: PlayerState;
  rev: number;
  index: number;
  /** Canciones que contaron como escuchadas desde la última vez. */
  heard: Array<{ videoId: string; at: number }>;
}

export type AgentMessage =
  | { type: 'state'; state: PlayerState }
  /** El agente pasó solo a otra canción de la lista. */
  | { type: 'advanced'; rev: number; index: number; videoId: string }
  /** Se acabó la lista, o la siguiente aún no tiene vídeo. */
  | { type: 'command'; command: 'ended' | 'next' | 'previous' };
