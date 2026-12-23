/**
 * Las texturas del globo, calculadas una vez: el color de la tierra y del mar ya graduado para cada
 * tema, y el relieve. Así cada píxel solo las lee, que es lo que aguanta una gráfica
 * integrada. Sin nada de pantalla; los cálculos largos son generadores, para no congelar la interfaz.
 */

import type { Grid } from './field';

import type { Rgb } from './color';

export type { Rgb };

export interface Tones {
  light: boolean;
  low: Rgb;
  mid: Rgb;
  high: Rgb;
  seaDeep: Rgb;
  seaLit: Rgb;
  shelf: Rgb;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v / 255) ** 2.2);
/** Curva de salida (ACES y gamma), tabulada de 0 a 4. */
const OUT = Uint8Array.from({ length: 4097 }, (_, i) => {
  const x = (i / 4096) * 4;
  const y = Math.max(0, Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
  return Math.round(y ** (1 / 2.2) * 255);
});
const out = (x: number) => OUT[x >= 4 ? 4096 : x <= 0 ? 0 : (x * 1024) | 0];
const linear = (c: Rgb): Rgb => [c[0] ** 2.2, c[1] ** 2.2, c[2] ** 2.2];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const step = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** La foto del satélite, con lo que cubre la tierra en cada punto. */
export interface Photo {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  cover: Uint8Array;
}

export interface Land {
  /** Luminancia, a todo detalle. */
  tone: Uint8Array<ArrayBuffer>;
  /** Color, a un cuarto: el ojo no distingue el matiz tan fino y así ocupa la mitad. */
  tint: Uint8Array<ArrayBuffer>;
}

/** Color de la tierra. En el mar cercano repite el de la orilla: la costa no se tiñe de azul. */
export function* bakeLand({ data: albedo, cover, width, height }: Photo, heights: Grid, tones: Tones): Generator<void, Land> {
  /* El relieve tiene menos resolución que la foto. */
  const coarse = width / heights.width;
  const data8 = new Uint8Array(width * height * 4);
  const low = linear(tones.low);
  const mid = linear(tones.mid);
  const high = linear(tones.high);
  const solid = new Uint8Array(width * height);
  const c: Rgb = [0, 0, 0];
  for (let j = 0, i = 0; j < height; j++) {
    const up = j ? -width : 0;
    const down = j < height - 1 ? width : 0;
    for (let x = 0; x < width; x++, i++) {
      if (cover[i] < 110) {
        data8[i * 4 + 3] = cover[i];
        continue;
      }
      solid[i] = 1;
      const left = x ? -1 : width - 1;
      const right = x < width - 1 ? 1 : 1 - width;
      // Un poco de enfoque: el satélite se ve blando de cerca.
      for (let k = 0, o = i * 4; k < 3; k++, o++) {
        const around = LINEAR[albedo[o + left * 4]] + LINEAR[albedo[o + right * 4]] + LINEAR[albedo[o + up * 4]] + LINEAR[albedo[o + down * 4]];
        c[k] = Math.max(0, LINEAR[albedo[o]] * 1.4 - around * 0.1);
      }
      const grey = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
      const tall = step(0.35, 0.82, heights.data[((j / coarse) | 0) * heights.width + ((x / coarse) | 0)]);
      const tame = 0.052 + 0.34 * Math.max(grey, 0) ** 0.86;
      for (let k = 0; k < 3; k++) {
        if (tones.light) {
          const v = Math.max(0, mix(grey, c[k], 0.7));
          c[k] = mix(mix(v * 1.12, high[k], 0.34), high[k] * 1.1, tall * 0.25);
          continue;
        }
        // De noche es un atlas, no una foto: la foto pone el matiz y la textura; la tinta, la luz. Los
        // bosques suben y los desiertos bajan, para que un nombre blanco se lea igual sobre los dos.
        const ink = mix(mix(low[k], mid[k], step(0.02, 0.3, grey)), high[k], Math.max(tall, step(0.3, 0.75, grey) * 0.6));
        const photo = Math.max(0, mix(grey, c[k], 0.46)) * (tame / Math.max(grey, 0.004));
        c[k] = mix(ink * (0.6 + 0.62 * (tame / 0.2)), photo, 0.42);
      }
      // Los polos y los glaciares no deben robar el foco.
      const snow = tones.light ? 1 : mix(1, 0.52, step(0.42, 0.85, c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722));
      for (let k = 0; k < 3; k++) data8[i * 4 + k] = out(c[k] * snow * 1.12);
      data8[i * 4 + 3] = cover[i];
    }
    if (j % 64 === 63) yield;
  }
  // La orilla se extiende unas casillas mar adentro.
  let edge: number[] = [];
  const around = (i: number) => {
    const x = i % width;
    return [x ? i - 1 : i + width - 1, x < width - 1 ? i + 1 : i - width + 1, i >= width ? i - width : i, i + width < width * height ? i + width : i];
  };
  for (let j = 0, i = 0; j < height; j++) {
    for (let x = 0; x < width; x++, i++) {
      if (!solid[i] && (solid[x ? i - 1 : i + width - 1] || solid[x < width - 1 ? i + 1 : i - width + 1] || solid[i - width] || solid[i + width])) edge.push(i);
    }
    if (j % 128 === 127) yield;
  }
  for (let pass = 0; pass < 6; pass++) {
    const next: number[] = [];
    const done: number[] = [];
    for (const i of edge) {
      if (solid[i]) continue;
      let n = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (const o of around(i)) {
        if (!solid[o]) continue;
        n++;
        r += data8[o * 4];
        g += data8[o * 4 + 1];
        b += data8[o * 4 + 2];
      }
      data8.set([r / n, g / n, b / n, cover[i]], i * 4);
      done.push(i);
    }
    for (const i of done) solid[i] = 1;
    for (const i of done) for (const o of around(i)) if (!solid[o]) next.push(o);
    edge = next;
    yield;
  }
  return yield* split(data8, solid, width, height);
}

const luma = (r: number, g: number, b: number) => r * 0.299 + g * 0.587 + b * 0.114;

/** Separa el detalle (luminancia) del color, que se promedia de cuatro en cuatro casillas por lado. */
function* split(rgba: Uint8Array, solid: Uint8Array, width: number, height: number): Generator<void, Land> {
  const tone = new Uint8Array(width * height);
  const [across, down] = [width / 4, height / 4];
  const sum = new Float32Array(across * down * 4);
  for (let j = 0, i = 0; j < height; j++) {
    for (let x = 0; x < width; x++, i++) {
      tone[i] = luma(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) + 0.5;
      if (!solid[i]) continue;
      const to = ((j >> 2) * across + (x >> 2)) * 4;
      sum[to] += rgba[i * 4];
      sum[to + 1] += rgba[i * 4 + 1];
      sum[to + 2] += rgba[i * 4 + 2];
      sum[to + 3]++;
    }
    if (j % 128 === 127) yield;
  }
  // Los bloques sin tierra toman el color de sus vecinos, para que la orilla no se apague.
  for (let pass = 0; pass < 2; pass++) {
    const before = sum.slice();
    for (let i = 0; i < across * down; i++) {
      if (before[i * 4 + 3]) continue;
      const x = i % across;
      const left = x ? i - 1 : i + across - 1;
      const right = x < across - 1 ? i + 1 : i - across + 1;
      for (const o of [left, right, i - across, i + across]) {
        if (before[o * 4 + 3] > 0) for (let k = 0; k < 4; k++) sum[i * 4 + k] += before[o * 4 + k];
      }
    }
  }
  const tint = new Uint8Array(across * down * 4);
  for (let i = 0; i < across * down; i++) {
    const n = sum[i * 4 + 3];
    for (let k = 0; k < 3; k++) tint[i * 4 + k] = n ? sum[i * 4 + k] / n + 0.5 : 0;
    tint[i * 4 + 3] = 255;
  }
  return { tone, tint };
}

/** Color del mar de día. La foto contiene batimetría: conserva sus bancos y
 * dorsales, con un refuerzo discreto en la orilla. Alfa guarda la proximidad a tierra. */
export function* bakeSea({ data: albedo, cover, width }: Photo, coast: Grid, tones: Tones): Generator<void, Uint8Array<ArrayBuffer>> {
  const { width: w, height: h } = coast;
  const scale = width / w;
  const sea = new Uint8Array(w * h * 4);
  const lit = linear(tones.seaLit);
  const shelf = linear(tones.shelf);
  for (let j = 0, i = 0; j < h; j++) {
    for (let x = 0; x < w; x++, i++) {
      // Promedia la superficie de la casilla sin arrastrar los colores de tierra.
      let bathy = 0;
      let wet = 0;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const from = (j * scale + sy) * width + x * scale + sx;
          if (cover[from] >= 160) continue;
          const o = from * 4;
          bathy += LINEAR[albedo[o]] * 0.16 + LINEAR[albedo[o + 1]] * 0.52 + LINEAR[albedo[o + 2]] * 0.32;
          wet++;
        }
      }
      bathy = wet ? bathy / wet : 0.075;
      const far = coast.data[i];
      const basin = step(0.002, 0.05, bathy);
      const bank = step(0.035, 0.17, bathy);
      const coastLight = Math.exp(-far / 0.012);
      const shallow = Math.min(0.85, bank * 0.62 + coastLight * (0.16 + 0.18 * bank));
      // La paleta se conserva en sRGB, mezclando sus tonos en luz lineal.
      const exposure = tones.light ? mix(0.68, 1.06, basin) : mix(0.68, 1.5, basin);
      for (let k = 0; k < 3; k++) {
        const v = mix(lit[k] * exposure, shelf[k], shallow);
        sea[i * 4 + k] = Math.round(Math.min(1, v) ** (1 / 2.2) * 255);
      }
      sea[i * 4 + 3] = Math.round(Math.exp(-far / 0.006) * 255);
    }
    if (j % 48 === 47) yield;
  }
  return sea;
}

