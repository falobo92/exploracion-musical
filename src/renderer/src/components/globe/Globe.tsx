import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { clampLat, drag, ease, fling, flight, gripOf, musicRoute, trackFlight, radiusFor, radiusForDisc, tiltFor, unproject, zoomAt, axesOf, project, type Camera } from '@/lib/globe';
import { PLACES, angle, placeById, shapeAt, toLatLng, toVec, type Vec, type View } from '@/lib/worldGeometry';
import { cityName } from '@shared/cities';
import { Jet } from './Jet';
import { phoneDisc, vastDisc } from '@/lib/atlasLayout';
import { cx } from '@/lib/cx';
import { cityNear, loadCities, musicians, type City } from './cities';
import { createFx, SHORTEST } from './fx';
import { clash, forgetWidths, lineAt, placeLabels, styleFont, widthOf, FONT, type Line, type Placed } from './labels';
import { paint, readPalette, spotSize, type Palette, type ShownSpot, type Spot } from './paint';
import type { GlobeScene } from './scene';
import { pixelRatio, surface } from './surface';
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
  /** Un punto propio (una ciudad). Con él, el marcador va clavado: no se corre para esquivar a otros. */
  at?: Vec;
  /** Ancho de su rótulo, que va debajo y fuera de la caja. */
  tag?: number;
  /** Alto del rótulo, si lleva más de una línea. */
  tagHeight?: number;
  /** Si otro disco más importante le tapa buena parte, no se dibuja: dos medio encimados parecen un error. */
  yields?: boolean;
  /** Canciones que trae además de la que se ve: van en el sello, con los discos que tapa. */
  more?: number;
  /** Qué marcador va encima. */
  z?: number;
  content: ReactNode;
}

/** De dónde es lo que suena. */
export interface Sounding {
  /** País o región. */
  place: string;
  at: Vec;
  /** Se conoce la ciudad; si no, `at` es el centro del país. */
  exact: boolean;
  /** Cambia con la canción: lanza el aro y el arco. */
  key: string;
  /** Sonando o cargando; en pausa nada se mueve. */
  active: boolean;
  /** Su etiqueta, junto al punto. */
  width: number;
  height: number;
  /** Su carátula ya está en el mapa: sin etiqueta ni punto. */
  marked?: boolean;
  content: ReactNode;
}

export interface GlobeHandle {
  /** Pone un punto en el centro, acercándose si hace falta (veces el tamaño del mundo entero). */
  /** Con `ms` es un paseo: dura eso y deja el mundo a la medida pedida, aunque estuviera más cerca. */
  visit(at: Vec, near?: number, ms?: number): void;
  zoom(factor: number): void;
  home(): void;
}

export interface GlobeProps {
  ref?: Ref<GlobeHandle>;
  /** Lo que tapan los paneles: el globo se centra en el resto. */
  inset: Inset;
  /** En el teléfono: los botones ocupan menos y el encuadre acompaña a la hoja. */
  compact?: boolean;
  /** El mundo llena la pantalla y se sale de ella. */
  vast?: boolean;
  /** El lugar del frente, el que se ofrece abajo; vacío si no hay ninguno. Los demás nombres se apartan un poco. */
  aimed?: string | null;
  /** Qué punto queda en el centro. `led`: el globo llegó solo hasta ahí, no lo giró la persona. */
  onAim?: (at: Vec, led: boolean) => void;
  /** Solo el mundo y los marcadores: sin estilos, nombres ni puntos. */
  bare?: boolean;
  /** Un hueco donde no se escriben nombres: x0, y0, x1, y1. */
  keepClear?: [number, number, number, number];
  /** Hasta dónde se acerca al seguir a la música (veces el tamaño del mundo entero). */
  near?: number;
  /** El acercamiento cambió de escalón (píxeles por radián): los marcadores se juntan o se separan. */
  onScale?: (radius: number) => void;
  /** Hacia dónde mirar; sin nada, el mundo entero. Cambia al cambiar `focusKey`. */
  focus: View | null;
  focusKey: string;
  /** Navegación elegida por la persona, estable mientras llegan más resultados. */
  intent: string;
  following: boolean;
  /** Tope de acercamiento (radio del globo en píxeles): deja ver los países de alrededor. */
  closest?: number;
  heat: Map<string, number>;
  lit: Set<string>;
  /** Países con resultados. */
  found: Set<string>;
  /** Lugares que siempre llevan nombre. */
  named: Set<string>;
  hover?: string | null;
  sounding?: Sounding;
  /** País del que se oye un fragmento: lleva el mismo borde celeste que el de una canción, sin su disco ni su avión. */
  tasting?: string | null;
  /** Solo estas escenas, por lugar (el dial de época). */
  scenes?: Map<string, string[]>;
  /** Una ruta de paradas, unidas por una línea. */
  route?: Vec[];
  pins: Pin[];
  /** Ciudades que se tocan, primero las que más tienen. */
  spots: Spot[];
  hoverSpot?: string | null;
  /** Solo nombres, sin estilos. */
  plain?: boolean;
  /** Gira despacio mientras nadie lo toca. */
  spin?: boolean;
  /** El mapa plano y esquemático: más liviano, sin WebGL. */
  flat?: boolean;
  active: boolean;
  describe: (id: string) => { title: string; detail?: string };
  describeSpot: (id: string) => { title: string; detail?: string } | undefined;
  onPlace: (id: string) => void;
  onStyle: (placeId: string, style: string) => void;
  onSpot: (id: string) => void;
  onCity: (city: City) => void;
  onSea?: () => void;
  /** Lo movió la persona: deja de seguir a la música. */
  onMoved?: () => void;
  /** Apoyaron el dedo o el botón, aunque todavía no lo muevan. */
  onGrab?: () => void;
  className?: string;
}

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/**
 * Más cerca que esto, a densidad 2, cada casilla de la foto ocupa ocho píxeles: solo quedaba una mancha.
 * Aquí una ciudad se separa de la vecina y el relieve aún se lee.
 */
