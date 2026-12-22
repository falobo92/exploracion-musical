import type { PlayerStatus } from './types';

/** Lo que se sabe de la página de YouTube Music, igual para el escritorio y el iPhone. */

/** Kilobits por segundo de cada formato de sonido de YouTube. Los de 256 son de Premium. */
export const SOUND_KBPS: Record<number, number> = { 141: 256, 774: 256, 251: 160, 140: 128, 250: 70, 249: 50, 139: 48 };

/**
 * CSS que deja solo el vídeo, llenando la vista. YouTube Music mete el reproductor en contenedores
 * ocultos, transformados o de alto cero (la página del reproductor está cerrada, o la canción no tiene
 * vídeo): se neutralizan todos sus antecesores, que si no lo recortan o lo dejan invisible.
 */
export const VIDEO_ONLY_CSS = `
  html, body { background: #000 !important; overflow: hidden !important; }
  body * { visibility: hidden !important; }
  body :has(#movie_player) {
    display: block !important; transform: none !important; translate: none !important; contain: none !important;
    container-type: normal !important; filter: none !important; perspective: none !important; will-change: auto !important;
    opacity: 1 !important; z-index: 2147483646 !important;
  }
  #movie_player { display: block !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 2147483646 !important; background: #000 !important; }
  #movie_player .html5-video-container, #movie_player video { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; }
  #movie_player video { object-fit: contain !important; }
  /* Se ven el vídeo, los subtítulos y los controles del anuncio; el resto del reproductor, no. */
  #movie_player, #movie_player .html5-video-container, #movie_player video, #movie_player .ytp-caption-window-container,
  #movie_player .ytp-caption-window-container *, #movie_player .video-ads, #movie_player .video-ads * { visibility: visible !important; }
`;

export interface RawState {
  ready: boolean;
  videoId?: string | null;
  state?: number;
  time?: number;
  loaded?: number;
  duration?: number;
  volume?: number;
  muted?: boolean;
  ad?: boolean;
  adTime?: number;
  picture?: boolean | null;
  error?: string | null;
  playability?: string | null;
  playabilityId?: string | null;
  reason?: string;
  proceeded?: boolean;
  itag?: number;
}

/** Estados de YouTube que no se arreglan esperando: se avisa enseguida para probar otra versión. */
export const FATAL_PLAYABILITY: Record<string, string> = {
  UNPLAYABLE: 'no está disponible en tu país o la retiraron',
  ERROR: 'YouTube dice que el vídeo no está disponible',
  LOGIN_REQUIRED: 'YouTube pide iniciar sesión para escucharla (restricción de edad o privada)',
  AGE_CHECK_REQUIRED: 'YouTube pide verificar tu edad para escucharla',
  AGE_VERIFICATION_REQUIRED: 'YouTube pide verificar tu edad para escucharla',
};

export function playabilityError(raw: RawState): string {
  const reason = (raw.reason ?? '').trim();
  return reason || FATAL_PLAYABILITY[raw.playability ?? ''] || 'no se pudo reproducir';
}

export function statusFromYt(state: number | undefined): PlayerStatus {
  switch (state) {
    case 1:
      return 'playing';
    case 2:
      return 'paused';
    case 3:
      return 'buffering';
    case 0:
      return 'ended';
    case 5:
      return 'paused';
    default:
      return 'loading';
  }
}
