import { useEffect } from 'react';
import { X } from '@/components/icons';
import { searchInput } from '@/lib/openSearch';
import { useUi } from '@/stores/ui';
import { SearchBox } from '../Search';

const LINKS = [['library', 'Biblioteca'], ['profile', 'Mi mapa'], ['settings', 'Ajustes']] as const;

/** Buscar, a pantalla completa: las ideas arriba y el campo abajo, donde alcanza el pulgar. */
export function SearchScreen() {
  const close = () => {
    searchInput()?.blur();
    useUi.getState().setSearching(false);
  };
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) close();
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      if (previous?.id !== 'search-input') previous?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <section role="dialog" aria-modal aria-label="Buscar" className="search-screen">
      <header className="flex shrink-0 items-center justify-between px-3 pt-1">
        <button type="button" className="round-button" aria-label="Cerrar búsqueda" onClick={close}><X size={20} aria-hidden /></button>
        <nav aria-label="Secciones" className="flex gap-1 text-body text-ink-2">
          {LINKS.map(([id, label]) => <button key={id} type="button" className="min-h-11 px-2" onClick={() => useUi.getState().setView(id)}>{label}</button>)}
        </nav>
      </header>
      <SearchBox />
    </section>
  );
}
