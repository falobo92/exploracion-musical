import { useUi, type AtlasLab } from '@/stores/ui';

/**
 * Cómo se reparte la pantalla del escritorio según lo que se viene a hacer.
 * - `panel`: una columna y el mundo al lado. Para buscar, leer listas y mover el dial.
 * - `board`: el mundo es el tablero y el juego va en una franja abajo.
 * - `room`: el objeto manda y el mundo se retira a una esquina.
 * La cuarta, «Escena», no reparte nada: Sobremesa y el mapa limpio ocupan la pantalla y apagan sus mandos.
 */
export type Layout = 'panel' | 'board' | 'room';

const BY_MODE: Record<AtlasLab['kind'], Layout> = {
  archaeology: 'room', radio: 'board', sixDegrees: 'board', blindMap: 'board', era: 'panel', sideBySide: 'panel',
};

export const useLayout = (): Layout => useUi((s) => (s.view === 'explore' && s.lab ? BY_MODE[s.lab.kind] : 'panel'));

/** Lo que la franja le quita al mundo. Mide algo más: el globo asoma por detrás de ella. */
export const BOARD_FOOT: Partial<Record<AtlasLab['kind'], number>> = { blindMap: 120, sixDegrees: 136, radio: 140 };
/** El título del tablero, arriba a la izquierda: los nombres del globo no se escriben encima. */
export const BOARD_HEAD: [number, number, number, number] = [0, 0, 370, 230];
/** El mundo retirado: un globo de este tamaño, arriba a la derecha. */
export const ROOM_GLOBE = 176;
export const ROOM_MARGIN = 40;
