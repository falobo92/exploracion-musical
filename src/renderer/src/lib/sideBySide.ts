import { normalize } from '@shared/text';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { sceneNote } from '@/data/sceneNotes';

/**
 * Comparador «Lado A / Lado B»: enfrenta dos escenas o países afines y arma una cola intercalada
 * sin repetir artista seguido para escuchar el diálogo directo entre ambos lugares.
 */

export interface SideChoice {
  countryCode: string;
  scene?: string;
}

export interface SideBySidePreset {
  id: string;
  title: string;
  subtitle: string;
  decade?: string;
  sideA: SideChoice;
  sideB: SideChoice;
}

export interface InterleavedTrack {
  track: Track;
  side: 'A' | 'B';
}

export const SIDE_BY_SIDE_PRESETS: SideBySidePreset[] = [
  {
    id: 'psicodelia-70s',
    title: 'Psicodelia',
    subtitle: 'Años setenta: guitarras con eco, fuzz y melodías locales cruzando los Andes y Anatolia.',
    decade: '1970',
    sideA: { countryCode: 'PE', scene: 'Cumbia amazónica' },
    sideB: { countryCode: 'TR', scene: 'Saz psicodélico' },
  },
  {
    id: 'funk-70s',
    title: 'Funk africano',
    subtitle: 'Años setenta: vientos hipnóticos, bases largas y órganos eléctricos de dos capitales africanas.',
    decade: '1970',
    sideA: { countryCode: 'NG', scene: 'Afrobeat' },
    sideB: { countryCode: 'ET', scene: 'Ethio-jazz' },
  },
  {
    id: 'post-punk-80s',
    title: 'Post-punk',
    subtitle: 'Años ochenta: bajos secos, baterías mecánicas y guitarras tensas en ambos hemisferios.',
    decade: '1980',
    sideA: { countryCode: 'CL', scene: 'Post-punk chileno' },
    sideB: { countryCode: 'GB', scene: 'Post-punk' },
  },
  {
    id: 'cumbia-andina-caribe',
    title: 'Cumbia',
    subtitle: 'Del origen caribeño de acordeón y tambor a la guitarra eléctrica costeña y amazónica.',
    sideA: { countryCode: 'CO', scene: 'Cumbia colombiana' },
    sideB: { countryCode: 'PE', scene: 'Chicha' },
  },
];

const leadArtistKey = (track: Track): string => normalize(track.artist.split(/[,;&/]/)[0] ?? track.artist).trim();

/**
 * Alterna canciones del Lado A y del Lado B evitando repetir el mismo artista de forma consecutiva
 * siempre que quede otra opción disponible. Conserva de qué lado viene cada canción.
 */
export function interleaveSides(a: Track[], b: Track[]): InterleavedTrack[] {
  const seenIds = new Set<string>();
  const clean = (tracks: Track[]) =>
    tracks.filter((t) => {
      if (seenIds.has(t.id)) return false;
      seenIds.add(t.id);
      return true;
    });

  const queues: Record<'A' | 'B', Track[]> = {
    A: clean(a),
    B: clean(b),
  };

  const result: InterleavedTrack[] = [];
  let lastArtist = '';
  let nextSide: 'A' | 'B' = 'A';

  const takeFrom = (side: 'A' | 'B', avoidArtist: string): Track | undefined => {
    const queue = queues[side];
    if (!queue.length) return undefined;
    const idx = avoidArtist ? queue.findIndex((t) => leadArtistKey(t) !== avoidArtist) : 0;
    if (idx < 0) return undefined;
    return queue.splice(idx, 1)[0];
  };

  while (queues.A.length || queues.B.length) {
    const otherSide: 'A' | 'B' = nextSide === 'A' ? 'B' : 'A';
    let chosenSide: 'A' | 'B' = nextSide;
    let picked = takeFrom(nextSide, lastArtist);

    if (!picked) {
      picked = takeFrom(otherSide, lastArtist);
      if (picked) chosenSide = otherSide;
    }
    if (!picked) {
      // Si solo quedan pistas del mismo artista, las agregamos para no perder canciones.
      picked = takeFrom(nextSide, '');
      chosenSide = nextSide;
    }
    if (!picked) {
      picked = takeFrom(otherSide, '');
      chosenSide = otherSide;
    }
    if (!picked) break;

    result.push({ track: picked, side: chosenSide });
    lastArtist = leadArtistKey(picked);
    nextSide = chosenSide === 'A' ? 'B' : 'A';
  }

  return result;
}

/** Nota curada y verificada para mostrar junto a cada lado. */
export function sideInfo(side: SideChoice): { countryName: string; sceneLabel?: string; note?: string; sourceUrl?: string } {
  const countryName = countryByCode(side.countryCode)?.name ?? side.countryCode;
  const curated = side.scene ? sceneNote(side.countryCode, side.scene) : undefined;
  return {
    countryName,
    sceneLabel: side.scene,
    note: curated?.line,
    sourceUrl: curated?.url,
  };
}
