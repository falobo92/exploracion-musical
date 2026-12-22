/**
 * Volumen tras ↑ / ↓ (null = no tocar). Silenciado, ↑ devuelve el sonido al volumen que había
 * y ↓ no hace nada: bajar el volumen nunca puede hacer que suene más.
 */
export function arrowVolume(key: 'ArrowUp' | 'ArrowDown', volume: number, muted: boolean): number | null {
  if (key === 'ArrowUp') return muted && volume > 0 ? volume : Math.min(100, volume + 5);
  return muted ? null : Math.max(0, volume - 5);
}