const DEEPEST = 2800;
const focalFor = (h: number) => Math.max(400, h * 1.5);
/** Encuadre inicial con espacio para la atmósfera, sin cortar los polos. */
const worldRadius = (w: number, h: number, focal: number) => radiusForDisc(Math.max(72, Math.min(w, h) * 0.475), focal);

export function Globe(props: GlobeProps) {
  const { inset, intent, following, focusKey, heat, lit, found, named, hover, sounding, pins, spots, hoverSpot, plain, spin, flat, active, className } = props;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const effects = useRef<HTMLCanvasElement>(null);
  const jet = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const pinEls = useRef(new Map<string, HTMLElement>());
  const tag = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  live.current = props;
  const [engine] = useState(() => createEngine(live, { box, canvas, effects, jet, tip, pinEls, tag, glow }));

  useImperativeHandle(props.ref, () => ({ zoom: engine.zoom, home: engine.home, visit: engine.visit }), [engine]);
  useLayoutEffect(() => engine.start(), [engine]);
  // Todo lo que cambia lo que se ve pide un cuadro; el encuadre, un viaje.
  useEffect(() => engine.refresh(), [engine, heat, lit, found, named, hover, sounding, pins, spots, hoverSpot, plain, active, props.aimed, props.bare, props.tasting, props.scenes, props.route]);
  useLayoutEffect(() => engine.layout(Boolean(live.current.compact)), [engine, inset.left, inset.right, inset.top, inset.bottom, props.vast]);
  useEffect(() => engine.look(), [engine, intent, focusKey, active]);
  useEffect(() => engine.idle(Boolean(spin && active)), [engine, spin, active]);
  useEffect(() => engine.song(), [engine, sounding, active]);
  useEffect(() => engine.follow(), [engine, following, active]);
  useEffect(() => engine.mode(), [engine, flat]);

  return (
    <div
      ref={box}
      tabIndex={active ? 0 : -1}
      role="group"
      aria-label="Globo. Flechas para girar, más y menos para acercar. Los mismos lugares están en la lista."
      data-globe
      className={cx('globe isolate absolute inset-0 touch-none overflow-hidden outline-offset-[-4px]', !active && 'invisible', className)}
    >
      <canvas ref={canvas} className="absolute inset-0 z-[1] size-full" aria-hidden />
      <canvas ref={effects} className="pointer-events-none absolute inset-0 z-[400] size-full" aria-hidden />
      {/* Las capas van de cien en cien: el orden de las carátulas cae entre medio y CSS solo admite enteros. */}
      {pins.map((pin) => (
        <div
          key={pin.key}
          ref={(el) => {
            if (el) pinEls.current.set(pin.key, el);
            else pinEls.current.delete(pin.key);
          }}
          data-pin
          className="absolute top-0 left-0 will-change-transform"
          style={{ width: pin.width, height: pin.height, zIndex: Math.round((pin.z ?? 3) * 100) }}
        >
          {pin.content}
        </div>
      ))}
      {sounding && (
        <>
          {/* El resplandor lo mueve el navegador: no obliga a pintar el globo. */}
          <div key={sounding.key} ref={glow} aria-hidden data-on={sounding.active || undefined} className="sound-glow" />
          <div key={`${sounding.key}:${sounding.width}`} ref={tag} className="absolute top-0 left-0 z-[400] will-change-transform" style={{ width: sounding.width, height: sounding.height }}>{sounding.content}</div>
        </>
      )}
      <div ref={tip} role="tooltip" className="globe-tip" hidden />
      <div ref={jet} className="globe-jet absolute top-0 left-0 size-4" hidden><Jet outlined className="size-full" /></div>
    </div>
  );
}

interface Parts {
  box: React.RefObject<HTMLDivElement | null>;
  canvas: React.RefObject<HTMLCanvasElement | null>;
  effects: React.RefObject<HTMLCanvasElement | null>;
  jet: React.RefObject<HTMLDivElement | null>;
  tip: React.RefObject<HTMLDivElement | null>;
  pinEls: React.RefObject<Map<string, HTMLElement>>;
  tag: React.RefObject<HTMLDivElement | null>;
  glow: React.RefObject<HTMLDivElement | null>;
}

type Hit =
  | { kind: 'style'; id: string; line: Line }
  | { kind: 'place'; id: string; line?: Line }
  | { kind: 'city'; id: string; city: City }
  | { kind: 'spot'; id: string; spot: Spot }
  | null;

