import { create } from 'zustand';
import type { Track } from '@shared/types';
import { regionById } from '@shared/regions';
import type { ExportSearch } from '@/lib/export';
import { countryByCode, type ContinentCode } from '@/data/countries';
import type { Detent } from '@/lib/atlasLayout';
import type { Asking } from '@/lib/askFirst';
import { reducedMotion } from '@/lib/motion';
import type { Stop } from '@/lib/roam';
import { NO_SIFT, type Sift } from '@/lib/sift';
import { forgetLab } from './labMemory';

/** «explore» es el globo con lo que flota encima: el inicio, un lugar o los resultados. */
export type View = 'explore' | 'library' | 'profile' | 'settings';
export type LibraryTab = 'favorites' | 'saved' | 'history' | 'youtube' | 'spotify';
export type SettingsSection = 'ai' | 'usage' | 'music' | 'access' | 'phone' | 'data' | 'keys' | 'about';
/** Panel lateral: «Reproduciendo» (vídeo + cola) o «Sobre la canción» (ficha con IA). */
export type SidePanel = 'now' | 'info' | null;

export interface DialogState {
  type: 'save' | 'export' | 'pass' | 'why' | 'share' | 'journey' | 'passport';
  title: string;
  tracks: Track[];
  /** Exportar una búsqueda: su consulta canónica y su nota van en el JSON. */
  search?: ExportSearch;
}

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error' | 'loading';
  action?: { label: string; run: () => void };
}

/** Dónde se estaba antes de limpiar el mapa: al salir se vuelve tal cual. */
type Before = Pick<UiState, 'pane' | 'mapContinent' | 'mapCountry' | 'mapRegion' | 'mapCity' | 'resultPlace' | 'record' | 'tuned' | 'listing' | 'panel'>;

/** Modo de exploración avanzada que vive dentro de la columna del atlas. */
export type AtlasLab =
  | { kind: 'archaeology'; label?: string; countryCode?: string }
  | { kind: 'era'; year?: number }
  | { kind: 'sideBySide' }
  | { kind: 'sixDegrees'; from?: string; to?: string }
  | { kind: 'blindMap' }
  | { kind: 'radio'; countryCode?: string; tag?: string };

/** Lo que el modo abierto le pide al globo. Vive lo que vive el modo. */
export interface LabMap {
  /** Países encendidos. */
  codes?: string[];
  /** País al que se mira. */
  look?: string;
  /** Paradas en orden: se unen con una línea. `marks`: lo que lleva escrito cada una; sin eso, su número. */
  route?: string[];
  marks?: string[];
  /** El globo solo escribe las escenas de ese año. */
  year?: number;
  /** Nada de lo que suena se cuenta: ni en el globo ni en la barra. */
  hush?: boolean;
}

/** En estos modos, tocar el globo contesta al modo en vez de abrir el lugar. */
const TAPPED = new Set<AtlasLab['kind']>(['archaeology', 'era', 'radio', 'sixDegrees', 'blindMap']);
export const labTakesTaps = (lab: AtlasLab | null) => Boolean(lab && TAPPED.has(lab.kind));
const NO_LAB_MAP: LabMap = {};
export const labMapOf = (s: Pick<UiState, 'lab' | 'labMap'>): LabMap => (s.lab ? s.labMap : NO_LAB_MAP);

