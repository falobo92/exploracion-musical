import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { clampLat, drag, ease, flight, radiusFor, radiusForDisc, tiltFor, unproject, zoomAt, axesOf, project, type Camera } from '@/lib/globe';
import { PLACES, angle, placeById, shapeAt, toLatLng, toVec, type Vec, type View } from '@/lib/worldGeometry';
import { cx } from '@/lib/cx';
import { cityNear, loadCities, musicians, type City } from './cities';
import { createFx } from './fx';
import { clash, forgetWidths, lineAt, placeLabels, FONT, type Line, type Placed } from './labels';
import { paint, readPalette, type Palette } from './paint';
import type { GlobeScene } from './scene';
import './globe.css';

export interface Inset {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Un nombre clavado en un lugar. */
export interface Pin {
  key: string;
  place: string;
  /** Distancia de su esquina al lugar, en píxeles. */
  dx: number;
  dy: number;
  width: number;
  height: number;
  /** Radio del lugar, en radianes: si en pantalla es más chico que el nombre, el nombre sube y lo deja ver. Sin él, va centrado. */
  reach?: number;
  content: ReactNode;
}

export interface GlobeHandle {
  zoom(factor: number): void;
  home(): void;
}

export interface GlobeProps {
  ref?: Ref<GlobeHandle>;
  /** Lo que tapan los paneles: el globo se centra en el resto. */
  inset: Inset;
  /** El lienzo móvil termina donde empieza la lista, por encima de las barras inferiores. */
  mapHeight?: number;
  /** Hacia dónde mirar; sin nada, el mundo entero. Cambia al cambiar `focusKey`. */
  focus: View | null;
  focusKey: string;
  /** Tope de acercamiento (radio del globo en píxeles): deja ver los países de alrededor. */
  closest?: number;
  heat: Map<string, number>;
  lit: Set<string>;
  /** Lugares que siempre llevan nombre. */
  named: Set<string>;
  hover?: string | null;
  playing?: string;
  /** Identificador de la pista que suena (para lanzar onda y arco al cambiar). */
  playingKey?: string;
  /** Verdadero mientras está reproduciendo o cargando; en pausa nada se mueve. */
  playingActive?: boolean;
  pins: Pin[];
  /** Solo nombres, sin estilos. */
  plain?: boolean;
  /** Gira despacio mientras nadie lo toca. */
  spin?: boolean;
  /** El mapa plano y esquemático: más liviano, sin WebGL. */
  flat?: boolean;
  active: boolean;
  describe: (id: string) => { title: string; detail?: string };
  onPlace: (id: string) => void;
  onStyle: (placeId: string, style: string) => void;
  onSea?: () => void;
  className?: string;
}

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const DEEPEST = 12_000;
const focalFor = (h: number) => Math.max(400, h * 1.5);
/** Encuadre inicial con espacio para la atmósfera, sin cortar los polos. */
const worldRadius = (w: number, h: number, focal: number) => radiusForDisc(Math.max(72, Math.min(w, h) * 0.475), focal);

export function Globe(props: GlobeProps) {
  const { inset, focus, focusKey, closest, heat, lit, named, hover, playing, playingKey, playingActive, pins, plain, spin, flat, active, className } = props;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const effects = useRef<HTMLCanvasElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const pinEls = useRef(new Map<string, HTMLElement>());
  const live = useRef(props);
  live.current = props;
  const [engine] = useState(() => createEngine(live, { box, canvas, effects, tip, pinEls }));

  useImperativeHandle(props.ref, () => ({ zoom: engine.zoom, home: engine.home }), [engine]);
  useLayoutEffect(() => engine.start(), [engine]);
  // Todo lo que cambia lo que se ve pide un cuadro; el encuadre, un viaje.
  useEffect(() => engine.refresh(), [engine, heat, lit, named, hover, playing, playingActive, pins, plain, active]);
  useEffect(() => engine.look(), [engine, focusKey, closest, focus === null, inset.left, inset.right, inset.top, inset.bottom]);
  useEffect(() => engine.idle(Boolean(spin && active)), [engine, spin, active]);
  useEffect(() => engine.song(), [engine, playing, playingKey, playingActive, active]);
  useEffect(() => engine.mode(), [engine, flat]);

  return (
    <div
      ref={box}
      tabIndex={active ? 0 : -1}
      role="group"
      aria-label="Globo. Flechas para girar, más y menos para acercar. Los mismos lugares están en la lista."
      data-globe
      style={{ height: props.mapHeight }}
      className={cx('globe absolute inset-0 touch-none overflow-hidden outline-offset-[-4px]', !active && 'invisible', className)}
    >
      <canvas ref={effects} className="pointer-events-none absolute inset-0 z-[1] size-full" aria-hidden />
      <canvas ref={canvas} className="absolute inset-0 z-[1] size-full" aria-hidden />
      {pins.map((pin) => (
        <div
          key={pin.key}
          ref={(el) => {
            if (el) pinEls.current.set(pin.key, el);
            else pinEls.current.delete(pin.key);
          }}
          className="absolute top-0 left-0 z-[3] will-change-transform"
          style={{ width: pin.width, height: pin.height }}
        >
          {pin.content}
        </div>
      ))}
      <div ref={tip} role="tooltip" className="globe-tip" hidden />
    </div>
  );
}

interface Parts {
  box: React.RefObject<HTMLDivElement | null>;
  canvas: React.RefObject<HTMLCanvasElement | null>;
  effects: React.RefObject<HTMLCanvasElement | null>;
  tip: React.RefObject<HTMLDivElement | null>;
  pinEls: React.RefObject<Map<string, HTMLElement>>;
}

type Hit =
  | { kind: 'style'; id: string; line: Line }
  | { kind: 'place'; id: string; line?: Line }
  | { kind: 'city'; id: string; city: City }
  | null;

/** El motor vive fuera de React: gira a la velocidad de la pantalla sin volver a dibujar la interfaz. */
function createEngine(live: { current: GlobeProps }, parts: Parts) {
  let camera: Camera = { lat: 9, lng: -48, radius: 0, x: 0, y: 0, tilt: 0, focal: 1200 };
  let width = 0;
  let height = 0;
  let palette: Palette | undefined;
  let frame = 0;
  let gl: GlobeScene | null = null;
  let glReady = false;
  /** La vista pedida; lo que llegue de una petición anterior ya no vale. */
  let kind: 'relief' | 'flat' = 'relief';
  let request = 0;
  const kindNow = () => (live.current.flat ? 'flat' : 'relief');
  /** El relieve está puesto: brilla con sus propias luces de ciudad. */
  const lights = () => glReady && kind === 'relief';
  let revealed = false;
  let revealAt = 0;
  /** Desde cuándo crece el relieve: empieza liso, igual que el dibujo que reemplaza. */
  let riseAt = 0;
  let lastPlayingKey = '';
  let lastPlayingPlace = '';
  let trip: { path: (t: number) => Camera; from: number; ms: number } | null = null;
  let glide: { dx: number; dy: number } | null = null;
  let held: { x: number; y: number; at: number; moved: number } | null = null;
  let spinning = false;
  let spinUntil = 0;
  /** La persona lo movió: cambiar el tamaño de la ventana no le quita lo que estaba mirando. */
  let moved = false;
  let last = 0;
  let lastPaint = 0;
  let lastFx = 0;
  /** Hay que volver a pintar el globo y sus nombres; las ondas solas no lo piden. */
  let dirty = false;
  let fxDirty = false;
  /** Fracción de la resolución mientras se mueve: baja si la máquina no llega, sube si sobra. */
  let quality = 1;
  let gap = 16;
  let wheelUntil = 0;
  let settleTimer = 0;
  const fx = createFx();
  let hit: Hit = null;
  let pointer: { x: number; y: number } | null = null;
  let labels: Placed[] = [];
  const alphas = new Map<string, { placed: Placed; alpha: number }>();
  const touches = new Map<number, { x: number; y: number }>();

  const free = () => {
    const { inset } = live.current;
    return { w: Math.max(120, width - inset.left - inset.right), h: Math.max(120, height - inset.top - inset.bottom), x: inset.left + (width - inset.left - inset.right) / 2, y: inset.top + (height - inset.top - inset.bottom) / 2 };
  };
  const worldNow = () => {
    const area = free();
    if (width > 0 && width < 768) {
      return worldRadius(Math.max(144, area.w - 92), area.h, focalFor(height));
    }
    return worldRadius(area.w, area.h, focalFor(height));
  };
  const smallest = () => worldNow() * 0.7;
  const tiltForRadius = (radius: number) => tiltFor(radius, worldNow());
  const schedule = () => {
    if (!frame && live.current.active && !document.hidden) frame = requestAnimationFrame(draw);
  };
  const ask = () => {
    dirty = true;
    schedule();
  };
  const finishReveal = () => {
    if (!revealAt) return;
    revealAt = 0;
    revealed = true;
    if (gl) gl.reveal = 1;
  };
  const syncCountries = (instant = false) => {
    if (!glReady || !gl) return;
    const p = live.current;
    const over = hit?.kind === 'city' ? hit.city.code : hit?.id ?? null;
    gl.countries({ lit: p.lit, heat: p.heat, hover: over ?? p.hover ?? null, quiet: Boolean(p.plain) }, instant);
  };
  const song = () => {
    const p = live.current;
    fxDirty = true;
    schedule();
    if (!p.playingActive || !p.playing || !p.active) {
      fx.still();
      if (!p.playing) lastPlayingKey = lastPlayingPlace = '';
      return;
    }
    if (calm() || document.hidden) return;
    const id = `${p.playingKey ?? ''}|${p.playing}`;
    const place = placeById(p.playing);
    if (id !== lastPlayingKey && place && camera.radius > 0) {
      const prev = lastPlayingPlace !== p.playing ? placeById(lastPlayingPlace) : undefined;
      if (prev) fx.arc(prev.at, place.at, performance.now());
      fx.wave(place.at, camera.radius, performance.now());
      lastPlayingKey = id;
      lastPlayingPlace = p.playing;
    }
  };

  /** Pinta ya, sin esperar al próximo cuadro. */
  function repaint() {
    const ctx = parts.canvas.current?.getContext('2d');
    if (!ctx || !width || !live.current.active || document.hidden) return ask();
    render(ctx, 16, 1);
    drawFx(performance.now());
  }

  /** Congela lo que se ve y lo desvanece sobre lo que venga. */
  function fade() {
    const cv = parts.canvas.current!;
    if (calm() || !width || !live.current.active || document.hidden) return;
    const ghost = Object.assign(document.createElement('canvas'), { width: cv.width, height: cv.height, className: 'globe-ghost' });
    ghost.setAttribute('aria-hidden', 'true');
    const ctx = ghost.getContext('2d')!;
    if (glReady && gl) {
      // El lienzo WebGL solo se puede copiar recién pintado.
      gl.render({ camera, width, height, world: worldNow(), scale: 1 });
      ctx.drawImage(gl.canvas, 0, 0, ghost.width, ghost.height);
    }
    ctx.drawImage(cv, 0, 0);
    parts.box.current!.append(ghost);
    const gone = () => ghost.remove();
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 280, easing: 'ease-out', fill: 'forwards' }).onfinish = gone;
    window.setTimeout(gone, 600);
  }

  function dropScene() {
    request++;
    gl?.dispose();
    gl = null;
    glReady = false;
    revealAt = riseAt = 0;
  }

  /** Cada escena se carga aparte: no retrasa el primer pintado ni exige WebGL, y el plano no baja nada del relieve. */
  function loadScene() {
    const turn = ++request;
    void (kind === 'flat' ? import('./flatScene') : Promise.all([import('./scene'), loadCities().catch(() => undefined)]).then(([scene]) => scene))
      .then(({ createScene }) => {
        if (turn !== request) return;
        try {
          gl = createScene(parts.box.current!, (ok) => {
            if (turn !== request) return;
            if (!ok) {
              glReady = false;
              return ask();
            }
            if (width && height) gl!.resize(width, height);
            // La escena toma el relevo del dibujo 2D sin mover nada: la misma cámara y un fundido.
            fade();
            glReady = true;
            syncCountries(true);
            gl!.reveal = 1;
            riseAt = calm() ? 0 : performance.now();
            gl!.rise = riseAt ? 0 : 1;
            if (!revealed && !calm()) {
              revealAt = performance.now();
              gl!.reveal = 0;
            }
            song();
            repaint();
          }, ask);
          if (width && height) gl.resize(width, height);
        } catch (error) {
          console.warn('WebGL no disponible, queda el dibujo 2D:', error);
          dropScene();
        }
      })
      .catch((error) => console.warn('No se pudo cargar la escena del globo:', error));
  }

  /** Cambia entre relieve y plano conservando la cámara y lo elegido. */
  function mode() {
    if (!width || kindNow() === kind) return;
    kind = kindNow();
    fade();
    dropScene();
    repaint();
    loadScene();
  }

  const raiser = () => (glReady && gl ? (at: Vec) => gl!.raise(at, camera.radius) : undefined);
  /** La cámara se está moviendo: si la máquina no llega, se pinta con algo menos de resolución. */
  const inMotion = (now: number) => Boolean(trip || glide || (held && held.moved >= 4) || now < wheelUntil);

  function drawFx(now: number) {
    const ctx = parts.effects.current?.getContext('2d');
    if (!ctx) return;
    palette ??= readPalette(parts.box.current!);
    const raise = raiser();
    const sounding = placeById(live.current.playing);
    fx.draw(ctx, {
      camera, width, height, now, raise: raise ?? ((at) => at), color: palette.accent, core: palette.ink, shade: palette.shade, // Con su nombre clavado ya se sabe cuál es: el punto lo taparía.
      place: live.current.pins.some((pin) => pin.place === sounding?.id) ? undefined : sounding?.at,
    });
    fxDirty = false;
    lastFx = now;
  }

  function draw(now: number) {
    frame = 0;
    const ctx = parts.canvas.current?.getContext('2d');
    if (!ctx || !width || !live.current.active || document.hidden) return;
    const dt = Math.min(50, now - (last || now));
    let again = false;
    if (trip) {
      const t = Math.min(1, (now - trip.from) / trip.ms);
      camera = trip.path(ease(t));
      if (t >= 1) trip = null;
      dirty = again = true;
    } else if (glide) {
      camera = drag(camera, glide.dx * dt, glide.dy * dt);
      const slow = Math.exp(-dt / 260);
      glide = Math.hypot(glide.dx, glide.dy) < 0.02 ? null : { dx: glide.dx * slow, dy: glide.dy * slow };
      dirty = again = true;
    } else if (spinning && now < spinUntil && !pointer) {
      again = true;
      // El paseo es lento: con 30 cuadros basta.
      if (now - lastPaint >= 32) {
        camera = { ...camera, lng: camera.lng + Math.min(50, now - lastPaint) * 0.0022 };
        dirty = true;
      }
    }
    if (revealAt && gl) {
      const t = Math.min(1, (now - revealAt) / 1400);
      gl.reveal = ease(t);
      dirty = true;
      if (t >= 1) {
        revealAt = 0;
        revealed = true;
      } else again = true;
    }
    if (riseAt && gl) {
      const t = Math.min(1, (now - riseAt) / 700);
      gl.rise = ease(t);
      dirty = true;
      if (t >= 1) riseAt = 0;
      else again = true;
    }
    if (glReady && gl?.settle(dt)) dirty = again = true;

    const motion = inMotion(now);
    if (motion && last) {
      gap = gap * 0.8 + dt * 0.2;
      if (gap > 20) quality = Math.max(0.75, quality - 0.02);
      else if (gap < 17.5) quality = Math.min(1, quality + 0.02);
    }
    last = now;
    if (dirty || fading) {
      lastPaint = now;
      dirty = false;
      render(ctx, dt, motion ? quality : 1);
      drawFx(now);
    } else if (fxDirty || (fx.alive && now - lastFx >= 32)) drawFx(now);
    if (again || fading || fx.alive) schedule();
    else last = 0;
  }

  let fading = false;
  function render(ctx: CanvasRenderingContext2D, dt: number, scale: number) {
    const p = live.current;
    const axes = axesOf(camera);
    palette ??= readPalette(parts.box.current!);
    const raise = raiser();
    const still = calm();

    // Los nombres clavados siguen a su lugar y se apagan al pasar por el borde.
    const blocked: Array<[number, number, number, number]> = [
      [0, 0, p.inset.left, height],
      [width - p.inset.right, 0, width, height],
      [0, 0, width, p.inset.top],
      [0, height - p.inset.bottom, width, height],
    ];
    if (p.mapHeight) {
      const mid = (p.inset.top + p.mapHeight) / 2;
      blocked.push([0, mid - 46, 56, mid + 46], [width - 56, mid - 46, width, mid + 46]);
    } else {
      blocked.push([width - p.inset.right - 80, height - p.inset.bottom - 194, width, height]);
    }
    for (const pin of p.pins) {
      const el = parts.pinEls.current.get(pin.key);
      const place = placeById(pin.place);
      if (!el || !place) continue;
      const at = project(camera, axes, raise ? raise(place.at) : place.at);
      let alpha = Math.max(0, Math.min(1, (at.depth - 0.12) / 0.2));
      const reach = (pin.reach ?? Infinity) * camera.radius;
      const up = reach < pin.width * 0.9 ? reach * 0.7 + pin.height / 2 + 4 : 0;
      const x = at.x + pin.dx;
      const center = at.y + pin.dy;
      const base = center - up < p.inset.top + 5 ? center : center - up;
      const boxAt = (top: number): [number, number, number, number] => [x - 4, top - 4, x + pin.width + 4, top + pin.height + 4];
      // Los países próximos compiten por la misma zona: el que aporta menos canciones se corre un poco y, si no cabe, cede.
      const nudge = pin.height * 0.3;
      const free = [base, base - nudge, base + nudge].find((top) => !blocked.some((area) => clash(area, boxAt(top))));
      const y = free ?? base;
      const box = boxAt(y);
      if (free === undefined) alpha = 0;
      el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      el.style.opacity = String(alpha);
      // Sin «visible» explícito: ganaría al globo oculto y la portada se quedaría encima de Ajustes.
      el.style.visibility = alpha ? '' : 'hidden';
      if (!alpha) continue;
      blocked.push(box);
    }

    labels = placeLabels(camera, axes, {
      blocked, width, height, world: worldNow(), forced: p.named, names: p.plain, raise,
      hidden: new Set(p.pins.map((pin) => pin.place)),
      shown: new Set([...alphas].filter(([, v]) => v.alpha > 0.3).map(([id]) => id)),
    });
    // Los nombres aparecen y se van poco a poco.
    const now = new Map(labels.map((l) => [l.label.place.id, l]));
    const step = still ? 1 : dt / 170 || 0.1;
    fading = false;
    for (const [id, placed] of now) if (!alphas.has(id)) alphas.set(id, { placed, alpha: 0 });
    for (const [id, state] of alphas) {
      const next = now.get(id);
      if (next) state.placed = next;
      // Al volar, una etiqueta saliente ya no corresponde a esas coordenadas.
      if (!next && (trip || glide || held || labels.some((l) => clash(l.box, state.placed.box)))) {
        alphas.delete(id);
        continue;
      }
      const goal = next ? 1 : 0;
      state.alpha += Math.max(-step, Math.min(step, goal - state.alpha));
      if (Math.abs(goal - state.alpha) > 0.01) fading = true;
      else if (!next) alphas.delete(id);
    }

    if (glReady && gl) gl.render({ camera, width, height, world: worldNow(), scale });
    const over = hit?.kind === 'city' ? hit.city.code : hit?.id ?? null;
    paint(ctx, {
      camera, width, height, palette, heat: p.heat, lit: p.lit, hover: over ?? p.hover ?? null,
      quiet: p.plain, labels: [...alphas.values()], hoverLine: hit?.kind === 'city' ? null : hit?.line ?? null,
      overlay: glReady, lights: lights(), raise,
    });
  }

  /** Lo que hay bajo el puntero: un estilo, un nombre, una ciudad (de cerca), una luz o un país. */
  function find(x: number, y: number): Hit {
    const text = lineAt(labels, x, y);
    if (text) return { kind: text.line.style ? 'style' : 'place', id: text.placed.label.place.id, line: text.line };
    const spot = unproject(camera, x, y);
    if (!spot) return null;
    const here = toVec(spot.lat, spot.lng);
    // Las islas y regiones se eligen por su luz, con margen para el dedo.
    const margin = 13 / camera.radius;
    let best: { id: string; gap: number } | null = null;
    for (const place of PLACES) {
      const gap = angle(here, place.at);
      if (gap < margin && gap < (best?.gap ?? Infinity) && place.room * camera.radius < 9) best = { id: place.id, gap };
    }
    if (best) return { kind: 'place', id: best.id };
    if (lights() && camera.radius > worldNow() * 1.45) {
      const city = cityNear(here, 11 / camera.radius);
      if (city) return { kind: 'city', id: city.code, city };
    }
    const code = shapeAt(spot.lat, spot.lng)?.code;
    return code && code !== 'AQ' ? { kind: 'place', id: code } : null;
  }

  function hoverAt(x: number, y: number) {
    const next = find(x, y);
    const tip = parts.tip.current!;
    const changed = next?.id !== hit?.id
      || next?.kind !== hit?.kind
      || (next?.kind === 'city' && hit?.kind === 'city' ? next.city.name !== hit.city.name : next?.kind !== 'city' && hit?.kind !== 'city' ? next?.line?.text !== hit?.line?.text : true);
    hit = next;
    if (changed) {
      parts.box.current!.style.cursor = next ? 'pointer' : '';
      const said = next && (
        next.kind === 'style'
          ? { title: `Escuchar ${next.line.text}`, detail: placeById(next.id)?.name }
          : next.kind === 'city'
            ? { title: next.city.name, detail: musicians(next.city.count) }
            : live.current.describe(next.id)
      );
      tip.hidden = !said;
      if (said) tip.replaceChildren(Object.assign(document.createElement('b'), { textContent: said.title }), ...(said.detail ? [Object.assign(document.createElement('span'), { textContent: said.detail })] : []));
      syncCountries(false);
      ask();
    }
    if (next) {
      const flip = x > width - 260;
      tip.style.transform = `translate(${flip ? x - 14 : x + 16}px, ${Math.min(height - 60, y + 16)}px)${flip ? ' translateX(-100%)' : ''}`;
    }
  }
  function leave() {
    pointer = null;
    if (hit) {
      hit = null;
      parts.box.current!.style.cursor = '';
      parts.tip.current!.hidden = true;
      syncCountries(false);
    }
    ask();
  }

  function target(): Camera {
    const { focus, closest } = live.current;
    const area = free();
    const focal = focalFor(height);
    const world = worldNow();
    if (!focus) return { lat: Math.max(-18, Math.min(24, camera.lat)), lng: camera.lng, radius: world, x: area.x, y: area.y, tilt: 0, focal };
    const { lat, lng } = toLatLng(focus.center);
    const close = radiusFor(focus, area.w * 0.96, area.h * 0.92, focal);
    const radius = closest ? Math.max(world * 1.05, Math.min(close, closest)) : Math.max(world * 0.9, close);
    return { lat: clampLat(lat), lng, radius, x: area.x, y: area.y, tilt: tiltForRadius(radius), focal };
  }

  function fly(to: Camera, ms?: number) {
    glide = null;
    if (!camera.radius || calm() || document.hidden) {
      camera = to;
      trip = null;
    } else {
      const way = angle(toVec(camera.lat, camera.lng), toVec(to.lat, to.lng));
      trip = { path: flight(camera, to), from: performance.now(), ms: ms ?? Math.min(1700, 620 + way * 650 + Math.abs(Math.log(to.radius / camera.radius)) * 260) };
    }
    ask();
  }

  function zoom(factor: number, at?: { x: number; y: number }) {
    const { x, y } = at ?? free();
    const radius = Math.max(smallest(), Math.min(DEEPEST, camera.radius * factor));
    const tilt = tiltForRadius(radius);
    trip = null;
    spinning = false;
    moved = true;
    finishReveal();
    if (at) {
      camera = zoomAt(camera, radius, x, y, tilt);
      // La rueda llega a golpes: la nitidez vuelve cuando deja de girar.
      wheelUntil = performance.now() + 160;
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(ask, 200);
      ask();
    } else fly({ ...camera, radius, tilt }, 320);
  }

  function start() {
    const el = parts.box.current!;
    const cv = parts.canvas.current!;
    const size = () => {
      const first = !width;
      width = el.clientWidth;
      height = el.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(width * dpr);
      cv.height = Math.round(height * dpr);
      cv.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
      const over = parts.effects.current!;
      over.width = cv.width;
      over.height = cv.height;
      over.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!width) return;
      gl?.resize(width, height);
      const focal = focalFor(height);
      if (first) camera = target();
      else {
        const to = target();
        trip = null;
        if (moved) {
          const radius = Math.max(camera.radius, smallest());
          camera = { ...camera, x: to.x, y: to.y, radius, tilt: tiltForRadius(radius), focal };
        } else camera = to;
      }
      // Al cambiar de tamaño el lienzo queda en blanco: se pinta ya, no en el próximo cuadro.
      repaint();
    };
    const observer = new ResizeObserver(size);
    observer.observe(el);
    const recolor = () => {
      palette = undefined;
      gl?.theme();
      ask();
    };
    const theme = new MutationObserver(recolor);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', recolor);
    const visibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(frame);
        frame = 0;
        fx.still();
        last = 0;
      } else if (live.current.active) {
        song();
        ask();
      }
    };
    document.addEventListener('visibilitychange', visibility);
    void document.fonts?.load(`600 16px ${FONT}`).then(() => {
      forgetWidths();
      ask();
    });

    let speed = { dx: 0, dy: 0 };
    let pinch = 0;
    const spot = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    // Lo que está encima (portadas, botones) responde por sí mismo.
    const own = (e: Event) => e.target === cv || e.target === el;

    const down = (e: PointerEvent) => {
      if (!own(e) || e.button > 0) return;
      touches.set(e.pointerId, spot(e));
      el.setPointerCapture(e.pointerId);
      trip = null;
      glide = null;
      spinning = false;
      finishReveal();
      held = { ...spot(e), at: e.timeStamp, moved: 0 };
      speed = { dx: 0, dy: 0 };
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const move = (e: PointerEvent) => {
      const p = spot(e);
      if (!touches.has(e.pointerId)) {
        if (e.pointerType === 'touch') return;
        if (!own(e)) return leave();
        pointer = p;
        hoverAt(p.x, p.y);
        return;
      }
      const before = touches.get(e.pointerId)!;
      touches.set(e.pointerId, p);
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        const now = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) zoom(now / pinch, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        pinch = now;
        if (held) held.moved = 99;
        return;
      }
      if (!held) return;
      const [dx, dy] = [p.x - before.x, p.y - before.y];
      held.moved += Math.hypot(dx, dy);
      if (held.moved < 4) return;
      if (hit) leave();
      el.style.cursor = 'grabbing';
      const dt = Math.max(1, e.timeStamp - held.at);
      held.at = e.timeStamp;
      speed = { dx: speed.dx * 0.6 + (dx / dt) * 0.4, dy: speed.dy * 0.6 + (dy / dt) * 0.4 };
      camera = drag(camera, dx, dy);
      moved = true;
      ask();
    };
    const up = (e: PointerEvent) => {
      if (!touches.delete(e.pointerId)) return;
      pinch = 0;
      el.style.cursor = '';
      // Al soltar se vuelve a pintar nítido.
      ask();
      if (!held || touches.size) return;
      const still = e.timeStamp - held.at > 80;
      const tap = held.moved < 4 && e.type === 'pointerup';
      held = null;
      if (tap) {
        const p = spot(e);
        const found = find(p.x, p.y);
        // El globo va a volar: la etiqueta flotante ya no señala lo que hay debajo.
        if (found) leave();
        if (found?.kind === 'style') live.current.onStyle(found.id, found.line.text);
        else if (found) live.current.onPlace(found.id);
        else live.current.onSea?.();
      } else if (!still && !calm()) {
        glide = speed;
        ask();
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
      zoom(Math.exp(-Math.max(-160, Math.min(160, step)) * (e.ctrlKey ? 0.011 : 0.0022)), spot(e));
    };
    const key = (e: KeyboardEvent) => {
      if (e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
      const push: Record<string, [number, number]> = { ArrowLeft: [90, 0], ArrowRight: [-90, 0], ArrowUp: [0, 90], ArrowDown: [0, -90] };
      if (push[e.key]) fly(drag(camera, ...push[e.key]), 260);
      else if (e.key === '+' || e.key === '=') zoom(1.5);
      else if (e.key === '-') zoom(1 / 1.5);
      else if (e.key === '0') home();
      else return;
      spinning = false;
      finishReveal();
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('keydown', key);
    size();
    kind = kindNow();
    loadScene();
    return () => {
      window.clearTimeout(settleTimer);
      fx.still();
      cancelAnimationFrame(frame);
      frame = 0;
      held = null;
      observer.disconnect();
      theme.disconnect();
      scheme.removeEventListener('change', recolor);
      document.removeEventListener('visibilitychange', visibility);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('keydown', key);
      dropScene();
      width = 0;
    };
  }

  function home() {
    spinning = moved = false;
    const area = free();
    const focal = focalFor(height);
    fly({ lat: 9, lng: camera.lng, radius: worldNow(), x: area.x, y: area.y, tilt: 0, focal });
  }

  return {
    start,
    zoom: (factor: number) => zoom(factor),
    home,
    song,
    mode,
    refresh: () => {
      syncCountries(false);
      ask();
    },
    look: () => {
      moved = false;
      if (width) fly(target());
    },
    idle: (on: boolean) => {
      spinning = on && !calm();
      // Una breve entrada deja los estilos quietos para leerlos y ahorra batería.
      spinUntil = performance.now() + 4200;
      if (spinning) ask();
    },
  };
}
