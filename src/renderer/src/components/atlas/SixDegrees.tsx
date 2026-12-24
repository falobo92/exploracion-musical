import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUpDown, Play, Shuffle } from '@/components/icons';
import { countryByCode } from '@/data/countries';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { plural } from '@/lib/format';
import { findAll, songOf, type Found } from '@/lib/sceneSongs';
import { placeById } from '@/lib/worldGeometry';
import { BRIDGE_COUNTRIES, findMusicalBridge } from '@/lib/sixDegrees';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useKept } from '@/stores/labMemory';
import { useUi } from '@/stores/ui';
import { Button, Combobox, Flag, IconButton, Spinner } from '../ui';
import { Board } from './Board';
import { LabNote, Mark, RowArt, useTrackGoing } from './Lab';

const OPTIONS = BRIDGE_COUNTRIES.map((c) => ({ value: c.code, label: c.name, group: undefined }));
const KNOWN = new Set(BRIDGE_COUNTRIES.map((c) => c.code));
const other = (than: string) => {
  const from = countryByCode(than);
  // Lejos: la gracia es cruzar medio mundo.
  const far = BRIDGE_COUNTRIES.filter((c) => c.code !== than && c.continent !== from?.continent);
  return far[Math.floor(Math.random() * far.length)].code;
};

/** Coseno de 130°: dos paradas más separadas quedan al filo del globo o detrás. */
const FACE = -0.64;
const NONE: Array<Found | 'none' | undefined> = [];

/** De dónde se sale: del país de lo que suena o, sin música, de Chile. */
function home(): string {
  const track = usePlayer.getState().current();
  const code = track && !track.countryUnchecked ? countryOfTrack(track, useLibrary.getState().artistCountry) : undefined;
  return code && KNOWN.has(code) ? code : 'CL';
}

