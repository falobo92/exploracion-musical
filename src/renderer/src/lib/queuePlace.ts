import type { Track } from '@shared/types';
import { bridge } from '@/platform/bridge';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { findMissing, lacksCountry } from './missing';
import { originKey, originPatch, rememberOrigins, withOrigins, type Origin } from './origins';
import { upNext } from './playback';

/**
 * De dónde es lo que suena y lo que sigue. La radio de YouTube Music no trae el país de nadie: sin él no hay
 * lugar que marcar en el globo ni avión que vuele hasta allí. Solo catálogos: esto nunca gasta tokens.
 */
const asked = new Set<string>();
let working = false;

function publish(found: ReadonlyMap<string, Origin>): void {
  const patchesFor = (tracks: Track[]) => {
    const patches = new Map<string, Partial<Track>>();
    for (const t of tracks) {
      const origin = lacksCountry(t) ? found.get(originKey(t)) : undefined;
      if (origin) patches.set(t.id, originPatch(origin));
    }
    return patches;
  };
  const queued = patchesFor(usePlayer.getState().queue);
  if (queued.size) usePlayer.getState().patchTracks(queued);
  const listed = patchesFor(useExplore.getState().results);
  if (listed.size) useExplore.getState().patchTracks(listed);
}

const placeless = (): Track[] => {
  const player = usePlayer.getState();
  const cache = useLibrary.getState().artistCountry;
  return [player.current(), upNext(player, false).track].filter((t): t is Track => Boolean(t && lacksCountry(t) && !countryOfTrack(t, cache) && !asked.has(originKey(t))));
};

export async function locateQueue(): Promise<void> {
  // Lo que ya se averiguó otra vez no se vuelve a preguntar.
  const { queue, patchTracks } = usePlayer.getState();
  const known = withOrigins(queue);
  const patches = new Map(known.flatMap((t, i) => (t === queue[i] ? [] : [[t.id, t] as const])));
  if (patches.size) patchTracks(patches);
  if (working) return;
  working = true;
  try {
    // Primero la que suena. Si entretanto cambió la canción, sigue con la nueva.
    for (let track = placeless()[0]; track; track = placeless()[0]) {
      const key = originKey(track);
      asked.add(key);
      const { found, incomplete } = await findMissing([track], { bridge, ai: false, onFound: publish });
      if (found.size) rememberOrigins(found);
      // Un catálogo no contestó: se le vuelve a preguntar la próxima vez que suene, no en bucle.
      else if (incomplete) window.setTimeout(() => asked.delete(key), 120_000);
    }
  } catch {
    // Sin lugar la música sigue igual.
  } finally {
    working = false;
  }
}

/** Atiende cada cambio de canción. */
export function followQueue(): () => void {
  let last = '';
  const look = () => {
    const player = usePlayer.getState();
    const now = `${player.current()?.id ?? ''}|${upNext(player, false).track?.id ?? ''}`;
    if (now === last) return;
    last = now;
    if (now !== '|') void locateQueue();
  };
  look();
  return usePlayer.subscribe(look);
}
