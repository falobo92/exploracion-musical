import { useEffect, useMemo, useRef, useState } from 'react';
import { Earth, Hand, Map as FlatMap, Minus, Mountain, Plus } from 'lucide-react';
import { regionById } from '@shared/regions';
import { continentInfo, type ContinentCode } from '@/data/countries';
import { REGION_SCENES, SCENES } from '@/data/scenes';
import { cx } from '@/lib/cx';
import { plural } from '@/lib/format';
import { listenTo, openPlaceId } from '@/lib/go';
import { describeListening, heatLevel } from '@/lib/listening';
import { CONTINENT_VIEWS, placeById, shapeOf, viewOf, type View } from '@/lib/worldGeometry';
import { useListening, usePassport, usePlayingCode, useResultMarkers } from '@/hooks/useAtlas';
import { useIsMobile, useWindowSize } from '@/hooks/useMediaQuery';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { Globe, type GlobeHandle, type Pin } from './globe/Globe';
import { widthOf, FONT } from './globe/labels';
import { columnWidth, phoneGlobe } from '@/lib/atlasLayout';

interface Focus {
  key: string;
  view: View | null;
  /** País o región encendidos. */
  place: string | null;
}

const WORLD: Focus = { key: 'world', view: null, place: null };

function focusOn(continent: ContinentCode | null, country: string | null, region: string | null): Focus {
  const place = placeById(region ?? country);
  if (place) return { key: place.id, view: viewOf(place), place: place.id };
  if (continent && continent !== 'AN') return { key: continent, view: CONTINENT_VIEWS[continent], place: null };
  return WORLD;
}

/** Con resultados delante, el globo mira de dónde son; si no, el lugar elegido. */
function useFocus(markers: Array<{ code: string; count: number }>): Focus {
  const results = useUi((s) => s.pane === 'results');
  const continent = useUi((s) => s.mapContinent);
  const country = useUi((s) => s.mapCountry);
  const region = useUi((s) => s.mapRegion);
  const countries = useExplore((s) => s.note?.strictCountries);
  const asked = useExplore((s) => s.note?.strictRegion);
  return useMemo(() => {
    if (!results) return focusOn(continent, country, region);
    if (asked) return focusOn(null, null, asked);
    if (countries?.length === 1) return focusOn(null, countries[0], null);
    const codes = countries?.length ? countries : markers.map((m) => m.code);
    if (codes.length === 1) return focusOn(null, codes[0], null);
    const places = codes.map((c) => placeById(c)).filter((p) => p !== undefined);
    if (!places.length) return WORLD;
    // Varios países: se mira al centro de todos, desde lejos.
    const sum = places.reduce((s, p) => [s[0] + p.at[0], s[1] + p.at[1], s[2] + p.at[2]], [0, 0, 0]);
    const m = Math.hypot(sum[0], sum[1], sum[2]);
    const center: View['center'] = m > 0.2 ? [sum[0] / m, sum[1] / m, sum[2] / m] : places[0].at;
    return { key: `${codes.slice().sort().join()}`, view: { center, radius: 0.95 }, place: null };
  }, [results, continent, country, region, countries, asked, markers]);
}

