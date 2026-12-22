import type { SidePanel } from '@/stores/ui';

interface InfoPanel {
  panel: SidePanel;
  infoTrack: unknown;
}

/**
 * ¿La persona pidió la ficha? Abrir «Sobre la canción» o elegir otra pista sí; que cambie sola la
 * que suena no (eso no toca el panel), así que no gasta ninguna consulta.
 */
export function isInfoRequest(next: InfoPanel, prev: InfoPanel): boolean {
  return next.panel === 'info' && (prev.panel !== 'info' || next.infoTrack !== prev.infoTrack);
}
