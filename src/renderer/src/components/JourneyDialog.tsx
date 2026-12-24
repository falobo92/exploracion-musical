import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Play } from '@/components/icons';
import type { Track } from '@shared/types';
import { cityName } from '@shared/cities';
import { countryByCode } from '@/data/countries';
import { downloadText, EXPORT_MIME, exportFilename, exportTracks } from '@/lib/export';
import { plural } from '@/lib/format';
import { journeyLabel, planJourney } from '@/lib/journey';
import { useOrigins } from '@/lib/knowOrigins';
import { planSmoothJourney } from '@/lib/smoothJourney';
import { placeById } from '@/lib/worldGeometry';
import { useCities, useCityOf } from '@/hooks/useSpots';
import { bridge, errorMessage } from '@/platform/bridge';
import { artistKey, countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { Artwork, Button, SleevePrint, Spinner } from './ui';

const distance = (km: number) => journeyLabel({ km, countries: [] });

/** Cada cuánto, como mucho, se rehace la ruta mientras siguen llegando orígenes. */
const REDRAW_MS = 4000;

/** Lo último, agrupado mientras haya trabajo en marcha: el primer cambio entra enseguida y el final también. */
function useGrouped<T>(value: T, busy: boolean): T {
  const [held, setHeld] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      last.current = busy ? Date.now() : 0;
      setHeld(value);
    }, busy ? Math.max(0, last.current + REDRAW_MS - Date.now()) : 0);
    return () => clearTimeout(timer);
  }, [value, busy]);
  // El primero no espera: hasta entonces no hay ruta que proteger.
  return busy && last.current ? held : value;
}

