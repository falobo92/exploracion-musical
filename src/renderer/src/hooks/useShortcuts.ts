import { useEffect } from 'react';
import { usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useLibrary } from '@/stores/library';
import { useUi, type View } from '@/stores/ui';

const VIEWS: View[] = ['explore', 'map', 'profile', 'library', 'settings'];

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** Lleva al buscador de Explorar y lo enfoca. */
function focusSearch(select: boolean) {
  const ui = useUi.getState();
  if (ui.panel && window.innerWidth < 1280) ui.setPanel(null);
  if (ui.view !== 'explore') ui.setView('explore');
  setTimeout(() => {
    const input = document.getElementById('search-input') as HTMLInputElement | null;
    input?.focus();
    if (select) input?.select();
  }, 30);
}

/** Atajos globales de teclado (desactivados mientras escribes o con un diálogo abierto). */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const ui = useUi.getState();
      const player = usePlayer.getState();
      if (e.defaultPrevented || ui.dialog || (e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return;

      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focusSearch(true);
        return;
      }
      if (typing(e.target) || e.altKey) return;
      if (e.key.startsWith('Arrow') && (e.target as HTMLElement | null)?.closest?.('.leaflet-container')) return;
      // Deja que los botones y filas enfocados respondan a Espacio/Enter.
      const focusedControl = (e.target as HTMLElement | null)?.closest?.('button, [role="row"], a');
      if (e.key === ' ' && focusedControl) return;

      const current = player.current();
      switch (e.key) {
        case ' ':
          e.preventDefault();
          player.toggle();
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (mod) void player.next();
          else player.seek(Math.min(player.state.duration || 0, player.state.position + (e.shiftKey ? 30 : 10)));
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (mod) player.previous();
          else player.seek(Math.max(0, player.state.position - (e.shiftKey ? 30 : 10)));
          break;
        case 'ArrowUp':
          e.preventDefault();
          player.setVolume(Math.min(100, (useSettings.getState().muted ? 0 : useSettings.getState().volume) + 5));
          break;
        case 'ArrowDown':
          e.preventDefault();
          player.setVolume(Math.max(0, useSettings.getState().volume - 5));
          break;
        case 'Escape':
          if (ui.panel) ui.setPanel(null);
          else if (ui.mapCountry) ui.setMapCountry(null);
          break;
        case '/':
          e.preventDefault();
          focusSearch(false);
          break;
        default: {
          if (mod) return;
          const key = e.key.toLowerCase();
          if (key === 'm') player.toggleMute();
          else if (key === 'l' && current) {
            const added = useLibrary.getState().toggleFavorite(current);
            ui.toast(added ? `“${current.title}” en favoritas` : 'Quitada de favoritas', 'success');
          } else if (key === 's') player.toggleShuffle();
          else if (key === 'r' && e.shiftKey && current) void player.startRadio(current);
          else if (key === 'r') player.cycleRepeat();
          else if (key === 'q' || key === 'v') ui.togglePanel('now');
          else if (key === 'i') (ui.panel === 'info' ? ui.setPanel(null) : ui.showInfo(null));
          else if (/^[1-5]$/.test(e.key)) ui.setView(VIEWS[Number(e.key) - 1]);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
