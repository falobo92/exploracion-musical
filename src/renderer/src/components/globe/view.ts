import { axesOf, type Camera } from '@/lib/globe';
import type { Vec } from '@/lib/worldGeometry';

/**
 * La cámara tal como la leen los sombreadores: el ojo y los ejes de la pantalla. El píxel (x, y)
 * mira hacia `right·u + up·v − back`, con (u, v) medidos en focales desde el punto enfocado; así
 * cada punto cae donde dice `project` y lo dibujado en 2D encima coincide.
 */
export function viewBasis(camera: Camera): { eye: Vec; right: Vec; up: Vec; back: Vec } {
  const { eye, right, up, front, sin, cos } = axesOf(camera);
  return {
    eye,
    right,
    up: [0, 1, 2].map((i) => up[i] * cos + front[i] * sin) as Vec,
    back: [0, 1, 2].map((i) => front[i] * cos - up[i] * sin) as Vec,
  };
}
