import { ArrowLeftRight, Clock, Disc3, EyeOff, Maximize2, Plane, Radio, Route, type IconType } from '@/components/icons';
import { useUi, type AtlasLab } from '@/stores/ui';

export interface Mode {
  kind: AtlasLab['kind'];
  name: string;
  /** Qué se hace en él, en pocas palabras. */
  hint: string;
  icon: IconType;
  /** Otras palabras con las que se le busca. */
  words: string;
}

/** Las otras formas de recorrer el mundo. Un solo sitio para su nombre: el menú, la paleta y la pantalla dicen lo mismo. */
export const MODES: readonly Mode[] = [
  { kind: 'archaeology', name: 'Museo de vinilos', hint: 'Discos antiguos y rarezas, con su historia', icon: Disc3, words: 'arqueologia vinilo 78 rpm sello raro archivo' },
  { kind: 'era', name: 'Dial de época', hint: 'Elige un año y oye qué sonaba', icon: Clock, words: 'historia decada año tiempo 1920' },
  { kind: 'radio', name: 'Radio del mundo', hint: 'Emisoras en directo, país por país', icon: Radio, words: 'vivo emisora directo' },
  { kind: 'sixDegrees', name: 'Seis grados musicales', hint: 'Une dos países, canción a canción', icon: Route, words: 'puente ruta conectar paises' },
  { kind: 'blindMap', name: 'Ciego al mapa', hint: 'Escucha y adivina de dónde es', icon: EyeOff, words: 'juego adivinar pais' },
  { kind: 'sideBySide', name: 'Lado A, lado B', hint: 'Dos escenas frente a frente', icon: ArrowLeftRight, words: 'comparar versus parejas' },
];

/** Los modos por lo que se viene a hacer. Sobremesa y el mapa limpio no abren panel, pero son también una forma de escuchar. */
export type EntryKind = Mode['kind'] | 'roam' | 'tabletop';
export const MODE_GROUPS: ReadonlyArray<{ name: string; kinds: ReadonlyArray<EntryKind> }> = [
  { name: 'Escuchar', kinds: ['radio', 'roam', 'tabletop'] },
  { name: 'Descubrir', kinds: ['era', 'archaeology', 'sideBySide'] },
  { name: 'Jugar', kinds: ['sixDegrees', 'blindMap'] },
];

export const modeOf = (kind: AtlasLab['kind']): Mode => MODES.find((m) => m.kind === kind)!;
export const openMode = (kind: Mode['kind']): void => useUi.getState().openLab({ kind });

export type Entry = Pick<Mode, 'name' | 'hint' | 'icon' | 'words'>;

const SCREENS: Record<'roam' | 'tabletop', Entry> = {
  roam: { name: 'Mapa limpio', hint: 'El mundo va solo, un lugar a la vez', icon: Plane, words: 'limpiar el mapa paseo salvapantallas' },
  tabletop: { name: 'Sobremesa', hint: 'El disco que suena, a pantalla completa', icon: Maximize2, words: 'sobremesa vinilo pantalla completa foco' },
};

export const entryOf = (kind: EntryKind): Entry => (kind === 'roam' || kind === 'tabletop' ? SCREENS[kind] : modeOf(kind));

/** Abre un modo, tenga panel o no. La sobremesa necesita algo puesto: `start` lo pone si hay silencio. */
export function openEntry(kind: EntryKind, start?: () => void): void {
  if (kind === 'roam') return useUi.getState().clearMap();
  if (kind !== 'tabletop') return openMode(kind);
  start?.();
  useUi.getState().setTabletop(true);
}