/** Pendiente guardada en un byte, con más finura cerca de lo llano. */
export const packSlope = (s: number) => Math.round(127.5 + 127.5 * Math.sign(s) * Math.sqrt(Math.min(1, Math.abs(s) / 32)));

/** Relieve: altura, pendiente al este y al norte, y sombra de los valles (1 = 204). */
export function* bakeTerrain({ width, height, data }: Grid): Generator<void, Uint8Array<ArrayBuffer>> {
  const terrain = new Uint8Array(width * height * 4);
  const step = Math.PI / height;
  for (let j = 0, i = 0; j < height; j++) {
    const up = j ? -width : 0;
    const down = j < height - 1 ? width : 0;
    const far = (n: number) => (Math.max(0, Math.min(height - 1, j + n)) - j) * width;
    const [above, below] = [far(-3), far(3)];
    // Hacia los polos las casillas se estrechan.
    const eastward = 1 / (8 * step * Math.max(0.12, Math.cos(Math.PI / 2 - (j + 0.5) * step)));
    const northward = 1 / (8 * step);
    for (let x = 0; x < width; x++, i++) {
      const left = x ? -1 : width - 1;
      const right = x < width - 1 ? 1 : 1 - width;
      // Sobel: suaviza en la otra dirección y las laderas no salen a escalones.
      const nw = data[i + up + left];
      const ne = data[i + up + right];
      const sw = data[i + down + left];
      const se = data[i + down + right];
      const east = (ne + 2 * data[i + right] + se - nw - 2 * data[i + left] - sw) * eastward;
      const north = (nw + 2 * data[i + up] + ne - sw - 2 * data[i + down] - se) * northward;
      const around = (data[i + (x < width - 3 ? 3 : 3 - width)] + data[i + (x >= 3 ? -3 : width - 3)] + data[i + above] + data[i + below]) / 4;
      const shade = Math.max(0.78, 1 - Math.max(0, around - data[i]) * 1.6) + Math.min(0.16, Math.max(0, data[i] - around) * 1.8);
      terrain[i * 4] = data[i] * 255 + 0.5;
      terrain[i * 4 + 1] = packSlope(east);
      terrain[i * 4 + 2] = packSlope(north);
      terrain[i * 4 + 3] = shade * 204 + 0.5;
    }
    if (j % 64 === 63) yield;
  }
  return terrain;
}
