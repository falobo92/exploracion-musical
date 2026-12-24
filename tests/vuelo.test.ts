import { describe, expect, it } from 'vitest';
import { createFx } from '@/components/globe/fx';
import { flight, greatCircle, musicRoute, trackFlight, type Camera } from '@/lib/globe';
import { angle, toLatLng, toVec } from '@/lib/worldGeometry';
import { useUi } from '@/stores/ui';

const camera = (lat: number, lng: number): Camera => ({ lat, lng, radius: 940, x: 540, y: 390, focal: 1200, tilt: 0.1 });

describe('el vuelo entre dos canciones', () => {
  it('elige el trayecto corto al cruzar el Pacífico y no despega dos veces en el mismo sitio', () => {
    const from = toVec(0, 179);
    const arc = greatCircle(from, toVec(0, -179));
    expect(arc.distance).toBeCloseTo(2 * Math.PI / 180);
    expect(Math.abs(toLatLng(arc.point(0.5)).lng)).toBeCloseTo(180);
    expect(musicRoute(from, from, 0)).toBeNull();
  });

  it('admite antípodas sin perder la posición ni invertir la orientación', () => {
    const start = camera(0, 0);
    const end = camera(0, 180);
    const route = musicRoute(toVec(start.lat, start.lng), toVec(end.lat, end.lng), 50)!;
    const path = flight(start, end);
    for (const t of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      expect(Math.hypot(...route.point(t))).toBeCloseTo(1, 8);
      expect(path(t).lat).toBeCloseTo(0, 6);
      expect(Math.abs(path(t).lng)).toBeCloseTo(180 * t, 5);
    }
  });

  it('al activar el seguimiento en pleno vuelo alcanza al avión y aterriza en destino', () => {
    const from = camera(-33.45, -70.67);
    const to = camera(14.72, -17.47);
    const route = musicRoute(toVec(from.lat, from.lng), toVec(to.lat, to.lng), 100)!;
    const pickUp = 850;
    const path = trackFlight(route, from, to, pickUp);
    expect(path(pickUp).lat).toBeCloseTo(from.lat);
    expect(path(pickUp).lng).toBeCloseTo(from.lng);
    expect(route.progress(0)).toBe(0);
    for (const now of [1600, 2100, 2500]) {
      const cam = path(now);
      expect(angle(toVec(cam.lat, cam.lng), route.point(route.progress(now)))).toBeLessThan(1e-6);
      expect(cam.tilt).toBeLessThanOrEqual(0.1);
    }
    expect(path(route.end)).toEqual(to);
    expect(route.progress(route.end + 500)).toBe(1);
  });

  it('una pausa detiene el avión, las ondas y el bucle de animación', () => {
    const fx = createFx();
    const a = toVec(4, 7);
    fx.travel(musicRoute(a, toVec(58, 14), 0));
    fx.wave(a, 600, 0);
    expect(fx.alive).toBe(true);
    fx.still();
    expect(fx.route).toBeNull();
    expect(fx.alive).toBe(false);
  });

  it('orienta la imagen sobre la ruta y la oculta al aterrizar o al pasar detrás del globo', () => {
    const fx = createFx();
    const noop = () => {};
    const ctx: Partial<CanvasRenderingContext2D> = {
      clearRect: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop,
      fill: noop, createLinearGradient: () => ({ addColorStop: noop }) as unknown as CanvasGradient,
    };
    const frame = (now: number, lng = 0) => fx.draw(ctx as CanvasRenderingContext2D, {
      camera: { ...camera(0, lng), tilt: 0 }, width: 1080, height: 780, now,
      raise: (point) => point, color: '#f60',
    });
    const route = musicRoute(toVec(0, -15), toVec(0, 15), 0)!;
    fx.travel(route);
    const jet = frame(route.end / 2)!;
    expect(jet.x).toBeCloseTo(540);
    expect(jet.y).toBeCloseTo(390);
    expect(jet.heading).toBeCloseTo(0);
    expect(jet.opacity).toBe(1);
    expect(frame(route.end / 2, 180)).toBeNull();
    expect(frame(route.end)).toBeNull();
    expect(fx.alive).toBe(true); // La estela aún se está recogiendo.
    expect(frame(route.end + 1000)).toBeNull();
    expect(fx.alive).toBe(false);
  });

  it('sale y llega sin tirones, y entre vecinos basta con el aro', () => {
    const route = musicRoute(toVec(0, 0), toVec(0, 60), 0)!;
    expect(route.progress(route.end * 0.02)).toBeLessThan(0.002);
    expect(route.progress(route.end * 0.5)).toBeCloseTo(0.5);
    expect(route.end).toBeLessThanOrEqual(2800);
    const fx = createFx();
    fx.travel(musicRoute(toVec(0, 0), toVec(0, 1), 0));
    const quiet = { clearRect: () => {} } as unknown as CanvasRenderingContext2D;
    expect(fx.draw(quiet, { camera: camera(0, 0), width: 1080, height: 780, now: 500, raise: (p) => p, color: '#f60' })).toBeNull();
  });

  it('al reanudar conserva el punto de la pausa y al aterrizar no repite el vuelo', () => {
    const fx = createFx();
    const goal = toVec(14, -17);
    const route = musicRoute(toVec(-23, -43), goal, 0)!;
    fx.travel(route);
    const paused = fx.still(1100)!;
    expect(paused).toEqual(route.point(route.progress(1100)));
    expect(fx.alive).toBe(false);
    const resumed = musicRoute(paused, goal, 9000)!;
    expect(resumed.point(0)).toEqual(paused);
    expect(resumed.point(1)).toEqual(goal);
    fx.travel(resumed);
    expect(fx.still(resumed.end)).toBeUndefined();
  });
});

describe('el lugar de una lista', () => {
  it('conserva el filtro al volver y lo borra al pedir otra selección', () => {
    const ui = useUi.getState();
    ui.beginResults();
    const first = useUi.getState().resultRevision;
    ui.setResultPlace('CL|Santiago');
    ui.setPane('places');
    ui.setPane('results');
    expect(useUi.getState().resultPlace).toBe('CL|Santiago');
    expect(useUi.getState().resultRevision).toBe(first);
    ui.beginResults();
    expect(useUi.getState().resultPlace).toBeNull();
    expect(useUi.getState().resultRevision).toBe(first + 1);
  });
});