/** El motor vive fuera de React: gira a la velocidad de la pantalla sin volver a dibujar la interfaz. */
function createEngine(live: { current: GlobeProps }, parts: Parts) {
  let camera: Camera = { lat: 9, lng: -48, radius: 0, x: 0, y: 0, tilt: 0, focal: 1200 };
  let width = 0;
  let height = 0;
  let awaited: { at: Vec; near: number; ms?: number } | undefined;
  /** Píxeles de pantalla por píxel CSS con los que se reservaron los lienzos. */
  let ratio = 1;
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
  let lastPlayingAt: Vec | undefined;
  /** De qué lado del punto va la etiqueta de lo que suena: no cambia mientras quepa. */
  let side = 0;
  let shownSpots: ShownSpot[] = [];
  let trip: { path: (now: number) => Camera; end: number; following?: boolean; resized?: boolean; /** Dónde termina. */ aim?: Camera } | null = null;
  /** El tamaño del mundo entero en el último encuadre. */
  let framed = 0;
  let lastIntent = live.current.intent;
  let lastFocus = live.current.focusKey;
  let glide: { dx: number; dy: number } | null = null;
  let held: { x: number; y: number; /** Ya es un arrastre, no un toque. */ dragging: boolean; /** Empezó sobre un marcador. */ pin: boolean; /** Hubo dos dedos: al soltar no sale despedido. */ pinched: boolean; grip: number; points: Array<{ x: number; y: number; at: number }> } | null = null;
  /** El giro que sigue al soltar conserva el paso del gesto. */
  let grip = 1;
  /** Las barras cambiaron de tamaño con el dedo puesto: se acomoda al soltar. */
  let late = false;
  let step = NaN;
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
  /** Cuadros con menos nitidez, para ver si sirvió. Cambiarla de a poco hacía vibrar los bordes. */
  let reduced = 0;
  let gap = 16;
  let wheelUntil = 0;
  let settleTimer = 0;
  const fx = createFx();
  let hit: Hit = null;
  let pointer: { x: number; y: number } | null = null;
  let labels: Placed[] = [];
  const alphas = new Map<string, { placed: Placed; alpha: number }>();
  const touches = new Map<number, { x: number; y: number }>();

  /** El centro lo eligió una canción o un nombre, no el dedo. */
  let led = false;
  let aimed = { lat: NaN, lng: NaN, at: 0 };
  /** Avisa qué quedó al frente, sin hacerlo en cada cuadro. */
  const aim = (now: number, still: boolean) => {
    const { onAim } = live.current;
    if (!onAim || (camera.lat === aimed.lat && camera.lng === aimed.lng) || (!still && now - aimed.at < 90)) return;
    aimed = { lat: camera.lat, lng: camera.lng, at: now };
    const spot = unproject(camera, camera.x, camera.y) ?? camera;
    onAim(toVec(spot.lat, spot.lng), led);
  };
  const free = () => {
    const { inset } = live.current;
    return { w: Math.max(120, width - inset.left - inset.right), h: Math.max(120, height - inset.top - inset.bottom), x: inset.left + (width - inset.left - inset.right) / 2, y: inset.top + (height - inset.top - inset.bottom) / 2 };
  };
  const worldNow = () => {
    const area = free();
    if (width > 0 && width < 768) {
      return radiusForDisc((live.current.vast ? vastDisc : phoneDisc)(area.w, area.h), focalFor(height));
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
  /** El país bajo el puntero, sea por su nombre, por una ciudad o por él mismo. */
  const overPlace = () => (hit?.kind === 'city' ? hit.city.code : hit?.kind === 'spot' ? hit.spot.place : hit?.id ?? null);
  const soundingCountry = () => live.current.tasting ?? placeById(live.current.sounding?.place)?.country ?? null;
  const syncCountries = (instant = false) => {
    if (!glReady || !gl) return;
    const p = live.current;
    gl.countries({ lit: p.lit, found: p.found, heat: p.heat, hover: overPlace() ?? p.hover ?? null, playing: soundingCountry(), quiet: Boolean(p.plain) }, instant);
  };
  const song = () => {
    const { active, sounding, following } = live.current;
    fxDirty = true;
    schedule();
    const now = performance.now();
    if (!active || !sounding?.active || !camera.radius || document.hidden) {
      const pausedAt = fx.still(now);
      // Retoma el trayecto desde el último punto, incluso si al reanudar suena la misma canción.
      if (pausedAt || trip?.following) lastPlayingKey = '';
      if (pausedAt) lastPlayingAt = pausedAt;
      if (trip?.following) trip = null;
      // Sin lugar conocido, el avión espera donde sonó la última: desde ahí saldrá hacia la próxima que lo tenga.
      if (!sounding) lastPlayingKey = '';
      return;
    }
    const changed = sounding.key !== lastPlayingKey;
    const refined = lastPlayingAt && angle(lastPlayingAt, sounding.at) > 1e-5;
    if (changed || refined) {
      // Si la ciudad se confirma tarde, corrige la llegada del mismo vuelo. No repitas el despegue.
      const current = fx.route;
      const from = current && now < current.end ? current.point(current.progress(now)) : changed ? lastPlayingAt : undefined;
      const route = from && !calm() ? musicRoute(from, sounding.at, now) : null;
      fx.travel(route);
      if (!calm()) fx.wave(sounding.at, camera.radius, route && route.distance * camera.radius >= SHORTEST ? route.end - 140 : now);
      if (following) follow();
      lastPlayingKey = sounding.key;
    }
    lastPlayingAt = sounding.at;
  };

  const layer = (canvas: HTMLCanvasElement | null) => (canvas && width && height ? surface(canvas, width, height, ratio) : null);
  /** La ventana pasó a una pantalla de otra densidad: cambia la resolución sin cambiar el tamaño. */
  function rescaled(): boolean {
    if (ratio === pixelRatio()) return false;
    ratio = pixelRatio();
    gl?.resize(width, height);
    return true;
  }

  /** Pinta ya, sin esperar al próximo cuadro. */
  function repaint() {
    if (!width || !live.current.active || document.hidden) return ask();
    rescaled();
    const ctx = layer(parts.canvas.current);
    if (!ctx) return ask();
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
    palette = undefined;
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
            // Con relieve, los nombres se escriben con otra tinta.
            palette = undefined;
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
    [quality, reduced, gap] = [1, 0, 16];
    fade();
    dropScene();
    repaint();
    loadScene();
  }

  const raiser = () => (glReady && gl ? (at: Vec) => gl!.raise(at, camera.radius) : undefined);
  /** La cámara se está moviendo: si la máquina no llega, se pinta con algo menos de resolución. */
  const inMotion = (now: number) => Boolean(trip || glide || held?.dragging || now < wheelUntil);

  function drawFx(now: number) {
    const ctx = layer(parts.effects.current);
    if (!ctx) return;
    palette ??= readPalette(parts.box.current!, lights());
    const raise = raiser();
    const position = fx.draw(ctx, {
      camera, width, height, now, raise: raise ?? ((at) => at), color: palette.accent, low: Boolean(live.current.route?.length),
    });
    const jet = parts.jet.current;
    if (jet && position) {
      // La imagen apunta al norte y el ángulo proyectado se mide desde el este.
      const { x, y, heading, opacity, scale } = position;
      jet.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) rotate(${heading + Math.PI / 2}rad) scale(${scale})`;
      jet.style.opacity = String(opacity);
      if (jet.hidden) jet.hidden = false;
    } else if (jet && !jet.hidden) {
      jet.hidden = true;
    }
    fxDirty = false;
    lastFx = now;
  }

  function draw(now: number) {
    frame = 0;
    if (!width || !live.current.active || document.hidden) return;
    if (rescaled()) dirty = true;
    const dt = Math.min(50, now - (last || now));
    let again = false;
    if (trip) {
      camera = trip.path(now);
      if (trip.resized) camera = reframe(camera);
      if (now >= trip.end) trip = null;
      dirty = again = true;
    } else if (glide) {
      camera = drag(camera, glide.dx * dt, glide.dy * dt, grip);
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
      // Un solo escalón, y solo si alivia: con el ahorro de batería iOS va a 30 cuadros haga lo que haga.
      if (!reduced && gap > 23) [quality, reduced] = [0.75, 1];
      else if (reduced > 0 && quality < 1 && ++reduced > 40 && gap > 23) [quality, reduced] = [1, -1];
    }
    last = now;
    const ctx = dirty || fading ? layer(parts.canvas.current) : null;
    if (ctx) {
      lastPaint = now;
      dirty = false;
      render(ctx, dt, motion ? quality : 1);
      aim(now, !motion);
      scaleOf();
      drawFx(now);
    // En vuelo, todos los cuadros: a treinta por segundo un avión pequeño avanza a saltos.
    } else if (fxDirty || fx.route || (fx.alive && now - lastFx >= 32)) {
      if (fx.route && lastFx < fx.route.end && now >= fx.route.end) ask();
      drawFx(now);
    }
    if (again || fading || fx.alive) schedule();
    else last = 0;
  }

  /** Medio aumento por escalón, con holgura: pellizcar cerca de un límite no los junta y separa sin parar. */
  function scaleOf() {
    if (!live.current.onScale || trip) return;
    const now = Math.log2(camera.radius) * 2;
    if (Math.abs(now - step) <= 0.7) return;
    step = Math.round(now);
    live.current.onScale(2 ** (step / 2));
  }

  let fading = false;
  function render(ctx: CanvasRenderingContext2D, dt: number, scale: number) {
    const p = live.current;
    const axes = axesOf(camera);
    palette ??= readPalette(parts.box.current!, lights());
    const raise = raiser();
    const still = calm();

    // Los nombres clavados siguen a su lugar y se apagan al pasar por el borde.
    const blocked: Array<[number, number, number, number]> = [
      [0, 0, p.inset.left, height],
      [width - p.inset.right, 0, width, height],
      [0, 0, width, p.inset.top],
      [0, height - p.inset.bottom, width, height],
      ...(p.keepClear ? [p.keepClear] : []),
    ];
    if (p.compact) {
      // Los botones, en una sola columna junto a la hoja; el del avión, solo cuando hay vuelo.
      blocked.push([width - 62, height - p.inset.bottom - (p.sounding || p.following ? 162 : 108), width, height]);
    } else {
      const right = width - p.inset.right;
      blocked.push([right - 80, height - p.inset.bottom - 194, width, height]);
      if (p.sounding) blocked.push([right - 80, height - p.inset.bottom - 256, right, height - p.inset.bottom - 200]);
    }
    // La etiqueta del destino y los nombres cercanos dejan paso al avión.
    const obstacles = blocked.length;
    if (p.following && fx.route && performance.now() < fx.route.end) {
      blocked.push([camera.x - 46, camera.y - 34, camera.x + 46, camera.y + 34]);
    }
    // El punto que suena no se tapa con ningún nombre; los demás, solo si no queda otro sitio.
    const { sounding } = p;
    if (sounding && !sounding.marked && (sounding.exact || !p.pins.some((pin) => pin.place === sounding.place))) {
      const at = project(camera, axes, raise ? raise(sounding.at) : sounding.at);
      if (at.depth > 0.1) blocked.push([at.x - 10, at.y - 10, at.x + 10, at.y + 10]);
    }
    const near = camera.radius > worldNow() * 1.3;
    const dots = !near ? [] : p.spots.flatMap((spot): Array<[number, number, number, number]> => {
      const at = project(camera, axes, raise ? raise(spot.at) : spot.at);
      const r = spotSize(spot.count) + 2;
      return at.depth < 0.1 ? [] : [[at.x - r, at.y - r, at.x + r, at.y + r]];
    });
    const sleeves = p.pins.flatMap((pin) => {
      const at = pin.at && project(camera, axes, raise ? raise(pin.at) : pin.at);
      return at && at.depth > 0.1 ? [{ key: pin.key, box: [at.x + pin.dx, at.y + pin.dy, at.x + pin.dx + pin.width, at.y + pin.dy + pin.height] as [number, number, number, number] }] : [];
    });
    const standing: Array<{ el: HTMLElement; box: [number, number, number, number]; over: number; hides: string[] }> = [];
    for (const pin of [...p.pins].sort((a, b) => (b.z ?? 3) - (a.z ?? 3))) {
      const el = parts.pinEls.current.get(pin.key);
      const place = placeById(pin.place);
      if (!el || !place) continue;
      if (pin.at) {
        const at = project(camera, axes, raise ? raise(pin.at) : pin.at);
        // Se desvanece al pasar al otro lado del mundo o bajo la cabecera, las tarjetas y las columnas.
        const room = Math.min(at.y + pin.dy / 2 - p.inset.top, height - p.inset.bottom - at.y);
        const aside = Math.min(at.x - p.inset.left, width - p.inset.right - at.x) - (pin.yields ? pin.width / 2 : -pin.width * 0.25);
        const third = pin.width / 3;
        const own: [number, number, number, number] = [at.x + pin.dx, at.y + pin.dy, at.x + pin.dx + pin.width, at.y + pin.dy + pin.height];
        const cover = pin.yields ? standing.find(({ box: other }) => clash(other, [own[0] + third, own[1] + third, own[2] - third, own[3] - third]) || (clash(other, own) && Math.min(other[2], own[2]) - Math.max(other[0], own[0]) > third && Math.min(other[3], own[3]) - Math.max(other[1], own[1]) > third)) : undefined;
        // El que queda detrás no se dibuja, pero el de delante lo cuenta.
        if (cover && at.depth > 0.2) {
          cover.over += 1 + (pin.more ?? 0);
          cover.hides.push(pin.key);
        }
        const alpha = cover ? 0 : Math.max(0, Math.min(1, (at.depth - 0.1) / 0.14)) * Math.max(0, Math.min(1, pin.yields ? (room + 2) / 10 : (room + 14) / 18)) * Math.max(0, Math.min(1, pin.yields ? aside / 10 : (aside + 14) / 18));
        el.style.transform = `translate3d(${at.x + pin.dx}px, ${at.y + pin.dy}px, 0)`;
        el.style.opacity = String(alpha);
        el.style.visibility = alpha > 0.02 ? '' : 'hidden';
        // El rótulo cede ante el disco vecino: medio nombre asomando se lee como un error.
        if (pin.tag) {
          const name: [number, number, number, number] = [at.x - pin.tag / 2, at.y + pin.dy + pin.height + 4, at.x + pin.tag / 2, at.y + pin.dy + pin.height + 22];
          el.toggleAttribute('data-crowded', sleeves.some((other) => other.key !== pin.key && clash(other.box, name)));
        }
        // Una carátula con un nombre encima no se reconoce: los del mapa le dejan su sitio y el de su rótulo.
        if (alpha > 0.3) {
          standing.push({ el, box: own, over: pin.more ?? 0, hides: [] });
          const side = Math.max(4, ((pin.tag ?? 0) - pin.width) / 2);
          blocked.push([at.x + pin.dx - side, at.y + pin.dy - 6, at.x + pin.dx + pin.width + side, at.y + pin.dy + pin.height + (pin.tag ? pin.tagHeight ?? 26 : 6)]);
        }
        continue;
      }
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
      const open = [base, base - nudge, base + nudge, ...(near ? [base - pin.height * 0.8, base + pin.height * 0.8] : [])].filter((top) => !blocked.some((area) => clash(area, boxAt(top))));
      const free = open.find((top) => !dots.some((area) => clash(area, boxAt(top)))) ?? open[0];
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

    for (const { el, hides } of standing) {
      const keys = hides.join('\n');
      if ((el.dataset.hides ?? '') !== keys) el.dataset.hides = keys;
    }
    for (const { el, over } of standing) if (el.dataset.over !== (over ? String(over) : undefined)) { if (over) el.dataset.over = String(over); else delete el.dataset.over; }
    placeSound(axes, blocked, obstacles);
    placeSpots(axes, blocked);

    labels = p.bare ? [] : placeLabels(camera, axes, {
      most: p.aimed ? 6 : undefined,
      blocked, width, height, world: worldNow(), forced: p.named, results: p.found.size > 0, names: p.plain, only: p.scenes, raise,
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
    paint(ctx, {
      camera, width, height, palette, heat: p.heat, lit: p.lit, found: p.found, hover: overPlace() ?? p.hover ?? null, playing: soundingCountry(),
      spots: shownSpots, hoverSpot: hit?.kind === 'spot' ? hit.id : p.hoverSpot ?? null,
      quiet: p.plain || p.aimed != null, bare: p.bare, labels: [...alphas.values()], hoverLine: hit && 'line' in hit ? hit.line ?? null : null,
      overlay: glReady, lights: lights(), route: p.route, raise,
    });
  }

  /** La etiqueta de lo que suena, junto a su punto y sin tapar los nombres. Se va con él al otro lado del globo. */
  function placeSound(axes: ReturnType<typeof axesOf>, blocked: Array<[number, number, number, number]>, obstacles: number) {
    const p = live.current;
    const el = parts.tag.current;
    if (!p.sounding || !el) return;
    if (p.sounding.marked) {
      el.style.visibility = 'hidden';
      if (parts.glow.current) parts.glow.current.style.visibility = 'hidden';
      return;
    }
    const { at, width: w, height: h, exact, place } = p.sounding;
    const raise = raiser();
    const spot = project(camera, axes, raise ? raise(at) : at);
    const { inset } = p;
    const inside = spot.x > inset.left && spot.x < width - inset.right && spot.y > inset.top && spot.y < height - inset.bottom;
    const flying = fx.route && performance.now() < fx.route.end - 100;
    const alpha = inside && !flying ? Math.max(0, Math.min(1, (spot.depth - 0.1) / 0.16)) : 0;
    // El nombre del país está sobre el punto: la etiqueta va por debajo o por encima de él.
    const pin = exact ? undefined : p.pins.find((x) => x.place === place);
    const gap = pin ? pin.height / 2 + 4 : 15;
    const sides: Array<[number, number]> = pin
      ? [[-w / 2, gap], [-w / 2, -h - gap]]
      : [[gap, -h / 2], [-w - gap, -h / 2], [-w / 2, gap], [-w / 2, -h - gap]];
    const boxAt = ([dx, dy]: [number, number]): [number, number, number, number] => [spot.x + dx - 3, spot.y + dy - 3, spot.x + dx + w + 3, spot.y + dy + h + 3];
    const fits = (i: number, areas: typeof blocked) => i < sides.length && !areas.some((area) => clash(area, boxAt(sides[i])));
    const order = [side, 0, 1, 2, 3];
    // Primero, donde no tape nada; si no hay, al menos fuera de los paneles.
    const panels = blocked.slice(0, obstacles);
    side = order.find((i) => fits(i, blocked)) ?? order.find((i) => fits(i, panels)) ?? 0;
    const [dx, dy] = sides[side] ?? sides[0];
    el.style.transform = `translate3d(${spot.x + dx}px, ${spot.y + dy}px, 0)`;
    const fitsPanel = fits(side, panels);
    el.style.opacity = String(alpha);
    el.style.visibility = alpha && fitsPanel ? '' : 'hidden';
    const halo = parts.glow.current;
    if (halo) {
      halo.style.translate = `${spot.x}px ${spot.y}px`;
      halo.style.visibility = alpha > 0.5 && !pin ? '' : 'hidden';
    }
    if (!alpha || !fitsPanel) return;
    blocked.push(boxAt([dx, dy]));
  }

  /** Dónde cae cada ciudad en la pantalla y cuáles llevan su nombre escrito. */
  function placeSpots(axes: ReturnType<typeof axesOf>, blocked: Array<[number, number, number, number]>) {
    const p = live.current;
    const raise = raiser();
    const near = camera.radius > worldNow() * 1.3;
    shownSpots = [];
    for (const spot of p.spots) {
      // De lejos ya están los nombres de los países, con su cuenta: los puntos llegan al acercarse.
      if (!near && !spot.size && p.pins.length > 1 && p.pins.some((pin) => pin.place === spot.place)) continue;
      const at = project(camera, axes, raise ? raise(spot.at) : spot.at);
      if (at.depth < 0.16 || at.x < p.inset.left - 20 || at.x > width - p.inset.right || at.y < p.inset.top - 10 || at.y > height) continue;
      const shown: ShownSpot = { spot, x: at.x, y: at.y, r: spotSize(spot.count), sounding: p.sounding?.exact && p.sounding.at === spot.at };
      shownSpots.push(shown);
      if ((!near && !spot.size) || shown.sounding) continue;
      const size = spot.size ?? 13.5;
      const wide = widthOf(spot.name, styleFont(size));
      const reach = shown.r + 6;
      const x = [at.x + reach, at.x - reach - wide].find((left) => !blocked.some((area) => clash(area, [left - 3, at.y - size * 0.7, left + wide + 3, at.y + size * 0.7])));
      if (x === undefined) continue;
      shown.name = { x, size, width: wide };
      blocked.push([Math.min(x, at.x - shown.r) - 3, at.y - size * 0.75, Math.max(x + wide, at.x + shown.r) + 3, at.y + size * 0.75]);
    }
  }

  /** La ciudad marcada bajo el puntero, por su punto o por su nombre. */
  function spotAt(x: number, y: number): Spot | undefined {
    let best: ShownSpot | undefined;
    let least = Infinity;
    for (const s of shownSpots) {
      const gap = Math.hypot(s.x - x, s.y - y) - s.r;
      if (gap < 6 && gap < least) [best, least] = [s, gap];
      if (s.name && Math.abs(y - s.y) < s.name.size * 0.8 && x > s.name.x - 4 && x < s.name.x + s.name.width + 4 && least > 0) [best, least] = [s, 0];
    }
    return best?.spot;
  }

  /** Lo que hay bajo el puntero: una ciudad marcada, un estilo, un nombre, una ciudad (de cerca), una luz o un país. */
  function find(x: number, y: number): Hit {
    const marked = spotAt(x, y);
    if (marked) return { kind: 'spot', id: marked.id, spot: marked };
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

  const textOf = (what: Hit) => (what && 'line' in what ? what.line?.text : undefined);
  function hoverAt(x: number, y: number) {
    const next = find(x, y);
    const tip = parts.tip.current!;
    const changed = next?.id !== hit?.id
      || next?.kind !== hit?.kind
      || (next?.kind === 'city' && hit?.kind === 'city' ? next.city.name !== hit.city.name : textOf(next) !== textOf(hit));
    hit = next;
    if (changed) {
      parts.box.current!.style.cursor = next ? 'pointer' : '';
      const said = next && (
        next.kind === 'style'
          ? { title: `Escuchar ${next.line.text}`, detail: placeById(next.id)?.name }
          : next.kind === 'city'
            ? { title: cityName(next.city.name)!, detail: musicians(next.city.count) }
            : next.kind === 'spot' ? live.current.describeSpot(next.id) : live.current.describe(next.id)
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
      const start = performance.now();
      const duration = ms ?? Math.min(1700, 620 + way * 650 + Math.abs(Math.log(to.radius / camera.radius)) * 260);
      const path = flight(camera, to);
      trip = { path: (now) => path(ease(Math.max(0, Math.min(1, (now - start) / duration)))), end: start + duration, aim: to };
    }
    ask();
  }

  function zoom(factor: number, at?: { x: number; y: number }, to = at) {
    const { x, y } = at ?? free();
    const radius = Math.max(smallest(), Math.min(DEEPEST, camera.radius * factor));
    const tilt = tiltForRadius(radius);
    trip = null;
    spinning = false;
    moved = true;
    live.current.onMoved?.();
    finishReveal();
    if (at) {
      camera = zoomAt(camera, radius, x, y, tilt, to);
      // La rueda llega a golpes: la nitidez vuelve cuando deja de girar.
      wheelUntil = performance.now() + 160;
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(ask, 200);
      ask();
    } else fly({ ...camera, radius, tilt }, 320);
  }

  function reframe(view: Camera): Camera {
    const { x, y } = free();
    const radius = Math.max(view.radius, smallest());
    return { ...view, x, y, radius, focal: focalFor(height), tilt: tiltForRadius(radius) };
  }

  /** Al cambiar las barras o el tamaño de la ventana, conserva el punto y la escala manuales. */
  function layout(smooth = false) {
    if (!width || !height) return;
    if (held) {
      late = true;
      return;
    }
    const { x, y } = free();
    const view = trip?.aim ?? camera;
    const [was, world] = [framed, worldNow()];
    framed = world;
    if (view.x === x && view.y === y && view.focal === focalFor(height) && Math.abs(was - world) < 0.5) return;
    // Con la hoja del teléfono, el mundo se acomoda mientras ella se mueve: entero, crece hasta llenar el sitio nuevo.
    const whole = was > 0 && view.radius < was * 1.3;
    const fitted = (from: Camera) => reframe(whole ? { ...from, radius: from.radius * (world / was) } : from);
    // En el escritorio también: al abrir un panel, el mundo entero cabe en lo que queda y no se mete bajo la columna.
    if ((smooth || whole) && !trip?.following) return fly(moved ? fitted(view) : target(), trip ? undefined : 380);
    if (trip) trip.resized = true;
    camera = moved || trip ? reframe(camera) : target();
    ask();
  }

  function start() {
    const el = parts.box.current!;
    const cv = parts.canvas.current!;
    const size = () => {
      const first = !width;
      width = el.clientWidth;
      height = el.clientHeight;
      ratio = pixelRatio();
      if (!width) return;
      layer(cv);
      layer(parts.effects.current);
      gl?.resize(width, height);
      if (first) {
        camera = target();
        framed = worldNow();
        if (awaited) visit(awaited.at, awaited.near, awaited.ms);
        awaited = undefined;
      }
      else layout();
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
    const theme = new MutationObserver((changes) => {
      if (changes.some((c) => c.attributeName === 'data-theme')) return recolor();
      // Otra canción, otro color: solo cambia lo que se pinta encima, no el planeta.
      palette = undefined;
      ask();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-sound'] });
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
        resume();
      }
    };
    document.addEventListener('visibilitychange', visibility);
    /** Al volver, o si el navegador devuelve un lienzo vaciado: se mide de nuevo y se pinta todo. */
    const resume = () => {
      if (document.hidden) return;
      if (el.clientWidth !== width || el.clientHeight !== height) size();
      else ask();
    };
    window.addEventListener('pageshow', resume);
    window.addEventListener('resize', resume);
    const layers = [cv, parts.effects.current!];
    for (const canvas of layers) canvas.addEventListener('contextrestored', resume);
    void document.fonts?.load(`600 16px ${FONT}`).then(() => {
      forgetWidths();
      ask();
    });

    /** Los dos dedos: a qué distancia y dónde está su centro. */
    let pinch: { gap: number; x: number; y: number } | null = null;
    /** Lo último fue un arrastre: el clic que lo cierra no aprieta el marcador donde empezó. */
    let dragged = false;
    const between = () => {
      const [a, b] = [...touches.values()];
      return { gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    const spot = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    // Lo que está encima (portadas, botones) responde por sí mismo.
    const own = (e: Event) => e.target === cv || e.target === el;
    // Desde un marcador también se arrastra el mundo: ocupan demasiado para esquivarlos con el dedo.
    const onPin = (e: Event) => Boolean((e.target as Element | null)?.closest?.('[data-pin]'));

    const down = (e: PointerEvent) => {
      dragged = false;
      const pin = !own(e) && onPin(e);
      if ((!own(e) && !pin) || e.button > 0 || touches.size > 1) return;
      led = false;
      live.current.onGrab?.();
      const at = spot(e);
      touches.set(e.pointerId, at);
      // Capturarlo ya se llevaría el toque del marcador: se espera a saber si es un arrastre.
      if (!pin) el.setPointerCapture(e.pointerId);
      trip = null;
      glide = null;
      spinning = false;
      finishReveal();
      if (touches.size === 2 && held) {
        pinch = between();
        Object.assign(held, { dragging: true, pinched: true, points: [] });
        return;
      }
      held = { ...at, dragging: false, pin, pinched: false, grip: gripOf(unproject(camera, at.x, at.y)?.lat ?? camera.lat), points: [{ ...at, at: e.timeStamp }] };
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
        const now = between();
        if (pinch) zoom(now.gap / pinch.gap, pinch, now);
        pinch = now;
        return;
      }
      if (!held) return;
      held.points = [...held.points.filter((q) => e.timeStamp - q.at < 120), { ...p, at: e.timeStamp }];
      if (!held.dragging) {
        // Un dedo quieto tiembla: hasta salir de aquí sigue siendo un toque. El arrastre empieza donde va, sin tirón.
        if (Math.hypot(p.x - held.x, p.y - held.y) < (e.pointerType === 'mouse' ? 4 : 9)) return;
        held.dragging = true;
        if (!el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId);
        if (hit) leave();
        el.style.cursor = 'grabbing';
        live.current.onMoved?.();
        moved = true;
        return;
      }
      camera = drag(camera, p.x - before.x, p.y - before.y, held.grip);
      ask();
    };
    const up = (e: PointerEvent) => {
      if (!touches.delete(e.pointerId)) return;
      pinch = null;
      el.style.cursor = '';
      // Al soltar se vuelve a pintar nítido.
      ask();
      if (!held || touches.size) return;
      const was = held;
      held = null;
      dragged = was.dragging;
      if (late) {
        late = false;
        layout(true);
      }
      if (!was.dragging) {
        // El marcador responde solo a su clic.
        if (was.pin || e.type !== 'pointerup') return;
        const p = spot(e);
        const found = find(p.x, p.y);
        // El globo va a volar: la etiqueta flotante ya no señala lo que hay debajo.
        if (found) leave();
        if (found?.kind === 'style') live.current.onStyle(found.id, found.line.text);
        else if (found?.kind === 'spot') live.current.onSpot(found.id);
        else if (found?.kind === 'city') live.current.onCity(found.city);
        else if (found) live.current.onPlace(found.id);
        else live.current.onSea?.();
      } else if (!was.pinched && !trip && !calm()) {
        glide = fling(was.points, e.timeStamp);
        grip = was.grip;
        ask();
      }
    };
    const click = (e: MouseEvent) => {
      if (!dragged || !e.detail) return;
      dragged = false;
      e.stopPropagation();
      e.preventDefault();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
      zoom(Math.exp(-Math.max(-160, Math.min(160, step)) * (e.ctrlKey ? 0.011 : 0.0022)), spot(e));
    };
    const key = (e: KeyboardEvent) => {
      if (e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
      const push: Record<string, [number, number]> = { ArrowLeft: [90, 0], ArrowRight: [-90, 0], ArrowUp: [0, 90], ArrowDown: [0, -90] };
      if (push[e.key]) {
        led = false;
        moved = true;
        live.current.onMoved?.();
        fly(drag(camera, ...push[e.key]), 260);
      }
      else if (e.key === '+' || e.key === '=') zoom(1.5);
      else if (e.key === '-') zoom(1 / 1.5);
      else if (e.key === '0') home();
      else return;
      spinning = false;
      finishReveal();
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener('click', click, true);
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
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('resize', resume);
      for (const canvas of layers) canvas.removeEventListener('contextrestored', resume);
      el.removeEventListener('click', click, true);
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

  /** Lleva un punto al centro, lo bastante cerca para saber dónde está. */
  function follow() {
    const { following, sounding, active } = live.current;
    if (!width || !following || !sounding || !active) {
      if (trip?.following) trip = null;
      return;
    }
    // Con el dedo puesto manda el dedo.
    if (held) return;
    leave();
    spinning = false;
    moved = true;
    finishReveal();
    const area = free();
    const { lat, lng } = toLatLng(sounding.at);
    const radius = Math.max(worldNow() * (live.current.near ?? 1.9), Math.min(worldNow() * 5, camera.radius));
    const to = { lat: clampLat(lat), lng, radius, x: area.x, y: area.y, tilt: tiltForRadius(radius), focal: focalFor(height) };
    const now = performance.now();
    const route = fx.route;
    if (route && now < route.end && !calm()) {
      glide = null;
      trip = { path: trackFlight(route, camera, to, now), end: route.end, following: true };
      ask();
    } else {
      fly(to);
      if (trip) trip.following = true;
    }
  }

  /** La parada anterior del paseo: de ahí sale el avión. */
  let strolledFrom: Vec | undefined;

  function visit(at: Vec, near = 1, ms?: number) {
    if (!width) {
      // La pantalla se arma antes de medirse: el viaje espera, o abajo se nombraría un lugar y al frente quedaría otro.
      awaited = { at, near, ms };
      return;
    }
    if (!live.current.active) return;
    led = true;
    leave();
    spinning = false;
    moved = true;
    finishReveal();
    const area = free();
    const { lat, lng } = toLatLng(at);
    const wide = worldNow() * near;
    if (ms) {
      // Un paseo: el avión va de una parada a la otra y el mundo lo acompaña, los dos con el mismo reloj.
      const now = performance.now();
      const current = fx.route;
      const from = current && now < current.end ? current.point(current.progress(now)) : strolledFrom;
      strolledFrom = at;
      const to = { lat: clampLat(lat), lng, radius: wide, x: area.x, y: area.y, tilt: tiltForRadius(wide), focal: focalFor(height) };
      const route = from && !calm() && !document.hidden ? musicRoute(from, at, now, ms) : null;
      fx.travel(route);
      if (!route) return fly(to, ms);
      glide = null;
      trip = { path: trackFlight(route, camera, to, now), end: route.end, aim: to };
      return ask();
    }
    strolledFrom = undefined;
    const radius = Math.max(wide, Math.min(worldNow() * Math.max(near, live.current.near ? 5 : 2.4), camera.radius));
    fly({ lat: clampLat(lat), lng, radius, x: area.x, y: area.y, tilt: tiltForRadius(radius), focal: focalFor(height) });
  }

  function home() {
    spinning = false;
    moved = true;
    live.current.onMoved?.();
    const area = free();
    const focal = focalFor(height);
    fly({ lat: 9, lng: camera.lng, radius: worldNow(), x: area.x, y: area.y, tilt: 0, focal });
  }

  return {
    start,
    zoom: (factor: number) => zoom(factor),
    home,
    visit,
    follow,
    layout,
    song,
    mode,
    refresh: () => {
      syncCountries(false);
      ask();
    },
    look: () => {
      const { active, intent, focusKey } = live.current;
      if (!width || !active) return;
      const navigate = lastIntent !== intent;
      const changed = lastFocus !== focusKey;
      lastIntent = intent;
      lastFocus = focusKey;
      // Si hasta aquí lo trajo la app y no la mano, un lugar nuevo se encuadra igual.
      if (live.current.following || (!navigate && (!changed || (moved && !led)))) return;
      moved = false;
      fly(target());
    },
    idle: (on: boolean) => {
      spinning = on && !moved && !calm();
      // Una breve entrada deja los estilos quietos para leerlos y ahorra batería.
      spinUntil = performance.now() + 4200;
      if (spinning) ask();
    },
  };
}
