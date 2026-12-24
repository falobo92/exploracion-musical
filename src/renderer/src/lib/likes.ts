import type { Track } from '@shared/types';
import { bridge, errorMessage } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useExternal } from '@/stores/external';
import { useLibrary } from '@/stores/library';
import { useUi } from '@/stores/ui';

type Likeable = Pick<Track, 'id' | 'videoId'>;

/** ¿Tiene «Me gusta» en tu YouTube Music? Lo que se leyó de tu cuenta más lo que marcaste aquí. */
export const isLiked = (liked: Likeable[], track: Likeable): boolean =>
  liked.some((t) => t.id === track.id || (Boolean(track.videoId) && t.videoId === track.videoId));

/** Canciones con una petición en camino: otro doble clic no manda la contraria a la vez. */
const sending = new Set<string>();

/**
 * Pone o quita el «Me gusta» en YouTube Music. El corazón cambia al momento y vuelve atrás si YouTube no lo acepta.
 * Al ponerlo, la canción queda también en tus favoritas. Dice si YouTube lo aceptó.
 */
export async function toggleLike(track: Track): Promise<boolean> {
  const { toast } = useUi.getState();
  if (!useAccounts.getState().accounts.youtube.connected) {
    toast('Conecta YouTube Music para dar «Me gusta» desde aquí', 'info', { action: { label: 'Ajustes', run: () => useUi.getState().showSettings('music') } });
    return false;
  }
  const id = track.videoId;
  if (!id) {
    toast('Esta canción aún no tiene enlace en YouTube Music: escúchala una vez y prueba de nuevo');
    return false;
  }
  if (sending.has(id)) return false;
  sending.add(id);
  const { setLiked } = useExternal.getState();
  const on = !isLiked(useExternal.getState().liked, track);
  setLiked(track, on);
  try {
    await bridge.ytm.rate(id, on ? 'like' : 'none');
    if (on && !useLibrary.getState().isFavorite(track.id)) useLibrary.getState().toggleFavorite(track);
    toast(on ? 'Te gusta en YouTube Music' : 'Quitado de tus «Me gusta» de YouTube Music', 'success');
    return true;
  } catch (error) {
    setLiked(track, !on);
    toast(errorMessage(error), 'error');
    return false;
  } finally {
    sending.delete(id);
  }
}
