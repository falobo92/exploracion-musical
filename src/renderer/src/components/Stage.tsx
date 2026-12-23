import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Earth, Eraser, Map as FlatMap, Minus, Mountain, Plus } from 'lucide-react';
import { cityName } from '@shared/cities';
import { regionById } from '@shared/regions';
import type { Track } from '@shared/types';
import { continentInfo, type ContinentCode } from '@/data/countries';
import { REGION_SCENES, SCENES } from '@/data/scenes';
import { cx } from '@/lib/cx';
import { plural } from '@/lib/format';
import { listenTo, openPlaceId } from '@/lib/go';
import { splitTitle } from '@/lib/title';
import { describeListening, heatLevel } from '@/lib/listening';
import { CONTINENT_VIEWS, placeById, shapeOf, viewOf, type View } from '@/lib/worldGeometry';
import { useListening, usePassport, useResultMarkers } from '@/hooks/useAtlas';
import { useCities, useCityOf, useSoundingPlace, type CityOf } from '@/hooks/useSpots';
import { useOrder, useSifted } from '@/hooks/useShown';
import { useShowcase } from '@/hooks/useShowcase';
import type { Stop } from '@/lib/covers';
import { fit, useCoverPins, useStops } from './phone/covers';
import { useIsMobile, useWindowSize } from '@/hooks/useMediaQuery';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useTaste } from '@/stores/taste';
import { useSettings } from '@/stores/settings';
import { isRoaming, useUi } from '@/stores/ui';
import { Gatefold } from './globe/Gatefold';
import { SHOWCASE_TITLE } from './atlas/Home';
import { citiesAround, citiesOf, cityKey, findCity, musicians, type City } from './globe/cities';
import { Globe, type GlobeHandle, type Pin, type Sounding } from './globe/Globe';
import type { Spot } from './globe/paint';
import { Jet } from './globe/Jet';
import { widthOf, FONT } from './globe/labels';
import { columnWidth, PANEL_WIDTH, ROOMY } from '@/lib/atlasLayout';
import { isPlain, reach } from '@/lib/mix';
import { TRAVEL } from '@/lib/roam';
import { anyStation, stylesOf, tunedAt } from '@/lib/tuner';

interface Focus {
  key: string;
  view: View | null;
  /** País o región encendidos. */
  place: string | null;
  /** Ciudad elegida. */
  city?: City;
}

/** Radio en radianes: con menos, un país se pierde en el mar. */
const TINY = 0.03;
const NO_HEAT = new Map<string, number>();
/** Cuánto se acerca el mundo a cada tarjeta. */
const NEAR = 0.7;
const NONE: Stop[] = [];
const NO_SPOTS: Spot[] = [];
const NO_PINS: Pin[] = [];

const WORLD: Focus = { key: 'world', view: null, place: null };

function focusOn(continent: ContinentCode | null, country: string | null, region: string | null): Focus {
  const place = placeById(region ?? country);
  if (place) return { key: place.id, view: viewOf(place), place: place.id };
  if (continent && continent !== 'AN') return { key: continent, view: CONTINENT_VIEWS[continent], place: null };
  return WORLD;
}

/** Una ciudad se mira con lo que la rodea. */
const focusCity = (city: City): Focus => ({ key: cityKey(city), view: { center: city.at, radius: 0.1 }, place: city.code, city });

