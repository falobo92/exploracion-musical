import { create } from 'zustand';
import { RELAY_ASK_MAX } from '@shared/relay';
import type { DeskPlay, LinkWindowRequest } from '@shared/link';
import { bridge, errorMessage, hasAccounts } from '@/platform/bridge';
import { ownDevice, setDevice } from '@/platform/device';
import { mergeLibrary, normalizeLibrary, sameLibrary, trimForSync } from '@/lib/librarySync';
import { useAccounts } from './accounts';
import { libraryData, useLibrary, type LibraryData } from './library';
import { usePlayer } from './player';
import { useUi } from './ui';

/**
 * El teléfono y el computador, juntos: con el computador a mano se suman sus IA y sus catálogos, las dos
 * bibliotecas se mezclan y lo que suena puede pasar de uno al otro.
 */

interface DeskStore {
  paired: boolean;
  online: boolean;
  name?: string;
  /** La primera respuesta ya llegó: hasta entonces no se sabe si hay computador. */
  checked: boolean;
  syncedAt: number;
  syncError?: string;
}

export const useDesk = create<DeskStore>(() => ({ paired: false, online: false, checked: false, syncedAt: 0 }));

/** Tus cuentas de música sirven aquí: porque la app las tiene, o porque las presta el computador. */
export const useMusicAccounts = (): boolean => useDesk((s) => s.online) || hasAccounts;
export const musicAccounts = (): boolean => hasAccounts || useDesk.getState().online;

const onWeb = bridge.platform === 'web';
/** Sin contestar, se vuelve a mirar cada tanto mientras la app está a la vista. */
const LOOK_AGAIN = 30_000;
// Por la web cada viaje cuenta para el límite gratis, y ahí la biblioteca ya se guarda aparte.
const SYNC_AFTER = onWeb ? 5 * 60_000 : 6000;

let stop: (() => void) | null = null;

/** Arranca en el teléfono (la app, o la página que sirve el computador). */
export function startDesk(): () => void {
  const desk = bridge.desk;
  if (!desk || stop) return stop ?? (() => undefined);
  let applying = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let syncing: Promise<void> | null = null;

  let pausedBySize = false;
  const sync = (): Promise<void> =>
    (syncing ??= (async () => {
      try {
        const sent = trimForSync(libraryData(), onWeb ? RELAY_ASK_MAX - 1000 : undefined);
        pausedBySize = false;
        const theirs = normalizeLibrary(await desk.syncLibrary<LibraryData>(sent));
        // Mientras viajaba pudiste marcar algo: se mezcla con lo de ahora, no con lo enviado.
        const mine = libraryData();
        const merged = mergeLibrary(mine, theirs);
        if (!sameLibrary(merged, mine)) {
          applying = true;
          useLibrary.getState().replaceData(merged);
          applying = false;
        }
        useDesk.setState({ syncedAt: Date.now(), syncError: undefined });
      } catch (error) {
        applying = false;
        const message = errorMessage(error);
        // Si supera el tope del relay web, no reintentar cada 5 min hasta que el usuario borre algo.
        if (onWeb && /superan los .* que admite la sincronización/.test(message)) pausedBySize = true;
        useDesk.setState({ syncError: message });
      }
      // Fuera del cuerpo: si fallara antes de esperar nada, se soltaría antes de haberse guardado.
    })().finally(() => (syncing = null)));

  let online: boolean | null = null;
  const apply = () => {
    const state = desk.state();
    useDesk.setState({ ...state, name: state.name, checked: true });
    if (state.online === online) return;
    online = state.online;
    if (bridge.platform !== 'linked') setDevice(online ? 'linked' : ownDevice);
    void useAccounts.getState().refreshAi();
    void useAccounts.getState().refresh();
    if (online) void sync();
  };
  const look = () => void desk.check().catch(() => undefined).then(apply);

  /** Al ocultar la página el teléfono puede dormirse antes de que venza la espera: lo pendiente sale ya. */
  const flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    // Si hay un viaje en curso, salió sin este cambio: se manda otro al terminar.
    void (syncing ? syncing.then(sync) : sync());
  };

  const offState = desk.onChange(apply);
  const offLibrary = useLibrary.subscribe((state, before) => {
    if (applying || !online) return;
    if (state.favorites === before.favorites && state.history === before.history && state.saved === before.saved &&
        state.removed === before.removed && state.stamps === before.stamps && state.artistCountry === before.artistCountry &&
        state.historyClearedAt === before.historyClearedAt) return;
    pausedBySize = false;
    clearTimeout(timer);
    timer = setTimeout(flush, SYNC_AFTER);
  });
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return flush();
    look();
    // Desbloquear el teléfono cada minuto no manda la biblioteca cada vez.
    if (online && !pausedBySize && (!onWeb || Date.now() - useDesk.getState().syncedAt > SYNC_AFTER)) void sync();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('pagehide', flush);
  const again = setInterval(() => {
    if (!online && desk.state().paired && document.visibilityState === 'visible') look();
  }, LOOK_AGAIN);
  look();

  stop = () => {
    offState();
    offLibrary();
    clearTimeout(timer);
    clearInterval(again);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('pagehide', flush);
    stop = null;
  };
  return stop;
}

/** «Seguir en el computador»: pasa la cola con su segundo, y aquí se calla. */
export async function playOnDesk(): Promise<void> {
  const { queue, index, label, state } = usePlayer.getState();
  const ui = useUi.getState();
  if (!bridge.desk || !queue[index]) return;
  // Lo escuchado hace mucho no hace falta allá.
  const from = Math.max(0, index - 5);
  try {
    await bridge.desk.play({ tracks: queue.slice(from, from + 200), index: index - from, position: Math.floor(state.position), title: label || undefined });
    if (usePlayer.getState().wants) usePlayer.getState().toggle();
    ui.toast('Sigue en tu computador.', 'success');
  } catch (error) {
    ui.toast(errorMessage(error), 'error');
  }
}

/** En el computador: contesta lo que pide el teléfono. */
export function answerPhone(): () => void {
  const link = bridge.link;
  if (!link) return () => undefined;
  const answer = ({ channel, args }: LinkWindowRequest): unknown => {
    if (channel === 'library.sync') {
      const theirs = normalizeLibrary(args[0] as Partial<LibraryData>);
      const mine = libraryData();
      const merged = mergeLibrary(mine, theirs);
      if (!sameLibrary(merged, mine)) useLibrary.getState().replaceData(merged);
      return trimForSync(merged);
    }
    const play = args[0] as DeskPlay;
    const tracks = (Array.isArray(play?.tracks) ? play.tracks : []).filter((t) => typeof t?.id === 'string' && typeof t.title === 'string' && typeof t.artist === 'string').slice(0, 500);
    if (!tracks.length) throw new Error('La lista llegó vacía.');
    const start = Math.min(tracks.length - 1, Math.max(0, Math.trunc(Number(play.index) || 0)));
    usePlayer.getState().playList(tracks, start, typeof play.title === 'string' ? play.title.slice(0, 200) : 'Desde tu teléfono', Math.max(0, Number(play.position) || 0));
    useUi.getState().toast('Sigue aquí lo que sonaba en tu teléfono.', 'info');
    return null;
  };
  return link.onRequest((request) => {
    try {
      void link.reply(request.id, true, answer(request));
    } catch (error) {
      void link.reply(request.id, false, errorMessage(error));
    }
  });
}
