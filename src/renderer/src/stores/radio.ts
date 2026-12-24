import { create } from 'zustand';
import type { RadioStation } from '@shared/radioBrowser';
import type { SavedStation } from '@shared/types';
import { createLiveRadio, type LiveAudioElement, type LiveRadioController, type RadioPlaybackState, type RadioPlayStatus } from '@/lib/liveRadio';
import { audioTurns } from '@/lib/audioFocus';
import { stationsByRecency } from '@/lib/librarySync';
import { bridge } from '@/platform/bridge';
import { useLibrary } from './library';
import { useSettings } from './settings';

interface RadioState {
  /** País sintonizado. */
  place: string | null;
  stations: RadioStation[];
  /** Si se partió de una guardada, por dónde pasan Anterior y Siguiente en vez de las del país. */
  line: RadioStation[] | null;
  loadingStations: boolean;
  active: RadioStation | null;
  status: RadioPlayStatus;
  error: string | null;
  /** No se pudo preguntar qué emisoras hay: no es lo mismo que no haber ninguna. */
  failed: boolean;
  load(countryCode?: string, tag?: string): Promise<void>;
  /** Busca las emisoras de un país y pone la primera que responda. */
  tune(countryCode: string): Promise<void>;
  play(station: RadioStation): void;
  /** Pone una de tus emisoras y lleva la sintonía a su país. */
  playSaved(station: SavedStation): void;
  /** La siguiente o la anterior (del país, o de las guardadas), dando la vuelta. */
  step(by: 1 | -1): void;
  toggle(): void;
  /** Se dejó de buscar: lo que llegue ya no suena. Lo que está sonando sigue. */
  cancel(): void;
  stop(): void;
}

const loud = () => {
  const { volume, muted } = useSettings.getState();
  return muted ? 0 : volume / 100;
};

const walk = ({ line, stations }: Pick<RadioState, 'line' | 'stations'>): RadioStation[] => line ?? stations;
const asRadio = ({ savedAt: _savedAt, ...station }: SavedStation): RadioStation => ({ ...station, votes: 0 });

/** Emisoras seguidas que se saltan solas si no contestan. */
const SKIPS = 3;
let skipped = 0;
/** Quien pidió el país no eligió emisora: si la primera está caída, se prueba otra sin molestar. */
let hunting = false;

function heard(next: RadioPlaybackState) {
  if (next.status === 'playing') {
    skipped = 0;
    hunting = false;
  }
  useRadio.setState({ active: next.active, status: next.status, error: next.error });
  if (next.status === 'error' && hunting && skipped < SKIPS && walk(useRadio.getState()).length > skipped + 1) {
    skipped++;
    move(1);
  }
}

const defaultController = createLiveRadio({ onChange: heard, volume: loud });
let controller: LiveRadioController = defaultController;
let lastLoadId = 0;

/** Permite sustituir el elemento `<audio>` en pruebas sin tocar el DOM real. */
export function setRadioControllerForTest(createAudio?: () => LiveAudioElement): void {
  controller.stop();
  controller = createAudio ? createLiveRadio({ createAudio, onChange: heard, volume: loud }) : defaultController;
}

function move(by: 1 | -1) {
  const stations = walk(useRadio.getState());
  const { active } = useRadio.getState();
  if (!stations.length) return;
  const at = stations.findIndex((s) => s.id === active?.id);
  controller.play(stations[(at + by + stations.length) % stations.length]);
}

export const useRadio = create<RadioState>((set, get) => ({
  place: null,
  stations: [],
  line: null,
  loadingStations: false,
  active: null,
  status: 'idle',
  error: null,
  failed: false,
  async load(countryCode, tag) {
    const requestId = ++lastLoadId;
    const radioApi = bridge.radio;
    if (!radioApi?.stations) {
      set({ stations: [], loadingStations: false, failed: true, error: 'Las radios en vivo no están disponibles en esta versión.' });
      return;
    }
    set({ loadingStations: true, error: null, failed: false });
    try {
      const stations = await radioApi.stations({ countryCode, tag });
      if (requestId !== lastLoadId) return;
      set({ stations, loadingStations: false });
    } catch {
      if (requestId !== lastLoadId) return;
      set({ stations: [], loadingStations: false, failed: true, error: 'No se pudieron consultar las radios. Comprueba tu conexión e inténtalo de nuevo.' });
    }
  },
  async tune(countryCode) {
    set({ place: countryCode, stations: [], line: null });
    const asked = lastLoadId + 1;
    const turn = audioTurns();
    await get().load(countryCode);
    const [first] = get().stations;
    // La respuesta puede tardar veinte segundos: si entretanto se puso otra cosa, no se la corta.
    if (asked !== lastLoadId || turn !== audioTurns() || !first) return;
    hunting = true;
    skipped = 0;
    controller.play(first);
  },
  play(station) {
    hunting = false;
    set({ line: null });
    controller.play(station);
  },
  playSaved(station) {
    hunting = false;
    const code = /^[A-Z]{2}$/.test(station.countryCode) ? station.countryCode : null;
    const away = code !== null && code !== get().place;
    // Lo que se estuviera buscando del país anterior ya no vale.
    if (away) {
      lastLoadId++;
      set({ place: code, stations: [], loadingStations: false, failed: false });
    }
    set({ line: stationsByRecency(useLibrary.getState().stations).map(asRadio) });
    controller.play(asRadio(station));
    if (code && (away || (!get().stations.length && !get().loadingStations))) void get().load(code);
  },
  step(by) {
    hunting = true;
    skipped = 0;
    move(by);
  },
  toggle() {
    const { active, status, stations } = get();
    if (status === 'playing' || status === 'loading') controller.pause();
    else if (active ?? stations[0]) controller.play(active ?? stations[0]);
  },
  cancel() {
    if (!get().loadingStations) return;
    lastLoadId++;
    set({ loadingStations: false });
  },
  stop() {
    hunting = false;
    get().cancel();
    set({ line: null });
    controller.stop();
  },
}));

useSettings.subscribe((state, before) => {
  if (state.volume !== before.volume || state.muted !== before.muted) controller.setVolume(loud());
});

// Al recargarse este módulo mientras se programa, la emisora anterior seguiría sonando debajo.
import.meta.hot?.dispose(() => controller.stop());
