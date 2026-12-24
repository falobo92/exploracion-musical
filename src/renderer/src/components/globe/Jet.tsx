import { faPlaneUp } from '@fortawesome/free-solid-svg-icons/faPlaneUp';

const [WIDTH, HEIGHT, , , SHAPE] = faPlaneUp.icon;

/**
 * El avión que va de una canción a otra: el de Font Awesome visto desde arriba, con el morro al norte.
 * El filo se mide en unidades de su propio dibujo, así que va aquí y no en la hoja de estilos: separados, un cambio en
 * uno solo lo convertía en un cuadro.
 */
export function Jet({ outlined, className }: { /** Sobre el mapa lleva un filo que lo separa de la tierra y del mar. */ outlined?: boolean; className?: string }) {
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} overflow="visible" fill="currentColor" aria-hidden className={className}>
      <path d={SHAPE as string} {...(outlined && { stroke: 'var(--jet-edge)', strokeWidth: 56, strokeLinejoin: 'round' as const, paintOrder: 'stroke' })} />
    </svg>
  );
}
