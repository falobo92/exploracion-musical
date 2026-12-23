import { useMemo } from 'react';
import { Download, Play } from 'lucide-react';
import type { Track } from '@shared/types';
import { cityName } from '@shared/cities';
import { countryByCode } from '@/data/countries';
import { downloadText, EXPORT_MIME, exportFilename, exportTracks } from '@/lib/export';
import { plural } from '@/lib/format';
import { journeyLabel, planJourney } from '@/lib/journey';
import { placeById } from '@/lib/worldGeometry';
import { useCities, useCityOf } from '@/hooks/useSpots';
import { bridge, errorMessage } from '@/platform/bridge';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { Artwork, Button, SleevePrint } from './ui';

const distance = (km: number) => journeyLabel({ km, countries: [] });

/** La lista, puesta en orden de viaje: por dónde se pasa, cuánto se recorre y dos formas de hacerlo. */
export function JourneyDialog({ title, tracks }: { title: string; tracks: Track[] }) {
  useCities(true);
  const cache = useLibrary((s) => s.artistCountry);
  const cityOf = useCityOf(tracks);
  const playing = usePlayer((s) => s.queue[s.index]?.id);
  const { journey, stops, pointOf } = useMemo(() => {
    const countryOf = (t: Track) => countryOfTrack(t, cache);
    // Un país sin confirmar no se dibuja como si constara: va al final, con las que no tienen lugar.
    const pointOf = (t: Track) => (t.countryUnchecked ? undefined : cityOf(t)?.at ?? placeById(countryOf(t))?.at);
    const journey = planJourney(tracks, pointOf, { startId: playing, countryOf });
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
    return { journey, stops, pointOf };
    // Lo que suena cambia mientras se mira: el viaje se queda como se abrió.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks, cache, cityOf]);

  const adrift = tracks.length - stops.reduce((n, s) => n + s.tracks.length, 0);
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

  if (stops.length < 2) return <p className="pb-2 text-body text-ink-2">Para un viaje hacen falta canciones de al menos dos lugares confirmados.</p>;
  return (
    <div className="flex min-h-0 flex-col gap-4">
      <p className="num text-lead text-ink-2">{journeyLabel(journey)}</p>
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
      <div className="flex flex-wrap items-center justify-end gap-2 max-md:[&>button]:flex-auto max-md:[&>button]:whitespace-nowrap">
        <Button icon={<Download size={15} />} onClick={map}>Google Earth</Button>
        <Button variant="primary" icon={<Play size={15} className="fill-current" />} onClick={travel}>Empezar el viaje</Button>
      </div>
    </div>
  );
}
