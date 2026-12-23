import type { CSSProperties } from 'react';

/**
 * Cuán ancho se escribe un nombre: los cortos, extendidos; los largos, angostos. Así «Locura» y «Chant du soir de la
 * vallée haute» llenan la misma línea con el mismo cuerpo de letra. Va en `--w`, que lee `.headline`.
 */
export const widthOfName = (name: string): number => Math.round(Math.max(74, Math.min(116, 130 - name.trim().length * 2.2)));
export const nameWidth = (name: string): CSSProperties => ({ ['--w' as string]: `${widthOfName(name)}%` });
