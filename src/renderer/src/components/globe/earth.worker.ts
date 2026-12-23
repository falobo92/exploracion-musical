import { buildEarth, type EarthJob, type Run } from './earth';

/** En su propio hilo no hay a quién congelar: se calcula de corrido. */
const straight: Run = async (work) => {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
};

self.onmessage = async ({ data }: MessageEvent<EarthJob>) => {
  const earth = await buildEarth(data, straight);
  const { grid, terrain, land, sea } = earth;
  // Se entregan, no se copian: son 30 MB.
  self.postMessage(earth, { transfer: [grid.data.buffer, terrain.buffer, land.tone.buffer, land.tint.buffer, sea.data.buffer] });
};