interface UiState {
  /** Modo abierto en la columna del atlas: `lib/modes.ts` dice cuáles hay. */
  lab: AtlasLab | null;
  openLab(lab: AtlasLab): void;
  closeLab(): void;
  labMap: LabMap;
  setLabMap(patch: LabMap): void;
  /** Último país tocado en el globo con un modo abierto. `turn` cambia aunque sea el mismo. */
  labTap: { code: string; turn: number } | null;
  tapLab(code: string): void;
  /** Vista «Sobremesa / Vinilo a pantalla completa». */
  tabletop: boolean;
  setTabletop(open: boolean): void;
  /** El mapa está limpio y propone un lugar a la vez, que es el sintonizado. `auto`: pasa solo al siguiente. */
  roam: { auto: boolean; seen: string[]; /** Lo recorrido, para poder volver; `at` es la parada actual. */ stops: Stop[]; at: number; before: Before } | null;
  clearMap(): void;
  /** Pone la siguiente propuesta sin tocar si avanza sola o no. */
  roamTo(id: string, style: string, cross?: boolean): void;
  /** Un paso por lo ya recorrido. `false`: no hay más en ese sentido. */
  roamStep(by: 1 | -1): boolean;
  setRoamAuto(auto: boolean): void;
  leaveRoam(): void;
  /** El disco abierto sobre el globo: su carátula, su historia y lo demás que suena ahí. */
  record: Track | null;
  openRecord(track: Track | null): void;
  /** En el teléfono, un disco se sintoniza: el mundo va a su lugar y se ofrece abajo. */
  tuneRecord(track: Track): void;
  /** Escritorio: paleta de comandos ⌘K abierta. */
  commandOpen: boolean;
  setCommandOpen(open: boolean): void;
  /** Teléfono: la pantalla de buscar está abierta. */
  searching: boolean;
  setSearching(searching: boolean): void;
  /** Teléfono: el lugar que quedó al frente del globo, y el estilo que se tocó de él. */
  tuned: { id: string; style?: string } | null;
  setTuned(id: string): void;
  /** Pone un lugar al frente. `turn` cambia en cada pedido, aunque sea el mismo. */
  tune(id: string, style?: string): void;
  tuneTurn: number;
  /** Teléfono: los resultados como lista, en vez de tarjetas sobre el globo. */
  listing: boolean;
  setListing(listing: boolean): void;
  /** Teléfono: la canción de la tarjeta que está al frente; el globo viaja a su lugar. */
  card: string | null;
  cardTurn: number;
  /** La puso la música al avanzar, no la persona: el globo no se mueve si ya lo giraron. */
  cardAuto: boolean;
  setCard(id: string | null, auto?: boolean): void;
  /** Lo que se dejó a la vista de lo encontrado. */
  sift: Sift;
  setSift(patch: Partial<Sift>): void;
  /** Teléfono: la búsqueda que espera que se confirmen sus filtros. */
  asking: Asking | null;
  /** Teléfono: hasta dónde sube la hoja sobre el mundo. */
  sheet: Detent;
  setSheet(sheet: Detent): void;
  /** Lo que la hoja le tapa al mundo, en píxeles, cuando está quieta. */
  sheetRoom: number;
  setSheetRoom(room: number): void;
  /** Se está arrastrando: lo que tapaba por completo vuelve a verse. */
  sheetMoving: boolean;
  setSheetMoving(moving: boolean): void;
  view: View;
  settingsSection: SettingsSection;
  panel: SidePanel;
  /** Pestaña abierta de Biblioteca (así «Ver» tras guardar cae en Guardadas). */
  libraryTab: LibraryTab;
  setLibraryTab(tab: LibraryTab): void;
  /** Qué muestra la columna del atlas: el inicio y los lugares, o los resultados. */
  pane: 'places' | 'results';
  setPane(pane: 'places' | 'results'): void;
  /** Cambia al pedir una lista, aunque tenga el mismo título que la anterior. */
  resultRevision: number;
  beginResults(): void;
  /** Dónde estás: mundo (todo null) → continente → país → región. */
  mapContinent: ContinentCode | null;
  mapCountry: string | null;
  mapRegion: string | null;
  /** Ciudad abierta dentro del país, con su nombre del catálogo. */
  mapCity: string | null;
  openCity(code: string, name: string): void;
  /** De los resultados, solo los de este lugar: un país, una región o una ciudad («PE|Lima»). */
  resultPlace: string | null;
  setResultPlace(id: string | null): void;
  /** Canción señalada en la lista, para encender su punto en el globo. */
  hoverTrack: string | null;
  setHoverTrack(id: string | null): void;
  /** Cambia cada vez que pides ir a donde suena la música. */
  locate: number;
  showSounding(): void;
  /** Lugar señalado desde una lista, para resaltarlo en el mapa. */
  hoverPlace: string | null;
  /** Países de los que podrá ser la música, mientras se eligen: el globo los enciende. */
  picking: string[] | null;
  setPicking(codes: string[] | null): void;
  setHoverPlace(id: string | null): void;
  /** Lleva al atlas y abre un país (o una de sus regiones). */
  openPlace(code: string, region?: string | null): void;
  toasts: Toast[];
  dialog: DialogState | null;
  /** Canción de la ficha «Sobre la canción» (null = la que suena). */
  infoTrack: Track | null;
  /** Abre la ficha de una canción (o de la que suena, con null). */
  showInfo(track: Track | null): void;
  /** Capas abiertas (menús, diálogos) que deben quedar por encima del vídeo nativo. */
  overlays: number;
  pushOverlay(): void;
  popOverlay(): void;
  setView(view: View): void;
  showSettings(section: SettingsSection): void;
  setPanel(panel: SidePanel): void;
  togglePanel(panel: Exclude<SidePanel, null>): void;
  setMapContinent(continent: ContinentCode | null): void;
  /** Elegir un país también fija su continente: al cerrarlo vuelves a él, no al mundo entero. */
  setMapCountry(code: string | null): void;
  /** Sube un nivel (ciudad o región → país → continente → mundo). Devuelve false si ya se veía el mundo. */
  mapUp(): boolean;
  openDialog(type: DialogState['type'], title: string, tracks: Track[], search?: ExportSearch): void;
  closeDialog(): void;
  toast(message: string, tone?: Toast['tone'], options?: { duration?: number; action?: Toast['action'] }): number;
  updateToast(id: number, message: string, tone?: Toast['tone'], duration?: number): void;
  dismissToast(id: number): void;
}