/** Con resultados delante, el globo mira de dónde son; si no, el lugar elegido. */
function useFocus(markers: Array<{ code: string; count: number }>, citiesReady: boolean): Focus {
  const results = useUi((s) => s.pane === 'results');
  const continent = useUi((s) => s.mapContinent);
  const country = useUi((s) => s.mapCountry);
  const region = useUi((s) => s.mapRegion);
  const countries = useExplore((s) => s.note?.strictCountries);
  const asked = useExplore((s) => s.note?.strictRegion);
  const only = useUi((s) => s.resultPlace);
  const toured = useExplore((s) => s.note?.city);
  const mapCity = useUi((s) => s.mapCity);
  return useMemo(() => {
    const [code, name] = results ? only?.split('|') ?? (toured ? [toured.code, toured.name] : []) : [country, mapCity];
    const city = citiesReady && code && name ? findCity(name, code) : undefined;
    if (city) return focusCity(city);
    if (!results) return focusOn(continent, country, region);
    if (only && !only.includes('|') && !asked) return focusOn(null, only, null);
    if (asked) return focusOn(null, null, asked);
    if (countries?.length === 1) return focusOn(null, countries[0], null);
    // «Todos menos Chile» es casi el mundo: se mira donde hay canciones.
    const codes = countries?.length && countries.length <= 60 ? countries : markers.map((m) => m.code);
    if (codes.length === 1) return focusOn(null, codes[0], null);
    const places = codes.map((c) => placeById(c)).filter((p) => p !== undefined);
    if (!places.length) return WORLD;
    // Varios países: se mira al centro de todos, desde lejos.
    const sum = places.reduce((s, p) => [s[0] + p.at[0], s[1] + p.at[1], s[2] + p.at[2]], [0, 0, 0]);
    const m = Math.hypot(sum[0], sum[1], sum[2]);
    const center: View['center'] = m > 0.2 ? [sum[0] / m, sum[1] / m, sum[2] / m] : places[0].at;
    return { key: `${codes.slice().sort().join()}`, view: { center, radius: 0.95 }, place: null };
  }, [results, continent, country, region, mapCity, only, toured, countries, asked, markers, citiesReady]);
}

