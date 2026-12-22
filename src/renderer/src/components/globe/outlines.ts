/**
 * Los contornos del mundo en WebGL2, vectoriales: se suben una vez y la gráfica los proyecta, así que
 * salen nítidos a cualquier distancia. Los usan el mapa plano y el relieve. Cada país se rellena con
 * la plantilla (stencil), sin triangularlo, y cada línea es una cinta de grosor constante.
 */

import { detailFor, dot, type Detail, type Trace } from '@/lib/worldGeometry';
import { program, type Uniforms } from './webgl';

const CAMERA = /* glsl */ `
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uBack;
uniform vec3 uTo; /* dirección del ojo */
uniform float uHorizon;
uniform vec2 uCenter;
uniform vec2 uSize;
uniform float uFocal;
/* En píxeles; z es 1 si quedaba detrás del horizonte, y entonces se lleva a su borde. */
vec3 spot(vec3 p) {
  float along = dot(p, uTo);
  float hidden = step(along, uHorizon);
  if (along < uHorizon) {
    vec3 side = p - uTo * along;
    p = uTo * uHorizon + side * (sqrt(1.0 - uHorizon * uHorizon) / max(length(side), 1e-6));
  }
  vec3 v = p - uEye;
  return vec3(uCenter + uFocal * vec2(dot(v, uRight), dot(v, uUp)) / -dot(v, uBack), hidden);
}
`;

const FILL = /* glsl */ `
in vec3 aPos;
${CAMERA}
void main() {
  gl_Position = vec4(spot(aPos).xy / uSize * 2.0 - 1.0, 0.0, 1.0);
}
`;

const FLAT = /* glsl */ `
uniform vec4 uColor;
out vec4 color;
void main() {
  color = vec4(uColor.rgb * uColor.a, uColor.a);
}
`;

export const SCREEN = /* glsl */ `
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}
`;

const RIBBON = /* glsl */ `
in vec3 aFrom;
in vec3 aTo;
${CAMERA}
uniform float uWidth;
out float vAcross;
out float vHidden;
void main() {
  vec3 a = spot(aFrom);
  vec3 b = spot(aTo);
  vec2 way = b.xy - a.xy;
  float size = length(way);
  way = size > 1e-4 ? way / size : vec2(1.0, 0.0);
  float end = float(gl_VertexID & 1);
  float side = float(gl_VertexID >> 1) * 2.0 - 1.0;
  float reach = uWidth * 0.5 + 1.0;
  /* Cada tramo se alarga medio grosor: las esquinas quedan cerradas. */
  vec2 at = mix(a.xy, b.xy, end) + way * (end * 2.0 - 1.0) * uWidth * 0.5 + vec2(-way.y, way.x) * side * reach;
  vAcross = side * reach;
  vHidden = mix(a.z, b.z, end);
  /* Una línea se corta en el horizonte en vez de correr por el borde. */
  gl_Position = a.z + b.z > 1.5 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(at / uSize * 2.0 - 1.0, 0.0, 1.0);
}
`;

const RIBBON_PAINT = /* glsl */ `
uniform vec4 uColor;
uniform float uWidth;
in float vAcross;
in float vHidden;
out vec4 color;
void main() {
  if (vHidden > 0.5) discard;
  float a = uColor.a * clamp(uWidth * 0.5 + 0.5 - abs(vAcross), 0.0, 1.0);
  color = vec4(uColor.rgb * a, a);
}
`;

export type Span = [start: number, count: number];
export interface Outline {
  shape: number;
  trace: Trace;
  fill: Span;
  line: Span;
}
interface Level {
  fills: WebGLVertexArrayObject;
  lines: WebGLBuffer;
  outlines: Outline[];
  borders: Span;
}

/** Une los tramos seguidos: son cientos de contornos y pocas llamadas. */
export function joined(spans: Span[]): Span[] {
  const runs: Span[] = [];
  for (const [start, count] of spans) {
    const last = runs[runs.length - 1];
    if (last && last[0] + last[1] === start) last[1] += count;
    else if (count) runs.push([start, count]);
  }
  return runs;
}

