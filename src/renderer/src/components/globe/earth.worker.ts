import { buildEarth, type EarthJob, type Run } from './earth';

/** En su propio hilo no hay a quién congelar: se calcula de corrido. */
const straight: Run = async (work) => {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
};

self.onmessage = async ({ data }: MessageEvent<EarthJob>) => {
  const earth = await buildEarth(data, straight);
  const { grid, terrain, land, sea, cover, coast } = earth;
  // Se entregan, no se copian: son 30 MB. En cambio de tema `grid` y `terrain` ya viven en el hilo principal.
  const transfers: Transferable[] = [land.tone.buffer, land.tint.buffer, sea.data.buffer];
  if (!data.base) transfers.push(grid.data.buffer, terrain.buffer);
  if (cover) transfers.push(cover.buffer);
  if (coast) transfers.push(coast.data.buffer);
  self.postMessage(earth, { transfer: transfers });
};
