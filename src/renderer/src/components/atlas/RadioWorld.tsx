import { useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Ellipsis, ExternalLink, MoonStar, Radio, Shuffle } from '@/components/icons';
import type { RadioStation } from '@shared/radioBrowser';
import { COUNTRIES, countryByCode } from '@/data/countries';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { cx } from '@/lib/cx';
import { openPlaceId } from '@/lib/go';
import { stationsByRecency } from '@/lib/librarySync';
import { nameWidth } from '@/lib/nameWidth';
import { countriesInDayPart, localHourOf } from '@/lib/nightNow';
import { useKept } from '@/stores/labMemory';
import { useRow } from '@/hooks/useRow';
import { useLibrary } from '@/stores/library';
import { useRadio } from '@/stores/radio';
import { useUi } from '@/stores/ui';
import { StationHeart } from '../StationHeart';
import { Button, Flag, IconButton, Menu, type MenuItem } from '../ui';
import { Board } from './Board';
import { LabNote, LabRow, LabTitle, LabWait, Mark, RowArt } from './Lab';

/** Más que esto se pliega: las del país no deben quedar fuera de la vista. */
const FEW = 5;
/** En el menú, las más recientes: todas están en la Biblioteca. */
const SHORT = 6;

/** De oeste a este, como gira el mundo: mover la aguja es viajar. */
const BAND = COUNTRIES.filter((c) => c.continent !== 'AN').sort((a, b) => a.lng - b.lng);
const LAST = BAND.length - 1;
const any = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Entre las etiquetas de una emisora vienen datos técnicos y décadas sueltas: no dicen qué se oye. */
const NOT_A_STYLE = /\d|kbps|aac|mp3|^(music|radio|fm)$/i;
/** Donde casi siempre hay emisoras de música: la primera sintonía no debería fallar. */
const SURE = ['CO', 'BR', 'SN', 'TR', 'JP', 'PT', 'GR', 'CU', 'AR', 'MX', 'ID', 'IE', 'MA', 'JM', 'CL', 'IT'];

/** Es una hora solar calculada por longitud: se dice redonda y con «cerca de». */
const hourAt = (code: string): string | undefined => {
  const hour = localHourOf(code);
  if (hour === null) return undefined;
  const h = Math.round(hour) % 24;
  if (h === 0) return 'cerca de la medianoche';
  return h === 1 ? 'cerca de la una de la madrugada' : `cerca de las ${h}:00`;
};

/** Las que guardaste, de cualquier país, a mano en el mismo modo. */
function Saved() {
  const record = useLibrary((s) => s.stations);
  const saved = useMemo(() => stationsByRecency(record), [record]);
  const [all, setAll] = useKept('radio:all', false);
  const active = useRadio((s) => s.active);
  const status = useRadio((s) => s.status);
  if (!saved.length) return null;
  return (
    <>
      <LabTitle aside={saved.length > FEW && <Button size="sm" variant="ghost" className="max-md:min-h-11" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Ver menos' : 'Ver todas'}</Button>}>Tus emisoras</LabTitle>
      <ul>{(all ? saved : saved.slice(0, FEW)).map((station) => {
        const mine = active?.id === station.id;
        const state = mine && (status === 'playing' || status === 'loading') ? status : undefined;
        const name = countryByCode(station.countryCode)?.name ?? station.country;
        const hear = () => (mine && status !== 'error' ? useRadio.getState().toggle() : useRadio.getState().playSaved(station));
        return (
          <LabRow key={station.id} open={mine} onOpen={hear} openLabel={`${state ? 'Pausar' : 'Escuchar'} ${station.name}`} art={<RowArt logo src={station.favicon} name={station.name} />} name={station.name}
            detail={mine && status === 'error' ? 'No responde' : <span className="flex items-center gap-2">{station.countryCode && <Flag code={station.countryCode} height={11} />}{name}</span>}>
            <StationHeart station={station} />
            <Mark going={state} on={Boolean(state)} label={`${state ? 'Pausar' : 'Escuchar'} ${station.name}`} onClick={hear} />
          </LabRow>
        );
      })}</ul>
    </>
  );
}

/** Las emisoras del país, en una fila que se desliza bajo el globo. */
function Shelf({ stations, here, detailOf, stateOf, hear }: {
  stations: RadioStation[];
  here?: string;
  detailOf: (station: RadioStation) => string;
  stateOf: (station: RadioStation) => 'playing' | 'loading' | undefined;
  hear: (station: RadioStation) => void;
}) {
  const row = useRow();
  return (
    <ul ref={row} aria-label="Emisoras" className="board-row">{stations.map((station) => {
      const state = stateOf(station);
      return (
        <li key={station.id} className="station" data-open={here === station.id || undefined}>
          <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => hear(station)}>
            {/* accesible: el nombre del botón incluye lo que se lee en él, también si no responde. */}
            <span className="sr-only">{state ? 'Pausar' : 'Escuchar'}</span>
            <span className="station-art"><RowArt logo src={station.favicon} name={station.name} /></span>
            <span className="min-w-0 flex-1">
              <span className="station-name line-clamp-2 text-label font-medium text-ink">{station.name}</span>
              <span className="block truncate text-note text-ink-3">{state === 'loading' ? 'Sintonizando' : detailOf(station)}</span>
            </span>
          </button>
          <StationHeart station={station} />
        </li>
      );
    })}</ul>
  );
}