export function createOutlines(gl: WebGL2RenderingContext) {
  const shape = program(gl, FILL, FLAT);
  const cover = program(gl, SCREEN, FLAT);
  const ribbon = program(gl, RIBBON, RIBBON_PAINT);
  const empty = gl.createVertexArray()!;
  const ribbons = gl.createVertexArray()!;
  const [from, to] = [gl.getAttribLocation(ribbon.id, 'aFrom'), gl.getAttribLocation(ribbon.id, 'aTo')];
  gl.bindVertexArray(ribbons);
  for (const at of [from, to]) {
    gl.enableVertexAttribArray(at);
    gl.vertexAttribDivisor(at, 1);
  }
  const levels = new Map<Detail, Level>();
  let level: Level;
  let frame: Uniforms = {};

  /** Los contornos de un nivel de detalle: abanicos para rellenar y segmentos para trazar. */
  function levelOf(detail: Detail): Level {
    const known = levels.get(detail);
    if (known) return known;
    const fans: number[] = [];
    const segments: number[] = [];
    const outlines: Outline[] = [];
    detail.lands.forEach((traces, index) => {
      for (const trace of traces) {
        const { points: ring, center } = trace;
        const [fill, line] = [fans.length / 3, segments.length / 6];
        for (let i = 0; i < ring.length; i += 3) {
          const j = i + 3 < ring.length ? i + 3 : 0;
          // Abanico desde el centro: con la plantilla, lo que se pisa dos veces se anula.
          fans.push(center[0], center[1], center[2], ring[i], ring[i + 1], ring[i + 2], ring[j], ring[j + 1], ring[j + 2]);
          if (j) segments.push(ring[i], ring[i + 1], ring[i + 2], ring[j], ring[j + 1], ring[j + 2]);
        }
        outlines.push({ shape: index, trace, fill: [fill, fans.length / 3 - fill], line: [line, segments.length / 6 - line] });
      }
    });
    const start = segments.length / 6;
    for (const { points: run } of detail.borders) {
      for (let i = 0; i + 3 < run.length; i += 3) segments.push(run[i], run[i + 1], run[i + 2], run[i + 3], run[i + 4], run[i + 5]);
    }
    const fills = gl.createVertexArray()!;
    gl.bindVertexArray(fills);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(fans), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(shape.id, 'aPos');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 0, 0);
    const lines = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, lines);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(segments), gl.STATIC_DRAW);
    const made: Level = { fills, lines, outlines, borders: [start, segments.length / 6 - start] };
    levels.set(detail, made);
    return made;
  }

  function screen() {
    gl.bindVertexArray(empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return {
    screen,
    /** Fija la cámara y devuelve los contornos que asoman. `radius` va en píxeles de pantalla. */
    aim(camera: Uniforms, radius: number): { outlines: Outline[]; borders: Span } {
      const eye = camera.uEye as number[];
      const far = Math.hypot(...eye);
      const view = eye.map((v) => v / far);
      frame = { ...camera, uTo: view, uHorizon: 1 / far };
      level = levelOf(detailFor(radius));
      const reach = Math.acos(1 / far);
      return {
        outlines: level.outlines.filter(({ trace }) => dot(trace.center, view) >= Math.cos(Math.min(Math.PI, reach + trace.radius))),
        borders: level.borders,
      };
    },
    /** Marca en la plantilla el interior de unos contornos y lo pinta, solo en los canales pedidos. */
    fill(outlines: Outline[], color: number[], [r, g, b, a] = [true, true, true, true]) {
      if (!outlines.length) return;
      gl.enable(gl.STENCIL_TEST);
      gl.colorMask(false, false, false, false);
      gl.stencilFunc(gl.ALWAYS, 0, 1);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
      shape.use();
      shape.set(frame);
      gl.bindVertexArray(level.fills);
      for (const [start, count] of joined(outlines.map((o) => o.fill))) gl.drawArrays(gl.TRIANGLES, start, count);
      gl.colorMask(r, g, b, a);
      gl.stencilFunc(gl.NOTEQUAL, 0, 1);
      // Al pintar se borra la marca: queda limpia para el siguiente.
      gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO);
      cover.use();
      cover.set({ uColor: color });
      screen();
      gl.disable(gl.STENCIL_TEST);
      gl.colorMask(true, true, true, true);
    },
    /** Traza unas líneas con ese grosor, en píxeles del lienzo. */
    stroke(spans: Span[], width: number, color: number[]) {
      ribbon.use();
      ribbon.set({ ...frame, uWidth: width, uColor: color });
      gl.bindVertexArray(ribbons);
      gl.bindBuffer(gl.ARRAY_BUFFER, level.lines);
      for (const [start, count] of joined(spans)) {
        gl.vertexAttribPointer(from, 3, gl.FLOAT, false, 24, start * 24);
        gl.vertexAttribPointer(to, 3, gl.FLOAT, false, 24, start * 24 + 12);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      }
    },
  };
}
export type Outlines = ReturnType<typeof createOutlines>;
