import { flushSync } from 'react-dom';
import { useUi } from '@/stores/ui';

export const searchInput = () => document.getElementById('search-input') as HTMLInputElement | null;

/** Abre la búsqueda y deja escribiendo. En el teléfono la pantalla se dibuja antes de enfocar: iOS solo saca el teclado dentro del toque. */
export function openSearch(select = false): void {
  if (document.querySelector('[data-mobile]')) flushSync(() => useUi.setState({ searching: true, panel: null }));
  const input = searchInput();
  input?.focus({ preventScroll: true });
  if (select) input?.select();
}
