import { useMemo, type ReactNode } from 'react';
import { cityName } from '@shared/cities';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { gather, type Stop } from '@/lib/covers';
import { cx } from '@/lib/cx';
import { plural } from '@/lib/format';
import { playFrom } from '@/lib/go';
import { splitTitle } from '@/lib/title';
import { placeById } from '@/lib/worldGeometry';
import type { CityOf } from '@/hooks/useSpots';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { useUi } from '@/stores/ui';
import { cityKey } from '../globe/cities';
import type { Inset, Pin } from '../globe/Globe';
import { FONT, widthOf } from '../globe/labels';
import { Stack } from '../globe/Stack';
import { Artwork, SleevePrint } from '../ui';

/** Recortado aquí y no en CSS: en el iPhone, un nombre con puntos suspensivos llegó a salir en blanco. */
export function fit(text: string, width: number, font: string): string {
  if (widthOf(text, font) <= width) return text;
  let end = text.length;
  while (end > 1 && widthOf(`${text.slice(0, end).trimEnd()}…`, font) > width) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

const Cover = ({ track, size }: { track: Track; size?: 'pin' }) => (
  <Artwork size={size} src={track.thumbnail} videoId={track.videoId} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} />
);

/** De dónde viene cada canción, en el orden de la lista: su ciudad si consta y, si no, su país. */
export function useStops(order: Track[], cityOf: CityOf, region?: { id: string; country: string }): { stops: Stop[]; unplaced: Track[] } {
  const cache = useLibrary((s) => s.artistCountry);
  return useMemo(() => {
    const stops = new Map<string, Stop>();
    const unplaced: Track[] = [];
    for (const track of order) {
      const code = countryOfTrack(track, cache);
      const place = placeById(region && region.country === code ? region.id : code);
      if (!place) {
        // Un país sin sitio en el globo tampoco puede perderse de vista.
        unplaced.push(track);
        continue;
      }
      const city = cityOf(track);
      const id = city ? cityKey(city) : place.id;
      const stop = stops.get(id) ?? { id, name: city ? cityName(city.name)! : place.name, place: place.id, at: city?.at ?? place.at, tracks: [] };
      stop.tracks.push(track);
      stops.set(id, stop);
    }
    return { stops: [...stops.values()], unplaced };
  }, [order, cityOf, region, cache]);
}

const NAME = `600 13px ${FONT}`;

/** Cuántos discos se ven grandes; los demás esperan en pequeño hasta que se señalan. */
const LEADS = 12;

/**
 * Cada canción en su sitio y con su carátula.
 * - `full`: escritorio; las primeras grandes y las demás en pequeño. Al tocarla se abre el disco.
 * - `cards`: teléfono con resultados; tocarla trae su tarjeta.
 * - `quiet`: inicio del teléfono; discos chicos y sin nombre, para no competir con el lugar que está al frente.
 */