/** El nombre del lugar pedido, en su sitio; con varios países, el de cada uno con cuántas canciones trae. */
/** Un país de los resultados: se tocan para ver solo lo suyo. */
function usePins(focus: Focus, markers: Array<{ code: string; count: number }>, phone: boolean, on: boolean, pick: (code: string) => void): Pin[] {
  const results = useExplore((s) => s.results);
  const cache = useLibrary((s) => s.artistCountry);
  return useMemo(() => {
    if (!on || !results.length || focus.city) return [];
    const pin = (id: string, name: string, size: number, count: number, reach: number | undefined, label: string, onClick: () => void): Pin => {
      const said = plural(count, 'canción', 'canciones');
      const [width, height] = [Math.ceil(Math.max(widthOf(name, `600 ${size}px ${FONT}`), widthOf(said, `500 13px ${FONT}`))) + 12, Math.round(size * 1.15) + 20];
      return {
        key: id, place: id, dx: -width / 2, dy: -height / 2, width, height, reach,
        content: (
          <button type="button" onClick={onClick} aria-label={label} className="globe-name block w-full text-center whitespace-nowrap">
            <span className="block leading-[1.15] font-semibold tracking-[-0.01em]" style={{ fontSize: size }}>{name}</span>
            <span className="num block text-note leading-5 font-medium">{said}</span>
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
      return [pin(code, spot.name, phone ? 14 : 16, count, undefined, `Ver ${count === 1 ? 'la canción' : `las ${count} canciones`} de ${spot.name}`, () => pick(code))];
    });
  }, [on, results, cache, focus.place, focus.city, markers, phone, pick]);
}

/** Las canciones de una ciudad van delante y el resto las sigue. Si ya suena una de ella, pasa a la siguiente. */
function playSpot(mine: Track[], all: Track[], title: string) {
  const player = usePlayer.getState();
  const at = mine.findIndex((t) => t.id === player.current()?.id);
  const turn = [...mine.slice(at + 1), ...mine.slice(0, at + 1)];
  const own = new Set(mine);
  player.playList([...turn, ...all.filter((t) => !own.has(t))], 0, title);
}

/** Las ciudades que se tocan: las de los resultados o, en la página de un lugar, las que tienen músicos. */
function useSpots(focus: Focus, results: Track[], showing: boolean, cityOf: CityOf, ready: boolean): { spots: Spot[]; tracks: Map<string, Track[]> } {
  const country = useUi((s) => (s.mapRegion ? null : s.mapCountry));
  return useMemo(() => {
    const tracks = new Map<string, Track[]>();
    const spotOf = (city: City, count: number): Spot => ({ id: cityKey(city), name: cityName(city.name)!, place: city.code, at: city.at, count, size: focus.city === city ? 21 : undefined });
    if (!ready) return { spots: [], tracks };
    if (!showing) {
      const cities = focus.city ? [focus.city, ...citiesAround(focus.city)] : country ? citiesOf(country, 9).filter((c) => c.count > 1) : [];
      return { spots: cities.map((c) => spotOf(c, Math.sqrt(c.count))), tracks };
    }
    const cities = new Map<string, City>();
    for (const track of results) {
      const city = cityOf(track);
      if (!city) continue;
      const id = cityKey(city);
      cities.set(id, city);
      tracks.set(id, [...(tracks.get(id) ?? []), track]);
    }
    if (focus.city) cities.set(cityKey(focus.city), focus.city);
    const spots = [...cities].map(([id, city]) => spotOf(city, tracks.get(id)?.length ?? 0));
    return { spots: spots.sort((a, b) => Number(Boolean(b.size)) - Number(Boolean(a.size)) || b.count - a.count), tracks };
  }, [focus.city, results, showing, cityOf, ready, country]);
}

/** Lo que suena, con su etiqueta: el lugar y la canción. */
function useSounding(region: ReturnType<typeof regionById>, on: boolean, compact: boolean): Sounding | undefined {
  const here = useSoundingPlace();
  const active = usePlayer((s) => s.state.status === 'playing' || s.state.status === 'buffering');
  return useMemo(() => {
    if (!on || !here) return undefined;
    const { track, code, country, city, sure } = here;
    const id = region?.country === code ? region.id : code;
    const place = placeById(id);
    if (!place) return undefined;
    const title = splitTitle(track.title)[0];
    const name = city ? `${cityName(city.name)}, ${country}` : `${place.name}${sure ? '' : '?'}`;
    // En el teléfono, el título ya está en el minirreproductor: basta la ciudad, recortada aquí y no en CSS.
    const font = `600 14px ${FONT}`;
    const short = compact ? fit(city ? cityName(city.name)! : name, 130, font) : name;
    const nameWidth = widthOf(short, font);
    const width = compact ? Math.ceil(nameWidth) + 58 : Math.min(250, Math.ceil(Math.max(nameWidth, widthOf(title, `480 13px ${FONT}`))) + 54);
    const said = city ? `Artista de ${name}` : sure ? `Artista de ${name}; su ciudad no consta` : `${place.name}, sin confirmar`;
    return {
      place: id, at: city?.at ?? place.at, exact: Boolean(city), key: track.id, active, width, height: compact ? 34 : 48,
      content: (
        <button type="button" className="sound-tag" title={said} aria-label={`Suena ${title}, de ${track.artist}. Abrir ${city ? cityName(city.name) : place.name}`}
          onClick={() => (city ? useUi.getState().openCity(city.code, city.name) : openPlaceId(id))}>
          <AudioLines size={17} aria-hidden className="shrink-0 text-accent-text" />
          <span className={cx('leading-[1.3]', compact ? 'shrink-0' : 'min-w-0')}>
            <span className={cx('block text-label font-semibold', !compact && 'truncate')}>{short}</span>
            {!compact && <span className="block truncate text-note text-ink-2">{title}</span>}
          </span>
        </button>
      ),
    };
  }, [here, region, active, on, compact]);
}

/** El globo, siempre detrás: en el atlas con los estilos escritos; en «Lo que escucho», encendido por tus escuchas. */
export function Stage({ top = 0, hidden, orbit = false }: { /** En el teléfono, lo que ocupa el buscador sobre el globo. */ top?: number; hidden?: boolean; /** Teléfono de pie: el mundo es la pantalla. */ orbit?: boolean }) {
  const view = useUi((s) => s.view);
  const pane = useUi((s) => s.pane);
  const panel = useUi((s) => s.panel);
  const hover = useUi((s) => s.hoverPlace);
  const hasPlayer = usePlayer((s) => s.queue.length > 0);
  const results = useSifted(useExplore((s) => s.results));
  const asked = regionById(useExplore((s) => s.note?.strictRegion));
  const markers = useResultMarkers(results, asked?.id);
  const passport = usePassport();
  const { stats } = useListening();
  const mobile = useIsMobile();
  const { width } = useWindowSize();
  const globe = useRef<GlobeHandle>(null);
  const flat = useSettings((s) => s.globeStyle === 'flat');
  const toggleFlat = () => useSettings.getState().set({ globeStyle: flat ? 'relief' : 'flat' });
  const [touched, setTouched] = useState(false);

  const profile = view === 'profile';
  const active = !hidden && (profile || view === 'explore');
  const showing = !profile && pane === 'results';
  /** Sin lugar elegido, el globo se sintoniza: lo que queda al frente es lo que se ofrece. */
  const roaming = useUi(isRoaming);
  const dial = useUi((s) => orbit && !roaming && s.view === 'explore' && s.pane === 'places' && !s.mapCountry && !s.mapContinent);
  const tuning = dial || roaming;
  const tuned = useUi((s) => (tuning ? s.tuned?.id ?? null : null));
  const cards = useUi((s) => !s.listing) && orbit && showing;
  // En el escritorio y en el inicio del teléfono hay discos puestos en el globo aunque no se haya buscado nada.
  const desktopPins = !mobile && view === 'explore' && !roaming;
  // En el teléfono se piden aunque la pantalla aún no esté medida: la portada decide con cuál abre en el primer cuadro.
  const showcase = useShowcase(dial || (!hidden && desktopPins));
  const record = useUi((s) => s.record);
  const order = useOrder();
  const pinSource = showing && results.length > 0 ? order : desktopPins || dial ? showcase : order;
  const picked = useUi((s) => Boolean(s.mapCountry));
  const citiesReady = useCities(active && (picked || pinSource.length > 0));
  const cityOf = useCityOf(pinSource);
  const looked = useFocus(markers, citiesReady);
  const focus = profile ? WORLD : looked;
  const { spots, tracks } = useSpots(focus, results, showing, cityOf, citiesReady && !profile);
  const sounding = useSounding(asked, active && !roaming, mobile);
  const pointed = useUi((s) => s.hoverTrack);
  const hoverSpot = useMemo(() => {
    const track = pointed ? results.find((t) => t.id === pointed) : undefined;
    const city = track && cityOf(track);
    return city ? cityKey(city) : null;
  }, [pointed, results, cityOf]);

  const sheetRoom = useUi((s) => s.sheetRoom);
  const gate = !mobile && desktopPins && Boolean(record);
  const roomy = width >= ROOMY;
  const base = hasPlayer ? 104 : 28;
  const inset = useMemo(() => (mobile
    ? { left: 0, right: 0, top, bottom: Math.max(4, sheetRoom) }
    : {
        left: gate && !roomy ? PANEL_WIDTH + 12 : columnWidth(width) + 28,
        right: (panel || gate) && roomy ? PANEL_WIDTH : 0,
        top: 68,
        bottom: base,
      }),
  [mobile, top, sheetRoom, width, panel, base, gate, roomy]);
  const cache = useLibrary((s) => s.artistCountry);
  const pick = useCallback((code: string) => useUi.getState().setResultPlace(code), []);
  const names = usePins(focus, markers, mobile, showing && !cards && !desktopPins, pick);
  const [scale, setScale] = useState(200);
  const playing = usePlayer((s) => s.queue[s.index]?.id);
  const uiCard = useUi((s) => s.card);
  const openPin = useCallback((track: Track) => {
    if (mobile) useUi.getState().tuneRecord(track);
    else useUi.getState().openRecord(track);
  }, [mobile]);

  // Al señalar una fila, su pin se adelanta. Señalar un pin no reordena nada: se escaparía del puntero.
  const card = cards ? uiCard : record?.id ?? (desktopPins ? pointed : null);
  const { stops } = useStops(pinSource, cityOf, showing ? asked : undefined);
  const title = useExplore((s) => (showing ? s.note?.title ?? 'Exploración' : SHOWCASE_TITLE));
  const covers = useCoverPins({
    stops: cards || desktopPins || dial ? stops : NONE,
    order: pinSource,
    front: card,
    lead: desktopPins && !showing ? showcase[0]?.id : undefined,
    playing,
    radius: scale,
    title,
    style: cards ? 'cards' : dial ? 'quiet' : 'full',
    room: inset,
    onOpen: openPin,
  });
  const offered = useMemo((): Pin[] => {
    const place = roaming ? placeById(tuned) : undefined;
    // El panel ya dice cuál es y el globo lo enciende. Solo una isla que casi no se ve lleva además su nombre, debajo.
    if (!place || (shapeOf(place.id)?.main.radius ?? 0) > TINY) return NO_PINS;
    const size = mobile ? 14 : 16;
    const [w, h] = [Math.ceil(widthOf(place.name, `600 ${size}px ${FONT}`)) + 12, Math.round(size * 1.3)];
    return [{ key: place.id, place: place.id, dx: -w / 2, dy: 12, width: w, height: h, content: <span aria-hidden className="globe-name block text-center leading-[1.3] font-semibold whitespace-nowrap" style={{ fontSize: size }}>{place.name}</span> }];
  }, [roaming, tuned, mobile]);
  const pins = roaming ? offered : cards || desktopPins || dial ? covers : names;
  // Con las carátulas a la vista, lo que suena ya se ve en la suya.
  const marked = cards || desktopPins;
  const heardAt = useMemo(() => (sounding && marked ? { ...sounding, marked } : sounding), [sounding, marked]);

  const heat = useMemo(() => {
    const source = profile ? new Map([...stats].map(([code, row]) => [code, row.score])) : passport;
    const most = Math.max(1, ...source.values());
    // En el atlas es un rescoldo, para no competir con el país elegido.
    const strength = profile ? [0, 0.26, 0.42, 0.6, 0.8, 1] : [0, 0.1, 0.15, 0.2, 0.26, 0.32];
    const warm = new Map([...source].map(([code, score]) => [code, strength[heatLevel(score, most)]]));
    return warm;
  }, [profile, stats, passport]);
  // Con una mezcla puesta, el globo enseña por dónde puede pasar.
  const heardHere = useTaste((s) => s.status === 'playing');
  const tasting = roaming && heardHere ? placeById(tuned)?.country : null;
  const mix = useSettings((s) => (roaming && !isPlain(s.mix) ? s.mix : null));
  const found = useMemo(() => new Set(mix ? reach(mix).countries : showing ? markers.map((m) => m.code) : []), [mix, showing, markers]);
  const picking = useUi((s) => s.picking);
  const lit = useMemo(() => new Set(picking ?? (focus.place ? [focus.place] : tuned ? [tuned] : [])), [focus.place, picking, tuned]);
  const named = useMemo(() => {
    const ids = new Set<string>();
    if (hover) ids.add(hover);
    if (focus.place) ids.add(focus.place);
    if (tuned) ids.add(tuned);
    if (profile) for (const row of [...stats.values()].sort((a, b) => b.score - a.score).slice(0, 12)) ids.add(row.code);
    return ids;
  }, [hover, focus.place, tuned, profile, stats]);

  useEffect(() => {
    if (view !== 'explore' || pane === 'results' || roaming) setTouched(true);
  }, [view, pane, roaming]);

  // Una nueva búsqueda o la elección de un lugar sí piden otro encuadre. Los países
  // identificados mientras llega una lista no deben quitarle el control a quien explora.
  const destination = useUi((s) => s.pane === 'results'
    ? `results:${s.resultRevision}:${s.resultPlace ?? ''}`
    : `places:${s.mapContinent}:${s.mapCountry}:${s.mapRegion}:${s.mapCity}`);
  const intent = profile ? 'profile' : destination;
  // Otra canción o una lista nueva continúan el vuelo. Elegir un lugar libera la cámara.
  const [followFrom, setFollowFrom] = useState<string | null>(null);
  const browsingResults = useUi((s) => s.pane === 'results' && !s.resultPlace);
  const following = hasPlayer && followFrom !== null && (followFrom === intent || (browsingResults && !profile));
  const locate = useUi((s) => s.locate);
  const asks = useRef(locate);
  useEffect(() => {
    if (!active) return;
    if (followFrom !== null && followFrom !== intent) setFollowFrom(following ? intent : null);
    if (!hasPlayer) setFollowFrom(null);
    if (asks.current === locate) return;
    asks.current = locate;
    if (sounding) setFollowFrom(intent);
    else if (hasPlayer) useUi.getState().toast('Aún no conocemos el lugar de esta canción.', 'info');
  }, [intent, following, followFrom, hasPlayer, active, locate, sounding]);

  // Al abrir, el mundo cae en un lugar distinto; tocar un nombre o pedir otro lleva el mundo hasta allí.
  const tuneTurn = useUi((s) => s.tuneTurn);
  const opening = useRef(showcase[0]);
  opening.current = showcase[0];
  useEffect(() => {
    if (!dial) return;
    const ui = useUi.getState();
    // Si ya hay discos puestos, se abre con uno delante; si no, con un estilo cualquiera.
    if (!ui.tuned && opening.current) return ui.tuneRecord(opening.current);
    if (!ui.tuned) ui.setTuned(anyStation());
    const { record: chosen, tuned: there } = useUi.getState();
    const at = (chosen && cityOf(chosen)?.at) ?? placeById(there?.id)?.at;
    if (at) globe.current?.visit(at);
    // Las ciudades llegan aparte: afinar el sitio después movería el mundo bajo el dedo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dial, tuneTurn]);
  // Con el mapa limpio, cada propuesta es un viaje. La música sigue, pero el mundo ya no la persigue.
  useEffect(() => {
    if (!roaming) return;
    const at = placeById(useUi.getState().tuned?.id)?.at;
    if (!at) return;
    setFollowFrom(null);
    globe.current?.visit(at, 1, TRAVEL);
  }, [roaming, tuneTurn]);
  // Los discos del día pueden llegar después. Si nadie tocó nada todavía, se pone el primero.
  const arrived = showcase[0]?.id;
  useEffect(() => {
    const ui = useUi.getState();
    if (!arrived || !opening.current || touched || ui.record) return;
    if (dial && ui.tuneTurn === 0) ui.tuneRecord(opening.current);
    // En el escritorio, el globo abre con el destacado a la vista: la lista y el mundo hablan de lo mismo.
    else if (desktopPins && !showing && !focus.place) {
      const at = cityOf(opening.current)?.at ?? placeById(opening.current.countryCode)?.at;
      if (at) globe.current?.visit(at);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dial, desktopPins, arrived]);
  // La tarjeta del frente: si es la que suena, se acompaña al avión; si no, se va directo a su lugar.
  const cardTurn = useUi((s) => s.cardTurn);
  const cardPlace = useMemo(() => {
    const track = card ? results.find((t) => t.id === card) : undefined;
    const code = track && countryOfTrack(track, cache);
    const place = placeById(asked && asked.country === code ? asked.id : code);
    return track && place ? { at: cityOf(track)?.at ?? place.at } : undefined;
  }, [card, results, cache, cityOf, asked]);
  /** La cámara sigue donde la dejó la tarjeta: si después consta la ciudad, se afina. Al girar el globo, manda la persona. */
  const steady = useRef(false);
  const cardAt = useRef(cardPlace);
  cardAt.current = cardPlace;
  const cardKey = cardPlace?.at.join();
  const seen = useRef(-1);
  useEffect(() => {
    if (!cards || !card) return;
    const fresh = seen.current !== cardTurn;
    seen.current = cardTurn;
    if (!steady.current && (!fresh || useUi.getState().cardAuto)) return;
    if (usePlayer.getState().current()?.id === card && usePlayer.getState().wants) setFollowFrom(intent);
    else {
      setFollowFrom(null);
      if (cardAt.current) globe.current?.visit(cardAt.current.at, NEAR);
    }
    steady.current = true;
    // El destino manda; la intención cambia sola con cada búsqueda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, card, cardTurn, cardKey]);

  // Abrir un disco, o pasar al siguiente, lleva el mundo hasta su lugar.
  const recordPlace = useMemo(() => {
    if (!record || !desktopPins) return undefined;
    const code = countryOfTrack(record, cache);
    const place = placeById(asked && asked.country === code ? asked.id : code);
    return place && (cityOf(record)?.at ?? place.at);
  }, [record, desktopPins, cache, cityOf, asked]);
  const recordKey = recordPlace?.join();
  useEffect(() => {
    if (!recordPlace) return;
    setFollowFrom(null);
    setTouched(true);
    globe.current?.visit(recordPlace, 1);
    // El lugar se compara por su valor: la ciudad puede llegar después y afinarlo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record?.id, recordKey]);

  const aim = (at: View['center'], led: boolean) => {
    const id = led ? null : tunedAt(at);
    if (id) useUi.getState().setTuned(id);
  };
  /** En el inicio, el primer toque trae el lugar al centro; el segundo lo abre. */
  const onPlace = (id: string) => {
    const place = placeById(id);
    if (roaming) useUi.getState().setRoamAuto(false);
    if (tuning && place && id !== tuned && stylesOf(place).length) useUi.getState().tune(id);
    else openPlaceId(id);
  };

  const toggleFollow = () => {
    setTouched(true);
    steady.current = true;
    if (cards && playing && order.some((t) => t.id === playing)) return useUi.getState().setCard(playing);
    setFollowFrom(following ? null : intent);
  };
  const describeSpot = (id: string) => {
    const spot = spots.find((s) => s.id === id);
    if (!spot) return undefined;
    const mine = tracks.get(id);
    if (!showing) return { title: spot.name, detail: musicians(findCity(id.split('|')[1], spot.place)?.count ?? 1) };
    if (!mine?.length) return { title: spot.name };
    const detail = mine.length === 1 ? `Escuchar ${splitTitle(mine[0].title)[0]}, de ${mine[0].artist}` : `Escuchar ${mine.length} canciones: ${[...new Set(mine.map((t) => t.artist.split(',')[0]))].slice(0, 3).join(', ')}`;
    return { title: spot.name, detail };
  };
  const onSpot = (id: string) => {
    const mine = tracks.get(id);
    if (showing && mine?.length) return playSpot(mine, results, useExplore.getState().note?.title ?? 'Exploración');
    const [code, name] = id.split('|');
    useUi.getState().openCity(code, name);
  };

  const describe = (id: string) => {
    const place = placeById(id)!;
    if (profile) return { title: place.name, detail: describeListening(stats.get(place.country)) || 'Todavía no lo has escuchado' };
    const styles = place.region ? REGION_SCENES[place.region] : SCENES[place.country]?.map((s) => s.label);
    return { title: place.name, detail: styles?.slice(0, 3).join(', ') ?? continentInfo(place.continent)?.label };
  };
  const single = showing && !focus.city && focus.place && !placeById(focus.place)?.region && shapeOf(focus.place)?.main.radius;

  const controls = [
    { label: 'Acercar (+)', icon: Plus, action: () => globe.current?.zoom(1.7) },
    { label: 'Alejar (−)', icon: Minus, action: () => globe.current?.zoom(1 / 1.7) },
    { label: 'Ver el mundo (0)', icon: Earth, action: () => globe.current?.home() },
    { label: 'Limpiar el mapa', icon: Eraser, action: () => useUi.getState().clearMap() },
    { label: flat ? 'Ver con relieve' : 'Ver plano', icon: flat ? Mountain : FlatMap, action: toggleFlat },
  ];
  // En el teléfono, limpiar está en el menú: aquí le quitaría el sitio al avión.
  const tools = controls.slice(2).filter((c) => c.icon !== Eraser || !(mobile || roaming));
  return (
    <>
      <Globe
        ref={globe}
        className="z-0"
        active={active}
        inset={inset}
        compact={mobile}
        vast={dial || cards || (roaming && orbit)}
        aimed={dial ? tuned ?? '' : null}
        bare={cards || roaming}
        near={cards ? NEAR : undefined}
        onScale={cards || desktopPins || dial ? setScale : undefined}
        onAim={tuning ? aim : undefined}
        focus={focus.view}
        focusKey={focus.key}
        intent={intent}
        following={following}
        closest={single ? (mobile ? 70 : 150) / single : undefined}
        heat={roaming ? NO_HEAT : heat}
        lit={lit}
        found={found}
        named={named}
        hover={hover}
        sounding={heardAt}
        tasting={tasting}
        pins={pins}
        spots={cards ? NO_SPOTS : spots}
        hoverSpot={hoverSpot}
        plain={profile}
        flat={flat}
        spin={!orbit && !touched && !focus.view}
        describe={describe}
        describeSpot={describeSpot}
        onSpot={onSpot}
        onCity={(city) => useUi.getState().openCity(city.code, city.name)}
        onGrab={roaming ? () => useUi.getState().setRoamAuto(false) : undefined}
        onMoved={() => { if (roaming) useUi.getState().setRoamAuto(false); steady.current = false; setTouched(true); setFollowFrom(null); }}
        onPlace={onPlace}
        onStyle={(id, style) => (dial ? useUi.getState().tune(id, style) : void listenTo(id, style))}
        onSea={() => (record && !mobile ? useUi.getState().openRecord(null) : !profile && !showing && useUi.getState().mapUp())}
      />
      {/* La sombra suave de separación en escritorio cuando el carril izquierdo está abierto. */}
      {active && !mobile && <div aria-hidden className="veil pointer-events-none absolute inset-y-0 left-0 z-[1] w-[calc(var(--column)+110px)]" />}
      {/* En el teléfono solo aparece para volver a lo que suena. */}
      {active && (orbit ? sounding && !following : sounding || (following && hasPlayer)) && (
        <button
          type="button"
          aria-label="Seguir avión"
          aria-keyshortcuts="G"
          data-follow-flight
          aria-pressed={following}
          title={following ? 'Dejar de seguir el avión' : 'Seguir el vuelo entre canciones (G)'}
          className="follow-flight absolute z-20 grid size-11 place-items-center rounded-full border shadow-card backdrop-blur-lg transition-colors"
          style={mobile
            ? { right: 12, bottom: inset.bottom + (dial ? 60 : cards ? 114 : orbit ? 68 : 112) }
            : { right: inset.right + 20, bottom: base + (roaming ? 206 : 251) }}
          onClick={toggleFollow}
        >
          <Jet className="size-[21px] rotate-45" />
        </button>
      )}
      {active && !(orbit && tuning) && (
        <div role="group" aria-label="Controles del globo" className="map-controls pointer-events-none absolute z-10 flex"
          style={mobile ? { right: 12, bottom: inset.bottom + (cards ? 60 : 14) }
            : { right: inset.right + 20, bottom: base, flexDirection: 'column', gap: 10 }}>
          {/* En el teléfono se acerca con dos dedos: los botones de más y menos sobran. */}
          {(mobile ? [tools.slice(0, orbit ? 1 : 2)] : [controls.slice(0, 2), tools]).map((group, i) => (
            <div key={i} className="pointer-events-auto flex flex-col overflow-hidden rounded-full border border-line-2/80 bg-surface/85 shadow-card backdrop-blur-md">
              {group.map(({ label, icon: Icon, action }, n) => (
                <button key={n} type="button" title={label} aria-label={action === toggleFlat ? 'Vista plana' : label} aria-pressed={action === toggleFlat ? flat : undefined} onClick={action}
                  className={cx('grid size-10 place-items-center transition-colors hover:bg-sunken focus-visible:bg-sunken focus-visible:outline-offset-[-3px] md:size-11', 'text-ink-2 hover:text-ink', n > 0 && 'border-t border-line-2/60')}>
                  <Icon size={18} aria-hidden />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      {active && gate && record && (
        <Gatefold track={record} stops={stops} order={pinSource} title={title} style={{ width: PANEL_WIDTH, bottom: hasPlayer ? 84 : 0, ...(roomy ? { right: 0 } : { left: 0 }) }} />
      )}
    </>
  );
}
