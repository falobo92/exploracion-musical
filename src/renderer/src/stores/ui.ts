import { create } from 'zustand';
import type { Track } from '@shared/types';

export type View = 'explore' | 'map' | 'library' | 'history' | 'accounts';
export type SidePanel = 'queue' | 'now' | null;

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
  panel: SidePanel;
  /** País seleccionado en el mapa (inspector). */
  mapCountry: string | null;
  /** Pista resaltada en mapa/lista. */
  focusTrackId: string | null;
  toasts: Toast[];
  dialog: DialogState | null;
  /** Capas abiertas (menús, diálogos) que deben quedar por encima del vídeo nativo. */
  overlays: number;
  pushOverlay(): void;
  popOverlay(): void;
  setView(view: View): void;
  setPanel(panel: SidePanel): void;
  togglePanel(panel: Exclude<SidePanel, null>): void;
  setMapCountry(code: string | null): void;
  setFocusTrack(id: string | null): void;
  openDialog(type: DialogState['type'], title: string, tracks: Track[]): void;
  closeDialog(): void;
  toast(message: string, tone?: Toast['tone'], options?: { duration?: number; action?: Toast['action'] }): number;
  updateToast(id: number, message: string, tone?: Toast['tone'], duration?: number): void;
  dismissToast(id: number): void;
}

let nextToast = 1;

export const useUi = create<UiState>((set, get) => ({
  view: 'explore',
  panel: null,
  mapCountry: null,
  focusTrackId: null,
  toasts: [],
  dialog: null,
  overlays: 0,
  pushOverlay: () => set({ overlays: get().overlays + 1 }),
  popOverlay: () => set({ overlays: Math.max(0, get().overlays - 1) }),
  setView: (view) => set({ view }),
  setPanel: (panel) => set({ panel }),
  togglePanel: (panel) => set({ panel: get().panel === panel ? null : panel }),
  setMapCountry: (mapCountry) => set({ mapCountry }),
  setFocusTrack: (focusTrackId) => set({ focusTrackId }),
  openDialog: (type, title, tracks) => set({ dialog: { type, title, tracks } }),
  closeDialog: () => set({ dialog: null }),
  toast: (message, tone = 'info', options = {}) => {
    const id = nextToast++;
    set({ toasts: [...get().toasts.filter((t) => !(tone === 'loading' && t.tone === 'loading')), { id, message, tone, action: options.action }].slice(-4) });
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
