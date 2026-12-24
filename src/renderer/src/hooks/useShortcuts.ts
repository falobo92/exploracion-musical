import { useEffect } from 'react';
import { goAhead, goBack, startTrail } from '@/lib/trail';
import { openSearch } from '@/lib/openSearch';
import { arrowVolume } from '@/lib/volume';
import { channelNow, toggleChannel } from '@/stores/channel';
import { usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useLibrary } from '@/stores/library';
import { isRoaming, useUi, type View } from '@/stores/ui';

const VIEWS: View[] = ['explore', 'library', 'profile', 'settings'];

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** Enfoca el buscador, que está a la vista en todas partes. */
function focusSearch(select: boolean) {
  const ui = useUi.getState();
  if (ui.panel && window.innerWidth < 1100) ui.setPanel(null);
  setTimeout(() => openSearch(select), 30);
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
        if (window.innerWidth >= 768) ui.setCommandOpen(!ui.commandOpen);
        else focusSearch(true);
        return;
      }
      if (typing(e.target)) return;
      if (e.altKey) {
        if (!mod && (e.key === 'ArrowLeft' ? goBack() : e.key === 'ArrowRight' && goAhead())) e.preventDefault();
        return;
      }
      if (e.key.startsWith('Arrow') && (e.target as HTMLElement | null)?.closest?.('[data-globe]')) return;
      // Deja que los botones y filas enfocados respondan a Espacio/Enter.
      const focusedControl = (e.target as HTMLElement | null)?.closest?.('button, a, summary');
      if (e.key === ' ' && focusedControl) return;

      const current = player.current();
      switch (e.key) {
        case ' ':
          e.preventDefault();
          // La radio o un disco del museo, si es lo que suena.
          if (channelNow()) toggleChannel();
          else player.toggle();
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
        case 'ArrowDown': {
          // Con el foco en la columna, las flechas desplazan el contenido.
          if (e.target instanceof HTMLElement && e.target.matches('[data-scroll][tabindex="0"]')) return;
          e.preventDefault();
          const { volume, muted } = useSettings.getState();
          const next = arrowVolume(e.key, volume, muted);
          if (next !== null) player.setVolume(next);
          break;
        }
        case 'Escape':
          if (ui.tabletop) ui.setTabletop(false);
          else if (ui.lab) ui.closeLab();
          else if (ui.panel) ui.setPanel(null);
          else if (ui.record) ui.openRecord(null);
          else if (isRoaming(ui)) ui.leaveRoam();
          else if (ui.view === 'explore' && ui.pane === 'places') ui.mapUp();
          else if (ui.view === 'explore' && ui.resultPlace) ui.setResultPlace(null);
          break;
        case '/':
          e.preventDefault();
          focusSearch(false);
          break;
        default: {
          if (mod) return;
          const key = e.key.toLowerCase();
          if (key === 'm') player.toggleMute();
          else if (key === 'g') {
            const follow = document.querySelector<HTMLButtonElement>('[data-follow-flight]');
            if (follow) follow.click();
            else ui.showSounding();
          }
          else if (key === 'l' && current) {
            const added = useLibrary.getState().toggleFavorite(current);
            ui.toast(added ? `“${current.title}” en favoritas` : 'Quitada de favoritas', 'success');
          } else if (key === 's') player.toggleShuffle();
          else if (key === 'r' && e.shiftKey) {
            if (current) void player.startRadio(current);
          }
          else if (key === 'r') player.cycleRepeat();
          else if (key === 'q' || key === 'v') ui.togglePanel('now');
          else if (key === 'f' && current) ui.setTabletop(!ui.tabletop);
          else if (key === 'i') (ui.panel === 'info' ? ui.setPanel(null) : ui.showInfo(null));
          else if (/^[1-4]$/.test(e.key)) ui.setView(VIEWS[Number(e.key) - 1]);
        }
      }
    };
    // Los botones laterales del ratón, como en un navegador.
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      if (!useUi.getState().dialog && (e.button === 3 ? goBack() : goAhead())) e.preventDefault();
    };
    const stopTrail = startTrail();
    window.addEventListener('keydown', onKey);
    window.addEventListener('mouseup', onMouse);
    return () => {
      stopTrail();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', onMouse);
    };
  }, []);
}
