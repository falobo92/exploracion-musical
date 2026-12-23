import { describe, expect, it } from 'vitest';
import { layTray } from '@/lib/tray';

const room = { left: 520, top: 70, right: 1420, bottom: 800 };
const pin = (x: number, y: number) => ({ left: x, top: y, right: x + 64, bottom: y + 64 });

describe('la bandeja de una pila de discos', () => {
  it('muestra todas las carátulas sin salirse del mapa ni taparse a sí misma', () => {
    for (const count of [2, 5, 9, 19, 33, 50]) for (const [x, y] of [[540, 80], [930, 400], [1340, 720], [1340, 90]]) {
      const from = pin(x, y);
      const t = layTray(count, from, room);
      const [left, top] = [from.left + t.left, from.top + t.top];
      expect(t.columns * Math.ceil(count / t.columns)).toBeGreaterThanOrEqual(count);
      expect(left).toBeGreaterThanOrEqual(room.left);
      expect(left + t.width).toBeLessThanOrEqual(room.right);
      expect(top).toBeGreaterThanOrEqual(room.top);
      expect(top + t.height).toBeLessThanOrEqual(room.bottom);
      expect(t.side === 'right' ? left > from.right : left + t.width < from.left).toBe(true);
    }
  });

  it('no deja una carátula sola en la última fila', () => {
    for (const count of [7, 9, 10, 13, 17, 19, 25]) {
      const { columns } = layTray(count, pin(930, 400), room);
      expect(count % columns).not.toBe(1);
    }
  });

  it('se abre hacia donde no tapa otra pila', () => {
    const from = pin(930, 400);
    expect(layTray(9, from, room, [pin(1010, 410)]).side).toBe('left');
    expect(layTray(9, from, room, [pin(850, 410)]).side).toBe('right');
  });
});