/** La lista, puesta en orden de viaje: por dónde se pasa, cuánto se recorre y dos formas de hacerlo. */
export function JourneyDialog({ title, tracks }: { title: string; tracks: Track[] }) {
  useCities(true);
  const latest = useLibrary((s) => s.artistCountry);
  const { keys } = useOrigins(tracks);
  const now = useMemo(() => ({ cache: latest, keys }), [latest, keys]);
  const { cache, keys: finding } = useGrouped(now, tracks.some((t) => keys.has(artistKey(t.artist))));
  const cityOf = useCityOf(tracks);
  const playing = usePlayer((s) => s.queue[s.index]?.id);
  const [mode, setMode] = useState<'shortest' | 'smooth'>('shortest');
  const { journey, stops, pointOf, smoothMeta } = useMemo(() => {
    const countryOf = (t: Track) => countryOfTrack(t, cache);
    // Un país sin confirmar no se dibuja como si constara: va al final, con las que no tienen lugar.
    const pointOf = (t: Track) => (t.countryUnchecked ? undefined : cityOf(t)?.at ?? placeById(countryOf(t))?.at);
    const smooth = mode === 'smooth' ? planSmoothJourney(tracks, pointOf, { startId: playing, countryOf }) : null;
    const journey = smooth ?? planJourney(tracks, pointOf, { startId: playing, countryOf });
    const legs = new Map(journey.legs.map((leg) => [leg.to.id, leg.km]));
    const stops: Array<{ key: string; name: string; km?: number; tracks: Track[] }> = [];
    for (const track of journey.tracks) {
      const at = pointOf(track)?.join();
      if (!at) continue;
      if (stops.at(-1)?.key === at) stops.at(-1)!.tracks.push(track);
      else {
        const city = cityOf(track);
        stops.push({ key: at, km: legs.get(track.id), tracks: [track], name: [city && cityName(city.name), countryByCode(countryOf(track))?.name].filter(Boolean).join(', ') });
      }
    }
    return {
      journey,
      stops,
      pointOf,
      smoothMeta: smooth ? { avgYearJump: smooth.avgYearJump, avgBpmJump: smooth.avgBpmJump } : null,
    };
    // Lo que suena cambia mientras se mira: el viaje se queda como se abrió.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks, cache, cityOf, mode]);

  const unplaced = tracks.filter((t) => !pointOf(t));
  const searching = unplaced.filter((t) => !t.countryUnchecked && finding.has(artistKey(t.artist))).length;
  const adrift = unplaced.length - searching;
  const progress = searching > 0 && `Averiguando el origen de ${plural(searching, 'canción', 'canciones')}…`;
  const travel = () => {
    const ui = useUi.getState();
    ui.closeDialog();
    useUi.setState({ listing: false });
    usePlayer.getState().playList(journey.tracks, 0, `Viaje: ${title}`);
    // La cámara va con el avión de una parada a la siguiente.
    ui.showSounding();
  };
  const map = () => {
    const name = exportFilename(`Viaje ${title}`, 'kml');
    const text = exportTracks(journey.tracks, title, 'kml', (t) => countryOfTrack(t, cache), undefined, pointOf);
    if (bridge.system.share) void bridge.system.share(name, text).catch((e) => useUi.getState().toast(errorMessage(e), 'error'));
    else downloadText(name, text, EXPORT_MIME.kml);
  };

  if (stops.length < 2 && progress) return <p role="status" className="flex items-center gap-2 pb-2 text-body text-ink-2"><Spinner /> {progress}</p>;
  if (stops.length < 2) return <p className="pb-2 text-body text-ink-2">Para un viaje hacen falta canciones de al menos dos lugares confirmados.</p>;
  return (
    <div className="flex min-h-0 flex-col gap-4">
      <div role="group" aria-label="Orden del viaje" className="segments self-start">
        <button type="button" aria-pressed={mode === 'shortest'} onClick={() => setMode('shortest')}>Ruta más corta</button>
        <button type="button" aria-pressed={mode === 'smooth'} onClick={() => setMode('smooth')}>Transición suave</button>
      </div>
      <p className="num text-lead text-ink-2">{journeyLabel(journey)}</p>
      {smoothMeta && (smoothMeta.avgYearJump !== null || smoothMeta.avgBpmJump !== null) && (
        <p className="num text-note text-ink-3">
          {[
            smoothMeta.avgYearJump !== null ? `salto medio: ${Math.round(smoothMeta.avgYearJump)} años` : '',
            smoothMeta.avgBpmJump !== null ? `${Math.round(smoothMeta.avgBpmJump)} BPM` : '',
          ].filter(Boolean).join(' · ')}
        </p>
      )}
      <ol className="journey-stops">
        {stops.map((stop) => (
          <li key={stop.tracks[0].id}>
            {stop.km !== undefined && <span className="num journey-leg">{distance(stop.km)}</span>}
            <span className="flex items-center gap-3">
              <span className="size-11 shrink-0 overflow-hidden rounded-sm"><Artwork src={stop.tracks[0].thumbnail} videoId={stop.tracks[0].videoId} size="pin" className="size-full object-cover" fallback={<SleevePrint name={stop.tracks[0].artist} id={stop.tracks[0].id} />} /></span>
              <span className="min-w-0">
                <span className="block truncate text-body font-medium text-ink">{stop.name}</span>
                <span className="block truncate text-label text-ink-3">{stop.tracks.length > 1 ? `${stop.tracks[0].artist} y ${plural(stop.tracks.length - 1, 'canción', 'canciones')} más` : stop.tracks[0].artist}</span>
              </span>
            </span>
          </li>
        ))}
      </ol>
      {adrift > 0 && <p className="text-label text-ink-3">{plural(adrift, 'canción', 'canciones')} sin lugar confirmado: {adrift === 1 ? 'suena' : 'suenan'} al final.</p>}
      {progress && <p role="status" className="text-label text-ink-3">{progress}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2 max-md:[&>button]:flex-auto max-md:[&>button]:whitespace-nowrap">
        <Button icon={<Download size={15} />} onClick={map}>Google Earth</Button>
        <Button variant="primary" icon={<Play size={15} className="fill-current" />} onClick={travel}>Empezar el viaje</Button>
      </div>
    </div>
  );
}
