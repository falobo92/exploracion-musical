import { create } from 'zustand';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';

/** Por dónde has pasado, para volver atrás y adelante como en un navegador. */

const KEYS = ['view', 'pane', 'mapContinent', 'mapCountry', 'mapRegion', 'mapCity', 'resultPlace', 'lab'] as const;
type Step = Pick<ReturnType<typeof useUi.getState>, (typeof KEYS)[number]>;
const MAX = 60;

const now = (): Step => {
  const s = useUi.getState();
  return Object.fromEntries(KEYS.map((k) => [k, s[k]])) as unknown as Step;
};
const same = (a: Step, b: Step) => KEYS.every((k) => a[k] === b[k]);

export const useTrail = create<{ back: Step[]; ahead: Step[] }>(() => ({ back: [], ahead: [] }));

let here: Step = now();
let waiting = false;

/** Empieza a anotar. Abrir un lugar cambia varias cosas a la vez: se anota una sola vez, al terminar. */
export function startTrail(): () => void {
  here = now();
  return useUi.subscribe(() => {
    if (waiting) return;
    waiting = true;
    queueMicrotask(() => {
      waiting = false;
      const next = now();
      if (same(here, next)) return;
      useTrail.setState({ back: [...useTrail.getState().back, here].slice(-MAX), ahead: [] });
      here = next;
    });
  });
}

function go(step: Step) {
  here = step;
  // Cada modo vuelve a pedirle al globo lo suyo al aparecer.
  useUi.setState(step.lab === useUi.getState().lab ? step : { ...step, labMap: {}, labTap: null });
}
/** Unos resultados que ya no están no son un sitio al que volver. */
const gone = (step: Step) => (step.pane === 'results' && !useExplore.getState().results.length && useExplore.getState().status !== 'running') || same(step, here);

export function goBack(): boolean {
  const { back, ahead } = useTrail.getState();
  const left = [...back];
  let step = left.pop();
  while (step && gone(step)) step = left.pop();
  useTrail.setState({ back: left, ahead: step ? [here, ...ahead] : ahead });
  if (step) go(step);
  return Boolean(step);
}

export function goAhead(): boolean {
  const { back, ahead } = useTrail.getState();
  const left = [...ahead];
  let step = left.shift();
  while (step && gone(step)) step = left.shift();
  useTrail.setState({ back: step ? [...back, here] : back, ahead: left });
  if (step) go(step);
  return Boolean(step);
}
