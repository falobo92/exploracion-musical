import { create } from 'zustand';
import type { Track } from '@shared/types';

export type View = 'explore' | 'map' | 'profile' | 'library' | 'settings';
export type SettingsSection = 'ai' | 'usage' | 'music' | 'access' | 'data' | 'keys' | 'about';
/** Panel lateral: «Reproduciendo» (vídeo + cola) o «Sobre la canción» (ficha con IA). */
export type SidePanel = 'now' | 'info' | null;

export interface DialogState {
  type: 'save' | 'export';
  title: string;
  tracks: Track[];
}

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error' | 'loading';
  action?: { label: string; run: () => void };
}

interface UiState {
  view: View;
  settingsSection: SettingsSection;
  panel: SidePanel;
  /** País seleccionado en el mapa. */
  mapCountry: string | null;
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
  setMapCountry(code: string | null): void;
  openDialog(type: DialogState['type'], title: string, tracks: Track[]): void;
  closeDialog(): void;
  toast(message: string, tone?: Toast['tone'], options?: { duration?: number; action?: Toast['action'] }): number;
  updateToast(id: number, message: string, tone?: Toast['tone'], duration?: number): void;
  dismissToast(id: number): void;
}

let nextToast = 1;

export const useUi = create<UiState>((set, get) => ({
  view: 'explore',
  settingsSection: 'ai',
  panel: null,
  mapCountry: null,
  toasts: [],
  dialog: null,
  infoTrack: null,
  showInfo: (track) => set({ infoTrack: track, panel: 'info' }),
  overlays: 0,
  pushOverlay: () => set({ overlays: get().overlays + 1 }),
  popOverlay: () => set({ overlays: Math.max(0, get().overlays - 1) }),
  setView: (view) => set({ view, settingsSection: 'ai' }),
  showSettings: (settingsSection) => set({ view: 'settings', settingsSection }),
  setPanel: (panel) => set({ panel }),
  togglePanel: (panel) => set({ panel: get().panel === panel ? null : panel }),
  setMapCountry: (mapCountry) => set({ mapCountry }),
  openDialog: (type, title, tracks) => set({ dialog: { type, title, tracks } }),
  closeDialog: () => set({ dialog: null }),
  toast: (message, tone = 'info', options = {}) => {
    const id = nextToast++;
    set({ toasts: [...get().toasts.filter((t) => !(tone === 'loading' && t.tone === 'loading')), { id, message, tone, action: options.action }].slice(-3) });
    const duration = options.duration ?? (tone === 'loading' ? 0 : tone === 'error' ? 6000 : 3200);
    if (duration > 0) setTimeout(() => get().dismissToast(id), duration);
    return id;
  },
  updateToast: (id, message, tone = 'success', duration) => {
    set({ toasts: get().toasts.map((t) => (t.id === id ? { ...t, message, tone } : t)) });
    const ms = duration ?? (tone === 'error' ? 6000 : tone === 'loading' ? 0 : 3200);
    if (ms > 0) setTimeout(() => get().dismissToast(id), ms);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