export function useCoverPins({ stops, order, front, lead, playing, radius, title, style, room, onOpen }: {
  stops: Stop[];
  order: Track[];
  front: string | null;
  /** El destacado de la lista: su pin dice también qué canción es, para que se reconozcan. */
  lead?: string;
  playing?: string;
  radius: number;
  title: string;
  style: 'full' | 'cards' | 'quiet';
  /** Lo que tapan los paneles: una pila se despliega en lo que queda. */
  room: Inset;
  onOpen: (track: Track) => void;
}): Pin[] {
  return useMemo(() => {
  const gathered = gather(stops, radius, front ?? lead, style === 'full' ? 70 : 50);
  const behind = (key: string) => gathered.find((s) => `cover:${s.id}` === key)?.tracks ?? [];
  return gathered.map((stop, i): Pin => {
    const at = stop.tracks.findIndex((t) => t.id === front);
    const chosen = at >= 0;
    const sounding = stop.tracks.find((t) => t.id === playing);
    const face = stop.tracks[at] ?? sounding ?? stop.tracks.find((t) => t.id === lead) ?? stop.tracks[0];
    const next = chosen ? stop.tracks[(at + 1) % stop.tracks.length] : face;
    const many = stop.tracks.length > 1;
    const country = countryByCode(stop.place)?.name;
    const where = country && country !== stop.name ? `${stop.name}, ${country}` : stop.name;
    const song = splitTitle(next.title)[0];
    const piled = (pin: ReactNode) => (style === 'full' ? <Stack tracks={stop.tracks} behind={behind} front={front} playing={playing} room={room} onOpen={onOpen}>{pin}</Stack> : pin);

    if (style !== 'cards') {
      const small = style === 'quiet' || (!chosen && !sounding && i >= LEADS);
      const size = style === 'quiet' ? (chosen ? 58 : 44) : small ? 38 : chosen || face.id === lead ? 76 : 64;
      const label = small ? '' : stop.name;
      const named = Boolean(label && !chosen && face.id === lead);
      const shown = named ? fit(splitTitle(face.title)[0], 170, NAME) : label;
      return {
        key: `cover:${stop.id}`, place: stop.place, at: stop.at, dx: -size / 2, dy: -size / 2, width: size, height: size,
        tag: label ? Math.max(widthOf(shown, NAME), widthOf(label, NAME)) : undefined, tagHeight: named ? 42 : undefined, yields: true, more: style === 'full' && many ? stop.tracks.length - 1 : undefined,
        z: chosen ? 8 : sounding ? 7 : 5 - Math.min(1, i / 60),
        content: piled(
          <button type="button" data-many={many || undefined} className={cx('disc-pin hover:z-10', chosen && 'is-front', sounding && 'is-playing', named && 'is-lead')} onClick={() => onOpen(next)}
            aria-label={named ? `${shown} ${label}, de ${next.artist}. Abrir el disco` : `${label ? `${label}: ` : ''}${song}, de ${next.artist}${label ? '' : `, ${where}`}. ${many ? `Hay ${plural(stop.tracks.length, 'canción', 'canciones')} aquí. ` : ''}Abrir el disco`}>
            <span className="disc-pin-body" style={{ width: size, height: size }}>
              {style === 'full' && <span className="disc-pin-disc" />}
              <span className="disc-pin-face"><Cover track={face} /></span>
            </span>
            {label && <span className="disc-pin-name">{shown}{named && ' '}{named && <span className="block font-normal text-ink-2">{label}</span>}</span>}
            {style === 'full' && <span aria-hidden className="disc-pin-song"><b>{splitTitle(face.title)[0]}</b>{face.artist}{many && <span className="num text-ink-3"> y {stop.tracks.length - 1} más</span>}</span>}
          </button>
        ),
      };
    }

    const size = chosen ? 60 : 44;
    const name = fit(stop.name, 150, NAME);
    const width = Math.max(size, Math.ceil(widthOf(chosen ? name : '', NAME)) + 8);
    const said = next === face && chosen && !many ? `Escuchar o pausar ${splitTitle(face.title)[0]}, de ${face.artist}, ${where}`
      : many ? `${stop.tracks.length} canciones de ${where}. Ver ${song}, de ${next.artist}`
        : `Ver ${song}, de ${next.artist}, ${where}`;
    return {
      key: `cover:${stop.id}`, place: stop.place, at: stop.at, dx: -width / 2, dy: -size / 2, width, height: size + (chosen ? 22 : 0), z: chosen ? 6 : sounding ? 5 : 4 - Math.min(1, i / 60),
      content: (
        <button type="button" className={cx('cover-pin', chosen && 'is-front', sounding && 'is-playing')} aria-label={said}
          onClick={() => (next === face && chosen ? playFrom(face, order, title) : useUi.getState().setCard(next.id))}>
          <span className="cover-face" style={{ width: size, height: size }}><Cover track={face} /></span>
          {many && <span aria-hidden className="num cover-count" data-count={stop.tracks.length - 1} style={{ left: `calc(50% + ${size / 2 - 11}px)` }} />}
          {chosen && <span className="cover-name globe-name">{name}</span>}
        </button>
      ),
    };
  });
  }, [stops, order, front, playing, radius, lead, title, style, room, onOpen]);
}

/** Las que nadie sabe de dónde son también tienen su sitio: junto al mapa, y se recorren igual. */
export function Unplaced({ tracks, front }: { tracks: Track[]; front: string | null }) {
  if (!tracks.length) return null;
  const at = tracks.findIndex((t) => t.id === front);
  const next = tracks[(at + 1) % tracks.length];
  return (
    <button type="button" className={cx('unplaced', at >= 0 && 'is-front')} aria-label={`Sin lugar: ${plural(tracks.length, 'canción', 'canciones')}. Ver ${splitTitle(next.title)[0]}, de ${next.artist}`} onClick={() => useUi.getState().setCard(next.id)}>
      <span className="unplaced-covers" aria-hidden>{[...tracks.slice(Math.max(0, at)), ...tracks.slice(0, Math.max(0, at))].slice(0, 3).map((t) => <i key={t.id}><Cover size="pin" track={t} /></i>)}</span>
      <span>Sin lugar</span><span className="num text-ink-3">{at >= 0 ? `${at + 1} de ${tracks.length}` : tracks.length}</span>
    </button>
  );
}
