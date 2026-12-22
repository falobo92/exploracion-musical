/**
 * Las rejillas del globo, sin nada de pantalla: altura del terreno y distancia de cada punto del mar
 * a la costa (para aclarar la plataforma). Equirectangulares, con la primera fila en el polo norte.
 * Los cálculos largos son generadores, para no congelar la interfaz.
 */

export interface Grid {
  width: number;
  height: number;
  data: Float32Array;
}

/** El relieve real va de 0 (mar) a 248. La potencia saca a la vista las sierras bajas. */
export function heightsFrom(pixels: Uint8ClampedArray, width: number, height: number): Grid {
  const curve = Float32Array.from({ length: 256 }, (_, v) => Math.min(1, v / 248) ** 0.72);
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = curve[pixels[i * 4]];
  return { width, height, data };
}

/** Altura en un lugar, interpolada igual que la textura. */
export function heightAt({ width, height, data }: Grid, lat: number, lng: number): number {
  const x = ((lng + 180) / 360) * width - 0.5;
  const y = Math.max(0, Math.min(height - 1.001, ((90 - lat) / 180) * height - 0.5));
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - x0, y - y0];
  const at = (i: number, j: number) => data[j * width + ((i + width) % width)];
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}

/**
 * Distancia (en radianes) de cada casilla a la tierra: barrido 8SSEDT que guarda el desplazamiento
 * hasta la costa más cercana. El ancho de cada fila cuenta según su latitud.
 */
export function* coastDistance(land: Uint8Array, width: number, height: number): Generator<void, Grid> {
  const step = Math.PI / height;
  const size = width * height;
  const dx = new Int16Array(size);
  const dy = new Int16Array(size);
  const best = new Float32Array(size);
  for (let i = 0; i < size; i++) best[i] = land[i] ? 0 : 1e12;
  const squeeze = Float32Array.from({ length: height }, (_, j) => Math.max(0.05, Math.cos(Math.PI / 2 - (j + 0.5) * step)) ** 2);

  const look = (at: number, x: number, y: number, ox: number, oy: number, k: number) => {
    const other = y * width + ((x + width) % width);
    if (best[other] >= 1e12) return;
    const nx = dx[other] + ox;
    const ny = dy[other] + oy;
    const d = nx * nx * k + ny * ny;
    if (d < best[at]) {
      best[at] = d;
      dx[at] = nx;
      dy[at] = ny;
    }
  };
  // Se empieza y se termina pasado el borde: la distancia da la vuelta al mundo.
  const spill = width >> 3;
  for (const forward of [true, false, true, false]) {
    const sy = forward ? 1 : -1;
    for (let r = 0; r < height; r++) {
      const y = forward ? r : height - 1 - r;
      const k = squeeze[y];
      const py = y - sy;
      for (let c = -spill; c < width + spill; c++) {
        const x = ((forward ? c : width - 1 - c) + width) % width;
        const at = y * width + x;
        if (!best[at]) continue;
        look(at, x - sy, y, sy, 0, k);
        if (py < 0 || py >= height) continue;
        look(at, x, py, 0, sy, k);
        look(at, x - sy, py, sy, sy, k);
        look(at, x + sy, py, -sy, sy, k);
      }
      for (let c = 0; c < width; c++) {
        const x = forward ? width - 1 - c : c;
        const at = y * width + x;
        if (best[at]) look(at, x + sy, y, -sy, 0, k);
      }
      if (r % 48 === 47) yield;
    }
  }
  const data = new Float32Array(size);
  for (let i = 0; i < size; i++) data[i] = Math.min(1, Math.sqrt(best[i]) * step);
  return { width, height, data };
}
