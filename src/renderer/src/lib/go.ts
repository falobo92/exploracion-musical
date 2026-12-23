import { regionById, type Region } from '@shared/regions';
import type { Track } from '@shared/types';
import { patchFrom, type PlaceFilter } from '@/lib/placeFilter';
import { byTrust } from '@/lib/trust';
import { explorationRunId, useExplore } from '@/stores/explore';
import { playerSelection, usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';

/** Los caminos del atlas: abrir un lugar, buscar su música o tocar un estilo y que suene. */

/** Abre un país o una región por su identificador en el globo. */
export function openPlaceId(id: string) {
  const region = regionById(id);
  useUi.getState().openPlace(region?.country ?? id, region?.id ?? null);
}

export function exploreCountry(countryCode: string, scene = ''): Promise<void> {
  const store = useExplore.getState();
  return store.run({ text: '', countryCode, scene, decade: '', popularity: store.popularityPinned ? store.criteria.popularity : 'any' });
}

/** Un continente, varios países o «todos menos…». */
export function exploreArea(filter: PlaceFilter): Promise<void> {
  const store = useExplore.getState();
  return store.run({ text: '', ...patchFrom(filter), scene: '', decade: '', popularity: store.popularityPinned ? store.criteria.popularity : 'any' });
}

export function exploreRegion(region: Region, scene = 'música'): Promise<void> {
  const store = useExplore.getState();
  return store.run({ text: `${scene.toLowerCase()} ${region.of}`, countryCode: '', scene: '', decade: '', popularity: store.popularityPinned ? store.criteria.popularity : 'any' });
}

/** Toca una canción de la lista y siguen las demás; si es la que suena, pausa o sigue. */
export function playFrom(track: Track, order: Track[], title: string) {
  const player = usePlayer.getState();
  if (player.current()?.id === track.id) player.toggle();
  else player.playList(order, order.findIndex((t) => t.id === track.id), title);
  useUi.getState().setCard(track.id);
}

/** Con estas ya se puede empezar a escuchar, aunque sigan llegando. */
const ENOUGH = 4;

/** Toca un estilo: lo busca y empieza a sonar en cuanto hay con qué. Si entretanto eliges otra cosa, manda lo tuyo. */
export async function listenTo(place: string | PlaceFilter, style?: string) {
  const region = typeof place === 'string' ? regionById(place) : undefined;
  const player = usePlayer.getState;
  const before = player().current()?.id;
  const wantedBefore = player().wants;
  let selection = playerSelection();
  const run = region ? exploreRegion(region, style) : typeof place === 'string' ? exploreCountry(place, style) : exploreArea(place);
  const runId = explorationRunId();
  const asked = useExplore.getState().criteria;
  let started: string | undefined;
  let lastOrder: Track[] | undefined;
  const update = (s: ReturnType<typeof useExplore.getState>) => {
    if (runId !== explorationRunId() || s.criteria !== asked || playerSelection() !== selection) return;
    if (s.status !== 'running' && s.status !== 'done') return;
    if (!started && (!s.results.length || (s.status === 'running' && s.results.length < ENOUGH))) return;
    if (player().current()?.id !== (started ?? before) || (!started && player().wants !== wantedBefore)) return;

    const order = byTrust(s.results, { ...s.note, popularity: s.criteria.popularity }).flatMap((g) => g.items.map((i) => s.results[i]));
    if (lastOrder && order.length === lastOrder.length && order.every((t, i) => t === lastOrder![i])) return;
    lastOrder = order;
    if (!started) {
      started = order[0].id;
      player().playList(order, 0, s.note?.title ?? style ?? '');
      selection = playerSelection();
    } else {
      // Mientras siga la primera, llegan las siguientes sin cortar lo que suena ni quitar lo añadido a mano.
      player().setUpcoming(order.filter((t) => t.id !== started));
    }
  };
  const stop = useExplore.subscribe((s, previous) => {
    if (s.results !== previous.results || s.note !== previous.note || s.status !== previous.status || s.criteria !== previous.criteria) update(s);
  });
  try {
    update(useExplore.getState());
    await run.catch(() => undefined);
  } finally {
    stop();
  }
}