/** Dos países y la cadena de escenas que los une, con una canción de verdad en cada parada. */
export function SixDegrees({ from, to }: { from?: string; to?: string }) {
  const [ends, setEnds] = useKept('sixDegrees:ends', () => {
    const start = from && KNOWN.has(from) ? from : home();
    return { from: start, to: to && KNOWN.has(to) && to !== start ? to : other(start) };
  });
  const trip = useMemo(() => findMusicalBridge(ends.from, ends.to), [ends]);
  const stops = useMemo(() => trip?.stops ?? [], [trip]);
  // De qué viaje son: al volver al modo, lo que ya se encontró no se busca otra vez.
  const trail = `${ends.from}|${ends.to}`;
  const [kept, setKept] = useKept<{ of: string; songs: Array<Found | 'none' | undefined> }>('sixDegrees:songs', { of: '', songs: [] });
  const songs = kept.of === trail ? kept.songs : NONE;
  const [waiting, setWaiting] = useState(false);
  const [round, setRound] = useState(0);
  const going = useTrackGoing();
  const mobile = useIsMobile();
  const label = `De ${countryByCode(ends.from)?.name} a ${countryByCode(ends.to)?.name}`;

  useEffect(() => {
    let alive = true;
    setWaiting(false);
    let had: Array<Found | 'none' | undefined> = [];
    setKept((was) => {
      had = was.of === trail && !round ? was.songs : [];
      return { of: trail, songs: stops.map((_, i) => had[i]) };
    });
    const put = (at: number, value: Found | 'none') => setKept((was) => (was.of === trail ? { of: trail, songs: was.songs.map((x, i) => (i === at ? value : x)) } : was));
    void findAll(stops, async (stop, at) => {
      const known = had[at];
      if (typeof known === 'object') return known;
      const found = await songOf({ code: stop.code, style: stop.scene.label }, { elsewhere: true });
      if (!found && alive) put(at, 'none');
      return found;
    }, (found, at) => put(at, found), () => alive);
    return () => { alive = false; };
  }, [stops, trail, round, setKept]);

  const ready = songs.filter((s): s is Found => typeof s === 'object');
  const settled = songs.length === stops.length && songs.every((s) => s !== undefined);
  const current = stops.findIndex((_, i) => typeof songs[i] === 'object' && going((songs[i] as Found).track.id));
  useEffect(() => {
    // La ruta entera, si cabe en la cara que se ve. Una que da media vuelta al mundo se mira por la parada que suena.
    const points = stops.flatMap((s) => { const place = placeById(s.code); return place ? [place.at] : []; });
    const wide = points.some((a) => points.some((b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < FACE));
    useUi.getState().setLabMap({ route: stops.map((s) => s.code), look: wide ? stops[Math.max(0, current)].code : undefined });
  }, [stops, current]);

  const tap = useUi((s) => s.labTap);
  // El toque de antes de salir no vuelve a elegir al regresar.
  const seen = useRef(tap);
  useEffect(() => {
    if (tap === seen.current) return;
    seen.current = tap;
    if (tap && KNOWN.has(tap.code)) setEnds((was) => (tap.code === was.from ? was : { ...was, to: tap.code }));
  }, [tap, setEnds]);

  // Suena en orden, así que espera a que estén todas: son dos o tres segundos.
  const start = (at = 0) => usePlayer.getState().playList(ready.map((s) => s.track), at, label);
  useEffect(() => {
    if (!waiting || !settled) return;
    setWaiting(false);
    if (ready.length) start();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- espera a que termine la búsqueda en curso.
  }, [waiting, settled]);

  const pick = (end: 'from' | 'to') => (
    <Combobox inline value={ends[end]} options={OPTIONS} emptyLabel={null} placeholder="un país" label={end === 'from' ? 'Desde' : 'Hasta'} searchPlaceholder="Buscar un país…"
      onChange={(code) => setEnds((was) => ({ ...was, [end]: code, ...(code === was[end === 'from' ? 'to' : 'from'] ? { [end === 'from' ? 'to' : 'from']: was[end] } : {}) }))} />
  );
  const sentence = <p className="phrase min-w-0 flex-1">De {pick('from')} a {pick('to')}{trip && <span className="num max-md:hidden"> en {plural(trip.steps, 'paso', 'pasos')}</span>}</p>;
  const turn = <IconButton size={mobile ? 'lg' : undefined} label="Darle la vuelta" onClick={() => setEnds({ from: ends.to, to: ends.from })}><ArrowUpDown size={16} /></IconButton>;
  const buttons = (
    <>
      <Button icon={<Shuffle size={15} aria-hidden />} onClick={() => setEnds({ from: ends.from, to: other(ends.from) })}>Otro destino</Button>
      <Button variant="primary" disabled={waiting || (settled && !ready.length)} icon={waiting ? <Spinner size={15} /> : <Play size={15} aria-hidden className="fill-current" />} onClick={() => (settled ? start() : setWaiting(true))}>{waiting ? 'Buscando las canciones' : 'Escuchar el viaje'}</Button>
    </>
  );
  const songLine = (song: Found | 'none' | undefined, wanted: string) => (typeof song === 'object' ? `${song.want.style === wanted ? '' : `En su lugar, ${song.want.style}: `}${song.track.title}, de ${song.track.artist}` : song === 'none' ? 'No apareció ninguna canción: se pasa de largo' : 'Buscando una canción');
  const mark = (i: number) => {
    const found = typeof songs[i] === 'object' ? (songs[i] as Found) : undefined;
    const state = going(found?.track.id);
    return <Mark going={state ?? (songs[i] === undefined ? 'loading' : undefined)} on={Boolean(state)} disabled={!found} label={`${state === 'playing' ? 'Pausar' : 'Escuchar'} ${stops[i].name}`} onClick={() => found && (state ? usePlayer.getState().toggle() : start(ready.indexOf(found)))} />;
  };
  const why = (stop: (typeof stops)[number]) => stop.reason && `${stop.reason}${stop.via ? `, por ${stop.via}` : ''}`;
  return (
    <Board title="Seis grados musicales" lead="Dos países lejanos y las escenas que los unen. Toca el globo para cambiar el destino.">
      {mobile ? (
        <>
          <div className="mt-6 flex items-center gap-2">{sentence}{turn}</div>
          <div className="mt-4 flex flex-wrap-reverse items-center gap-2">{buttons}</div>
        </>
      ) : <div className="trip-head">{sentence}{turn}{buttons}</div>}
      {!trip && <LabNote>No encontré un camino entre esos dos países. Prueba con otro destino.</LabNote>}
      {trip && (mobile ? (
        <ol className="stops">{stops.map((stop, i) => {
          const song = songs[i];
          return (
            <li key={`${stop.code}:${i}`} className="stop" data-on={current === i || undefined}>
              {stop.reason && <p className="stop-link">{why(stop)}</p>}
              <div className="stop-body">
                <span className="stop-mark num" aria-hidden>{i + 1}</span>
                <div className="flex items-center gap-3.5 pb-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2.5 text-lead font-semibold tracking-[-0.02em] text-ink"><Flag code={stop.code} height={14} />{stop.name}</p>
                    <p className="mt-0.5 text-label text-ink-2">{stop.scene.label}</p>
                    <p className="mt-0.5 text-label text-ink-3">{songLine(song, stop.scene.label)}</p>
                  </div>
                  {typeof song === 'object' && <RowArt src={song.song.art} name={song.track.artist} />}
                  {mark(i)}
                </div>
              </div>
            </li>
          );
        })}</ol>
      ) : (
        // La misma ruta que dibuja el globo, de izquierda a derecha.
        <ol className="trip">{stops.map((stop, i) => {
          const song = songs[i];
          const next = stops[i + 1];
          return (
            <li key={`${stop.code}:${i}`} data-on={current === i || undefined}>
              {typeof song === 'object' && stops.length < 6 && <span className="trip-art"><RowArt src={song.song.art} name={song.track.artist} /></span>}
              <div className="trip-text">
                <p className="trip-name text-body font-semibold text-ink"><Flag code={stop.code} height={12} className="mr-2 inline-block" />{stop.name}</p>
                <p className="text-label text-ink-2" title={songLine(song, stop.scene.label)}>{typeof song === 'object' ? song.want.style : stop.scene.label}{song === 'none' && <span className="text-ink-3"> · sin canción</span>}</p>
              </div>
              {song !== 'none' && mark(i)}
              {next && <span className="trip-arrow" title={why(next)}><ArrowRight size={15} aria-hidden /><span className="sr-only">{why(next)}</span></span>}
            </li>
          );
        })}</ol>
      ))}
      {settled && stops.length > 0 && !ready.length && <LabNote action="Reintentar" onAction={() => setRound((n) => n + 1)}>No pude encontrar canciones para este viaje. Puede ser la conexión.</LabNote>}
    </Board>
  );
}
