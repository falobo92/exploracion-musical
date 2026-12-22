/**
 * El mapa plano en WebGL2, vectorial y sin texturas. Canvas 2D no llega a 60 cuadros con los cientos
 * de polígonos del mundo en una gráfica integrada; aquí cuesta unos pocos milisegundos. Se ve igual
 * que el dibujo 2D de `flat.ts`, que queda para la precarga.
 */

import { SHAPES } from '@/lib/worldGeometry';
import { SOUND_CASE, SOUND_LINE, markOf, worthTracing } from './flat';
import { SCREEN, createOutlines } from './outlines';
import { readPalette, type Palette } from './paint';
import type { Countries, Frame, GlobeScene } from './scene';
import { viewBasis } from './view';
import { program, type Uniforms } from './webgl';

/* El disco del mar, su retícula de 30° y el filo: exactos a cualquier tamaño. */
const SEA = /* glsl */ `
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uBack;
uniform vec2 uCenter;
uniform float uFocal;
uniform vec3 uSea;
uniform vec3 uGrid;
uniform vec3 uRimColor;
out vec4 color;
void main() {
  vec2 q = (gl_FragCoord.xy - uCenter) / uFocal;
  vec3 ray = normalize(uRight * q.x + uUp * q.y - uBack);
  float b = dot(uEye, ray);
  float near = sqrt(max(0.0, dot(uEye, uEye) - b * b));
  float px = max(-b, 0.02) / uFocal;
  float inside = b < 0.0 ? clamp((1.0 - near) / px + 0.5, 0.0, 1.0) : 0.0;
  float rim = b < 0.0 ? 1.0 - smoothstep(0.3, 1.2, abs(near - 1.0) / px) : 0.0;
  vec3 p = uEye + ray * (-b - sqrt(max(0.0, b * b - dot(uEye, uEye) + 1.0)));
  float lat = degrees(asin(clamp(p.z, -1.0, 1.0)));
  /* Cuánto mide un píxel en grados: a la distancia del punto, no a la del centro del globo. */
  float facing = max(dot(p, -ray), 0.3);
  float step30 = length(p - uEye) / uFocal / facing * 57.29578;
  float dLat = abs(fract(lat / 30.0 + 0.5) - 0.5) * 30.0;
  float dLng = abs(fract(degrees(atan(p.y, p.x)) / 30.0 + 0.5) - 0.5) * 30.0 * length(p.xy);
  float line = (1.0 - smoothstep(0.25, 0.85, min(dLat, dLng) / step30)) * (1.0 - smoothstep(78.0, 82.0, abs(lat)));
  /* La tierra del borde se pinta encima y deja ver la mitad de fuera del filo. */
  color = vec4(mix(uSea, uGrid, line * 0.16), 1.0) * inside * (1.0 - rim) + vec4(uRimColor, 1.0) * rim;
}
`;

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export function createScene(host: HTMLElement, onChange: (ready: boolean) => void, onDirty: () => void): GlobeScene {
  const canvas = document.createElement('canvas');
  canvas.className = 'globe-gl';
  canvas.setAttribute('aria-hidden', 'true');
  // Con suavizado de bordes, que aquí son casi todo líneas.
  const context = canvas.getContext('webgl2', { antialias: true, depth: false, stencil: true, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
  if (!context) throw new Error('Sin WebGL2');
  const gl: WebGL2RenderingContext = context;
  host.prepend(canvas);

  let draw: ReturnType<typeof setup> | undefined;
  let palette: Palette | undefined;
  let lit = new Set<string>();
  let found = new Set<string>();
  let heat = new Map<string, number>();
  let hover: string | null = null;
  let playing: string | null = null;
  let size = { width: 1, height: 1, dpr: 1 };
  let scaled = 1;
  let dead = false;

  const setup = () => ({ outlines: createOutlines(gl), sea: program(gl, SCREEN, SEA) });

  const lost = (e: Event) => {
    e.preventDefault();
    draw = undefined;
    onChange(false);
  };
  const restored = () => {
    draw = setup();
    onChange(true);
  };
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);

  const ready = Promise.resolve().then(() => {
    if (dead) return;
    try {
      draw = setup();
      palette = readPalette(host);
      onChange(true);
    } catch (error) {
      console.error('No se pudo preparar el mapa plano:', error);
      onChange(false);
    }
  });

  return {
    canvas,
    ready,
    theme() {
      palette = readPalette(host);
      onDirty();
    },
    countries(next: Countries) {
      ({ lit, found, heat, hover, playing } = next);
    },
    settle: () => false,
    set reveal(_: number) {},
    set rise(_: number) {},
    raise: (at) => at,
    resize(width: number, height: number) {
      size = { width, height, dpr: Math.min(2, window.devicePixelRatio || 1) };
      canvas.width = Math.round(width * size.dpr);
      canvas.height = Math.round(height * size.dpr);
    },
    render({ camera, width, height, scale }: Frame) {
      if (!draw || !palette) return;
      if (scale !== scaled) {
        scaled = scale;
        canvas.style.transform = scale < 1 ? `scale(${1 / scale})` : '';
      }
      const dpr = size.dpr * scale;
      const { eye, right, up, back } = viewBasis(camera);
      const viewport = [Math.round(width * dpr), Math.round(height * dpr)];
      const frame: Uniforms = {
        uEye: eye, uRight: right, uUp: up, uBack: back,
        uCenter: [camera.x * dpr, (height - camera.y) * dpr], uSize: viewport, uFocal: camera.focal * dpr,
        uSea: rgb(palette.sea), uGrid: rgb(palette.grid), uRimColor: rgb(palette.rim),
      };
      const { outlines, sea } = draw;
      const { outlines: visible, borders } = outlines.aim(frame, camera.radius);

      gl.viewport(0, 0, viewport[0], viewport[1]);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      sea.use();
      sea.set(frame);
      outlines.screen();
      outlines.fill(visible, [...rgb(palette.land), 1]);

      /* Lo escuchado, lo señalado y lo elegido, que va al final para que mande. */
      const marked = SHAPES.map((shape, i) => ({ i, on: lit.has(shape.code ?? ''), some: found.has(shape.code ?? ''), warm: heat.get(shape.code ?? '') ?? 0, over: hover === shape.code }))
        .filter((m) => SHAPES[m.i].code && (m.on || m.some || m.warm || m.over))
        .sort((a, b) => Number(a.on) - Number(b.on))
        .map((m) => ({ ...m, own: visible.filter((o) => o.shape === m.i) }));
      for (const { own, on, some, warm, over } of marked) {
        const [tone, alpha] = markOf(palette, on, warm, over, some);
        outlines.fill(own, [...rgb(tone), alpha]);
      }
      outlines.stroke(visible.map((o) => o.line), 0.9 * dpr, [...rgb(palette.coast), 1]);
      outlines.stroke([borders], 0.9 * dpr, [...rgb(palette.border), 1]);
      for (const { i, own, on, some } of marked) if ((on || some) && SHAPES[i].code !== playing) outlines.stroke(own.map((o) => o.line), (on ? 1.7 : 1) * dpr, [...rgb(palette.ink), on ? 1 : 0.55]);
      const heard = playing ? visible.filter((o) => SHAPES[o.shape]?.code === playing) : [];
      if (heard.length) {
        const lines = worthTracing(heard, (o) => o.trace.radius, camera.radius).map((o) => o.line);
        outlines.stroke(lines, SOUND_CASE * dpr, [...rgb(palette.shade), 0.55]);
        outlines.stroke(lines, SOUND_LINE * dpr, [...rgb(palette.playing), 1]);
      }
    },
    dispose() {
      dead = true;
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    },
  };
}