/** El nombre del lugar pedido, en su sitio; con varios países, el de cada uno con cuántas canciones trae. */
function usePins(focus: Focus, markers: Array<{ code: string; count: number }>, phone: boolean, on: boolean): Pin[] {
  const results = useExplore((s) => s.results);
  const title = useExplore((s) => s.note?.title ?? 'Exploración');
  const cache = useLibrary((s) => s.artistCountry);
  return useMemo(() => {
    if (!on || !results.length) return [];
    const pin = (id: string, name: string, size: number, count: number, reach: number | undefined, label: string, onClick: () => void): Pin => {
      const said = plural(count, 'canción', 'canciones');
      const [width, height] = [Math.ceil(Math.max(widthOf(name, `600 ${size}px ${FONT}`), widthOf(said, `500 13px ${FONT}`))) + 12, Math.round(size * 1.15) + 20];
      return {
        key: id, place: id, dx: -width / 2, dy: -height / 2, width, height, reach,
        content: (
          <button type="button" onClick={onClick} aria-label={label} className="globe-name block w-full text-center whitespace-nowrap">
            <span className="block leading-[1.15] font-semibold tracking-[-0.01em]" style={{ fontSize: size }}>{name}</span>
            <span className="num block text-[13px] leading-5 font-medium">{said}</span>
          </button>
        ),
      };
    };
    const place = placeById(focus.place);
    if (place) {
      const here = results.filter((t) => !t.countryUnchecked && countryOfTrack(t, cache) === place.country);
      return [pin(place.id, place.name, phone ? 19 : 26, here.length || results.length, place.region ? 0 : shapeOf(place.id)?.main.radius ?? 0, `Abrir ${place.name}`, () => openPlaceId(place.id))];
    }
    const placed: number[][] = [];
    return [...markers].sort((a, b) => b.count - a.count).flatMap(({ code, count }): Pin[] => {
      const spot = placeById(code);
      // Dos vecinos muy juntos se taparían: queda el que tiene más.
      if (!spot || placed.length >= 12 || placed.some((p) => p[0] * spot.at[0] + p[1] * spot.at[1] + p[2] * spot.at[2] > 0.994)) return [];
      placed.push(spot.at);
      const mine = results.filter((t) => countryOfTrack(t, cache) === code);
      return [pin(code, spot.name, phone ? 14 : 16, count, undefined, `Escuchar ${plural(count, 'canción', 'canciones')} de ${spot.name}`, () => usePlayer.getState().playList(mine, 0, title))];
    });
  }, [on, results, title, cache, focus.place, markers, phone]);
}