let nextToast = 1;

/** El mapa limpio se ve solo en el inicio: con una búsqueda o un lugar abiertos espera detrás, para poder volver a él. */
export const isRoaming = (s: UiState) => Boolean(s.roam) && !s.lab && s.view === 'explore' && s.pane === 'places' && !s.mapCountry && !s.mapContinent;

export const useUi = create<UiState>((set, get) => ({
  lab: null,
  labMap: NO_LAB_MAP,
  setLabMap: (patch) => set({ labMap: { ...get().labMap, ...patch } }),
  openLab: (lab) => {
    // Pedir algo concreto («otro país», un sello) empieza de nuevo; abrir el modo a secas vuelve a donde estabas.
    if (Object.entries(lab).some(([key, value]) => key !== 'kind' && value !== undefined)) forgetLab(lab.kind);
    set({ lab, labMap: NO_LAB_MAP, labTap: null, view: 'explore', pane: 'places', record: null, commandOpen: false, searching: false,
    // En el museo manda el disco; en los demás el globo es la mitad del modo.
    sheet: lab.kind === 'archaeology' ? 'full' : 'half',
    });
  },
  closeLab: () => set({ lab: null }),
  labTap: null,
  tapLab: (code) => set((s) => ({ labTap: { code, turn: (s.labTap?.turn ?? 0) + 1 } })),
  tabletop: false,
  setTabletop: (tabletop) => get().tabletop !== tabletop && set({ tabletop }),
  roam: null,
  clearMap: () => {
    const { roam, pane, mapContinent, mapCountry, mapRegion, mapCity, resultPlace, record, tuned, listing, panel } = get();
    set({
      roam: { auto: !reducedMotion(), seen: [], stops: [], at: -1, before: roam?.before ?? { pane, mapContinent, mapCountry, mapRegion, mapCity, resultPlace, record, tuned, listing, panel } },
      lab: null, view: 'explore', pane: 'places', mapContinent: null, mapCountry: null, mapRegion: null, mapCity: null, resultPlace: null,
      record: null, tuned: null, listing: false, panel: null, searching: false, commandOpen: false, hoverPlace: null, hoverTrack: null, sheet: 'half',
    });
  },
  roamTo: (id, style, cross) => {
    const roam = get().roam;
    if (!roam) return;
    const stops = [...roam.stops.slice(0, roam.at + 1), { id, style, cross }].slice(-60);
    set({ roam: { ...roam, seen: [...roam.seen, id], stops, at: stops.length - 1 }, tuned: { id, style }, record: null, tuneTurn: get().tuneTurn + 1 });
  },
  roamStep: (by) => {
    const { roam, tuneTurn } = get();
    const stop = roam?.stops[roam.at + by];
    if (!roam || !stop) return false;
    set({ roam: { ...roam, at: roam.at + by }, tuned: { id: stop.id, style: stop.style }, record: null, tuneTurn: tuneTurn + 1 });
    return true;
  },
  setRoamAuto: (auto) => {
    const roam = get().roam;
    if (roam && roam.auto !== auto) set({ roam: { ...roam, auto } });
  },
  leaveRoam: () => {
    const roam = get().roam;
    if (roam) set({ ...roam.before, roam: null });
  },
  record: null,
  // La ficha y el disco abierto cuentan lo mismo: nunca van los dos a la vez.
  openRecord: (record) => set(record ? { record, panel: null, view: 'explore', hoverTrack: null } : { record: null }),
  tuneRecord: (record) => set({ record, tuneTurn: get().tuneTurn + 1, ...(record.countryCode ? { tuned: { id: record.countryCode } } : {}) }),
  commandOpen: false,
  setCommandOpen: (commandOpen) => get().commandOpen !== commandOpen && set({ commandOpen }),
  searching: false,
  setSearching: (searching) => get().searching !== searching && set({ searching }),
  tuned: null,
  // Girar hacia otro lugar suelta el disco que se miraba.
  setTuned: (id) => get().tuned?.id !== id && set({ tuned: { id }, record: null }),
  tuneTurn: 0,
  tune: (id, style) => set({ record: null, tuned: { id, style }, tuneTurn: get().tuneTurn + 1 }),
  listing: false,
  setListing: (listing) => set({ listing, sheet: listing ? 'full' : 'half' }),
  card: null,
  cardTurn: 0,
  cardAuto: false,
  setCard: (card, auto = false) => set({ card, cardAuto: auto, cardTurn: get().cardTurn + 1 }),
  sift: NO_SIFT,
  setSift: (patch) => set({ sift: { ...get().sift, ...patch } }),
  asking: null,
  sheet: 'half',
  setSheet: (sheet) => get().sheet !== sheet && set({ sheet }),
  sheetRoom: 0,
  setSheetRoom: (sheetRoom) => get().sheetRoom !== sheetRoom && set({ sheetRoom }),
  sheetMoving: false,
  setSheetMoving: (sheetMoving) => get().sheetMoving !== sheetMoving && set({ sheetMoving }),
  view: 'explore',
  settingsSection: 'ai',
  panel: null,
  libraryTab: 'favorites',
  setLibraryTab: (libraryTab) => set({ libraryTab }),
  pane: 'places',
  setPane: (pane) => set({ pane, record: null }),
  resultRevision: 0,
  beginResults: () => set((s) => ({ lab: null, pane: 'results', sheet: 'half', resultRevision: s.resultRevision + 1, resultPlace: null, hoverTrack: null, card: null, listing: false, searching: false, sift: NO_SIFT, asking: null, record: null })),
  mapContinent: null,
  mapCountry: null,
  mapRegion: null,
  mapCity: null,
  openCity: (code, name) => {
    get().setMapCountry(code);
    set({ view: 'explore', pane: 'places', mapCity: name, sheet: 'half' });
  },
  resultPlace: null,
  setResultPlace: (resultPlace) => set({ resultPlace, ...(get().sheet === 'peek' ? { sheet: 'half' as const } : {}) }),
  hoverTrack: null,
  setHoverTrack: (hoverTrack) => get().hoverTrack !== hoverTrack && set({ hoverTrack }),
  locate: 0,
  showSounding: () => set({ locate: get().locate + 1, ...(get().sheet === 'full' ? { sheet: 'half' as const } : {}), view: get().view === 'profile' ? 'profile' : 'explore' }),
  hoverPlace: null,
  picking: null,
  setPicking: (picking) => set({ picking }),
  setHoverPlace: (hoverPlace) => get().hoverPlace !== hoverPlace && set({ hoverPlace }),
  openPlace: (code, region = null) => {
    get().setMapCountry(code);
    // Rapa Nui y Hawái se miran con la Polinesia, no con el continente de su país.
    set({ lab: null, view: 'explore', pane: 'places', sheet: 'half', mapRegion: region, ...(regionById(region ?? undefined)?.continent ? { mapContinent: regionById(region!)!.continent! } : {}) });
  },
  toasts: [],
  dialog: null,
  infoTrack: null,
  showInfo: (track) => set({ infoTrack: track, panel: 'info', record: null }),
  overlays: 0,
  pushOverlay: () => set({ overlays: get().overlays + 1 }),
  popOverlay: () => set({ overlays: Math.max(0, get().overlays - 1) }),
  setView: (view) => set({ view, searching: false, settingsSection: 'ai', ...(get().view !== view ? { sheet: 'half' as const } : {}) }),
  showSettings: (settingsSection) => set({ view: 'settings', settingsSection }),
  setPanel: (panel) => set(panel ? { panel, record: null } : { panel }),
  togglePanel: (panel) => get().setPanel(get().panel === panel ? null : panel),
  setMapContinent: (mapContinent) => set({ sheet: 'half', record: null, mapContinent, mapCountry: null, mapRegion: null, mapCity: null }),
  setMapCountry: (code) => set({ lab: null, record: null, mapCountry: code, mapRegion: null, mapCity: null, mapContinent: countryByCode(code)?.continent ?? get().mapContinent }),
  mapUp: () => {
    const { mapCountry, mapContinent, mapRegion, mapCity } = get();
    if (!mapCountry && !mapContinent) return false;
    if (mapRegion || mapCity) get().setMapCountry(mapCountry);
    else set(mapCountry ? { mapCountry: null } : { mapContinent: null });
    return true;
  },
  openDialog: (type, title, tracks, search) => set({ dialog: { type, title, tracks, search } }),
  closeDialog: () => set({ dialog: null }),
  toast: (message, tone = 'info', options = {}) => {
    // El mismo aviso dos veces no dice nada nuevo: el anterior sale y queda este.
    const twin = tone === 'loading' ? undefined : get().toasts.find((t) => t.message === message && t.tone === tone);
    if (twin) get().dismissToast(twin.id);
    const id = nextToast++;
    // Se recortan los avisos viejos, pero nunca uno «cargando»: su resultado aún tiene que llegar.
    const toasts = [...get().toasts, { id, message, tone, action: options.action }];
    let spare = toasts.filter((t) => t.tone !== 'loading').length - 3;
    set({ toasts: toasts.filter((t) => t.tone === 'loading' || spare-- <= 0) });
    const duration = options.duration ?? (tone === 'loading' ? 0 : tone === 'error' ? 6000 : 3200);
    if (duration > 0) setTimeout(() => get().dismissToast(id), duration);
    return id;
  },
  updateToast: (id, message, tone = 'success', duration) => {
    const toasts = get().toasts;
    if (toasts.some((t) => t.id === id)) set({ toasts: toasts.map((t) => (t.id === id ? { ...t, message, tone } : t)) });
    // Si el aviso ya se cerró, el resultado final se muestra igual; el avance intermedio no.
    else if (tone !== 'loading') set({ toasts: [...toasts, { id, message, tone }] });
    const ms = duration ?? (tone === 'error' ? 6000 : tone === 'loading' ? 0 : 3200);
    if (ms > 0) setTimeout(() => get().dismissToast(id), ms);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
