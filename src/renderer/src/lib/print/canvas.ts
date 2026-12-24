export function sheet(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w);
  canvas.height = Math.ceil(h);
  const c = canvas.getContext('2d');
  if (!c) throw new Error('No pude preparar la imagen.');
  c.imageSmoothingQuality = 'high';
  return [canvas, c];
}

/** Safari cuenta los lienzos por su tamaño y tarda en soltarlos: el que ya no sirve se encoge. */
export function drop(canvas: HTMLCanvasElement): void {
  canvas.width = canvas.height = 0;
}