/** Lo que se usa de vez en cuando, y tus emisoras guardadas: a un toque, sin ocupar otra fila. */
function MoreRadio({ items }: { items: MenuItem[] }) {
  const record = useLibrary((s) => s.stations);
  const saved = useMemo(() => stationsByRecency(record).slice(0, SHORT), [record]);
  const active = useRadio((s) => s.active?.id);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton ref={setAnchor} label="Más de la radio" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Ellipsis size={17} aria-hidden /></IconButton>
      <Menu anchor={anchor} open={open} onClose={() => setOpen(false)} width={260} items={[
        ...items,
        ...saved.map((station, i) => ({
          label: station.name, icon: station.countryCode ? <Flag code={station.countryCode} height={11} /> : <Radio size={14} aria-hidden />, checked: active === station.id,
          ...(i === 0 && { divider: true, heading: 'Tus emisoras' }), onSelect: () => useRadio.getState().playSaved(station),
        })),
      ]} />
    </>
  );
}

export function RadioWorld({ countryCode }: { countryCode?: string }) {
  const mobile = useIsMobile();
  const { place, stations, loadingStations, active, status, error, failed, tune, play, toggle } = useRadio();
  const [needle, setNeedle] = useState<number | null>(null);
  // El país con el que se abrió se atiende una vez: al volver manda lo que se eligió después.
  const [answered, setAnswered] = useKept<string | undefined>('radio:asked', undefined);
  const settle = useRef<number | undefined>(undefined);

  useEffect(() => {
    const radio = useRadio.getState();
    // Al volver al modo con una emisora puesta, se sigue con ella.
    const asked = countryCode !== undefined && countryCode !== answered;
    // Un momento después: si React monta dos veces, la segunda también ha de saber que se pidió.
    const settled = window.setTimeout(() => setAnswered(countryCode));
    if (asked ? countryCode !== radio.place || !radio.active : !radio.active) void radio.tune((asked ? countryCode : radio.place) ?? any(SURE));
    // Salir corta la búsqueda: si sonaba una guardada, la lista de su país quedó sin llegar.
    else if (radio.place && !radio.stations.length && !radio.loadingStations) void radio.load(radio.place);
    return () => window.clearTimeout(settled);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `answered` cambia aquí mismo: mirarlo repetiría la búsqueda.
  }, [countryCode]);
  useEffect(() => () => {
    window.clearTimeout(settle.current);
    useRadio.getState().cancel();
  }, []);

  const tap = useUi((s) => s.labTap);
  // El toque de antes de salir no vuelve a sintonizar al regresar.
  const seen = useRef(tap);
  useEffect(() => {
    if (tap === seen.current) return;
    seen.current = tap;
    if (tap) void useRadio.getState().tune(tap.code);
  }, [tap]);

  const at = needle ?? Math.max(0, BAND.findIndex((c) => c.code === place));
  const country = needle === null ? countryByCode(place ?? undefined) : BAND[at];
  useEffect(() => {
    if (country) useUi.getState().setLabMap({ look: country.code, codes: [country.code] });
  }, [country]);
  const night = useMemo(() => countriesInDayPart('night').filter((c) => c.continent !== 'AN'), []);

  const drag = (i: number) => {
    setNeedle(i);
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      setNeedle(null);
      void tune(BAND[i].code);
    }, 450);
  };
  const moving = needle !== null;
  const live = status === 'playing' && !moving;
  const here = active && active.countryCode === country?.code ? active : null;
  const word = moving ? 'Buscando señal' : loadingStations || status === 'loading' ? 'Sintonizando' : status === 'error' ? 'No responde' : live ? 'En directo' : 'En pausa';
  const dial = (
      <div className="tuner" data-live={live || undefined} style={{ ['--at' as string]: `${(at / LAST) * 100}%` }}>
        <input type="range" aria-label="Sintonizar un país, de oeste a este" aria-valuetext={country?.name} min={0} max={LAST} value={at} onChange={(e) => drag(Number(e.target.value))} />
        <span aria-hidden className="tuner-needle" />
      </div>
  );
  const where = country && (
    <div className={mobile ? 'mt-6' : 'here'}>
      <h2 style={nameWidth(country.name)} className={cx('headline text-ink', mobile ? 'text-display' : 'truncate text-title')}><Flag code={country.code} height={mobile ? 22 : 15} className="mr-3" />{country.name}</h2>
      <p className="num flex items-center gap-2 text-label text-ink-2 max-md:mt-2"><span role="status" className="on-air flex-none whitespace-nowrap" data-live={live || undefined}>{word}</span>{live && <span className="truncate text-ink-3">Allí son {hourAt(country.code)}</span>}</p>
    </div>
  );
  const buttons = (
    <>
      <Button variant="primary" icon={<Shuffle size={15} aria-hidden />} onClick={() => void tune(any(BAND.filter((c) => c.code !== place && SURE.includes(c.code))).code)}>Otro país</Button>
      <MoreRadio items={[
        { label: 'Donde es de noche', icon: <MoonStar size={14} aria-hidden />, onSelect: () => void tune(any(night.filter((c) => c.code !== place)).code) },
        ...(country ? [{ label: `Conocer ${country.name}`, icon: <Compass size={14} aria-hidden />, onSelect: () => { useUi.getState().closeLab(); openPlaceId(country.code); } }] : []),
      ]} />
    </>
  );
  const problem = failed ? <LabNote alert action="Reintentar" onAction={() => place && void tune(place)}>{error}</LabNote>
    : !loadingStations && place && !stations.length ? <LabNote action="Probar otro país" onAction={() => void tune(any(SURE))}>No encontré emisoras de música de {country?.name} que se puedan oír aquí.</LabNote> : null;
  const detailOf = (station: RadioStation) => (active?.id === station.id && status === 'error' ? 'No responde' : station.state || capital(station.tags.find((tag) => !NOT_A_STYLE.test(tag)) ?? 'música'));
  const stateOf = (station: RadioStation) => (active?.id === station.id && (status === 'playing' || status === 'loading') ? status : undefined);
  const hear = (station: RadioStation) => (active?.id === station.id && status !== 'error' ? toggle() : play(station));

  if (!mobile) return (
    <Board title="Radio del mundo" lead="Toca un país en el globo y suena lo que se escucha allí ahora.">
      <div className="trip-head">{where}{dial}{buttons}</div>
      <div className="band">
        {moving || loadingStations ? <p role="status" className="text-label text-ink-3">Buscando emisoras</p> : problem ?? <Shelf stations={stations} here={here?.id} detailOf={detailOf} stateOf={stateOf} hear={hear} />}
      </div>
    </Board>
  );
  return (
    <Board title="Radio del mundo" lead="Toca un país en el globo y suena lo que se escucha allí ahora.">
      {dial}
      {where}
      <div className="mt-5 flex flex-wrap items-center gap-2">{buttons}</div>
      {!moving && <>
        <Saved />
        {stations.length > 0 && <LabTitle>Emisoras</LabTitle>}
        {loadingStations ? <LabWait rows={3} label="Buscando emisoras" /> : problem}
        <ul>{stations.map((station) => {
          const mine = here?.id === station.id;
          return (
            <LabRow key={station.id} open={mine} art={<RowArt logo src={station.favicon} name={station.name} />} name={station.name} detail={detailOf(station)}>
              {mine && station.homepage && <a className="grid size-9 place-items-center text-ink-3 hover:text-ink max-md:size-11" href={station.homepage} target="_blank" rel="noreferrer" aria-label={`Página de ${station.name}`} title="Su página"><ExternalLink size={15} aria-hidden /></a>}
              <StationHeart station={station} />
              <Mark going={stateOf(station)} on={Boolean(stateOf(station))} label={`${stateOf(station) ? 'Pausar' : 'Escuchar'} ${station.name}`} onClick={() => hear(station)} />
            </LabRow>
          );
        })}</ul>
      </>}
    </Board>
  );
}