/** El globo, siempre detrás: en el atlas con los estilos escritos; en «Lo que escucho», encendido por tus escuchas. */
export function Stage() {
  const view = useUi((s) => s.view);
  const pane = useUi((s) => s.pane);
  const panel = useUi((s) => s.panel);
  const hover = useUi((s) => s.hoverPlace);
  const hasPlayer = usePlayer((s) => s.queue.length > 0);
  const results = useExplore((s) => s.results);
  const asked = regionById(useExplore((s) => s.note?.strictRegion));
  const markers = useResultMarkers(results, asked?.id);
  const passport = usePassport();
  const { stats } = useListening();
  const sounding = usePlayingCode();
  const playingKey = usePlayer((s) => s.queue[s.index]?.id);
  const playingActive = usePlayer((s) => s.state.status === 'playing' || s.state.status === 'buffering');
  const mobile = useIsMobile();
  const { width, height } = useWindowSize();
  const globe = useRef<GlobeHandle>(null);
  const flat = useSettings((s) => s.globeStyle === 'flat');
  const toggleFlat = () => useSettings.getState().set({ globeStyle: flat ? 'relief' : 'flat' });
  const [touched, setTouched] = useState(false);

  const profile = view === 'profile';
  const active = profile || view === 'explore';
  const showing = !profile && pane === 'results';
  const found = useFocus(markers);
  const focus = profile ? WORLD : found;

  const mapHeight = mobile ? phoneGlobe(height, showing) : undefined;
  const inset = useMemo(() => (mobile
    ? { left: 0, right: 0, top: 58, bottom: 4 }
    : { left: columnWidth(width) + 28, right: panel && width >= 1100 ? 412 : 0, top: 70, bottom: hasPlayer ? 112 : 60 }),
  [mobile, width, panel, hasPlayer]);
  const pins = usePins(focus, markers, mobile, showing);

  const heat = useMemo(() => {
    const source = profile ? new Map([...stats].map(([code, row]) => [code, row.score])) : passport;
    const most = Math.max(1, ...source.values());
    // En el atlas es un rescoldo, para no competir con el país elegido.
    const strength = profile ? [0, 0.26, 0.42, 0.6, 0.8, 1] : [0, 0.1, 0.15, 0.2, 0.26, 0.32];
    return new Map([...source].map(([code, score]) => [code, strength[heatLevel(score, most)]]));
  }, [profile, stats, passport]);
  const lit = useMemo(() => new Set(focus.place ? [focus.place] : []), [focus.place]);
  const named = useMemo(() => {
    const ids = new Set<string>();
    if (hover) ids.add(hover);
    if (focus.place) ids.add(focus.place);
    if (profile) for (const row of [...stats.values()].sort((a, b) => b.score - a.score).slice(0, 12)) ids.add(row.code);
    return ids;
  }, [hover, focus.place, profile, stats]);

  useEffect(() => {
    if (view !== 'explore' || pane === 'results') setTouched(true);
  }, [view, pane]);

  const describe = (id: string) => {
    const place = placeById(id)!;
    if (profile) return { title: place.name, detail: describeListening(stats.get(place.country)) || 'Todavía no lo has escuchado' };
    const styles = place.region ? REGION_SCENES[place.region] : SCENES[place.country]?.map((s) => s.label);
    return { title: place.name, detail: styles?.slice(0, 3).join(', ') ?? continentInfo(place.continent)?.label };
  };
  const single = showing && focus.place && !placeById(focus.place)?.region && shapeOf(focus.place)?.main.radius;

  const controls = [
    { label: 'Acercar (+)', icon: Plus, action: () => globe.current?.zoom(1.7) },
    { label: 'Alejar (−)', icon: Minus, action: () => globe.current?.zoom(1 / 1.7) },
    { label: 'Ver el mundo (0)', icon: Earth, action: () => globe.current?.home() },
    { label: flat ? 'Ver con relieve' : 'Ver plano', icon: flat ? Mountain : FlatMap, action: toggleFlat },
  ];
  return (
    <>
      <Globe
        ref={globe}
        className="z-0"
        active={active}
        inset={inset}
        mapHeight={mapHeight}
        focus={focus.view}
        focusKey={`${view === 'profile'}|${showing}|${focus.key}`}
        closest={single ? (mobile ? 70 : 150) / single : undefined}
        heat={heat}
        lit={lit}
        named={named}
        hover={hover}
        playing={active ? (asked && sounding === asked.country ? asked.id : sounding) : undefined}
        playingKey={playingKey}
        playingActive={active && playingActive}
        pins={pins}
        plain={profile}
        flat={flat}
        spin={!touched && !focus.view}
        describe={describe}
        onPlace={openPlaceId}
        onStyle={(id, style) => void listenTo(id, style)}
        onSea={() => !profile && !showing && useUi.getState().mapUp()}
      />
      {/* La sombra sobre la que se lee la columna: de arriba abajo, sin cortes. */}
      {active && !mobile && <div aria-hidden className="veil pointer-events-none absolute inset-y-0 left-0 z-[1] w-[calc(var(--column)+110px)]" />}
      {active && (
        <div role="group" aria-label="Controles del globo" className="map-controls pointer-events-none absolute z-10 flex"
          style={mapHeight ? { insetInline: 12, top: (inset.top + mapHeight) / 2, transform: 'translateY(-50%)', justifyContent: 'space-between' }
            : { right: inset.right + 28, bottom: inset.bottom, flexDirection: 'column', gap: 10 }}>
          {[controls.slice(0, 2), controls.slice(2)].map((group, i) => (
            <div key={i} className="pointer-events-auto flex flex-col overflow-hidden rounded-full border border-line-2/80 bg-surface/85 shadow-card backdrop-blur-md">
              {group.map(({ label, icon: Icon, action }, n) => (
                <button key={n} type="button" title={label} aria-label={action === toggleFlat ? 'Vista plana' : label} aria-pressed={action === toggleFlat ? flat : undefined} onClick={action}
                  className={cx('grid size-10 place-items-center text-ink-2 transition-colors hover:bg-sunken hover:text-ink focus-visible:bg-sunken focus-visible:outline-offset-[-3px] md:size-11', n > 0 && 'border-t border-line-2/60')}>
                  <Icon size={18} aria-hidden />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      {active && !mobile && !hasPlayer && width - inset.left - inset.right > 430 && (
        <div className="pointer-events-none absolute bottom-4 z-10 flex justify-center" style={{ left: inset.left, right: inset.right }}>
          <p className="flex items-center gap-2.5 rounded-full bg-paper/80 px-4 py-2 text-[13.5px] text-ink-2">
            <Hand size={15} aria-hidden /> Arrastra para girar
            {!profile && <><span aria-hidden className="map-signal mx-1" />Toca un estilo para escuchar</>}
          </p>
        </div>
      )}
    </>
  );
}
