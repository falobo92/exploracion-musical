/**
 * El avión que va de una canción a otra, visto desde arriba y con el morro al norte. Es un dibujo y no
 * una foto: se ve nítido a cualquier tamaño, y la deriva y las puntas toman el color de lo que suena.
 */
export function Jet({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={className}>
      <path className="jet-body" d="M12.6 20.6c0-1.3 2.8-1.3 2.8 0v4l-2.8 1.9ZM35.4 20.6c0-1.3-2.8-1.3-2.8 0v4l2.8 1.9Z" />
      <path className="jet-body" d="M24 1.5C25.5 1.5 26.5 4 26.6 7.4L26.7 17.2 45.6 30.3C46.3 30.8 46.6 31.5 46.6 32.3V33.4L26.6 27.3 26 38.2 32 42.6V44.4L24.7 42.9 24 45.6 23.3 42.9 16 44.4V42.6L22 38.2 21.4 27.3 1.4 33.4V32.3C1.4 31.5 1.7 30.8 2.4 30.3L21.3 17.2 21.4 7.4C21.5 4 22.5 1.5 24 1.5Z" />
      <path className="jet-shade" d="M24 1.5C25.5 1.5 26.5 4 26.6 7.4L26.7 17.2 45.6 30.3C46.3 30.8 46.6 31.5 46.6 32.3V33.4L26.6 27.3 26 38.2 32 42.6V44.4L24.7 42.9 24 45.6Z" />
      <path className="jet-tint" d="M1.4 33.4V32.3C1.4 31.5 1.7 30.8 2.4 30.3L7.2 27V31.6ZM46.6 33.4V32.3C46.6 31.5 46.3 30.8 45.6 30.3L40.8 27V31.6ZM24 32.5 24.9 41.9 24 45.6 23.1 41.9Z" />
    </svg>
  );
}
