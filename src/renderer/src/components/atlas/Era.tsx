import { useEffect, useMemo, useState, type CSSProperties, type PointerEvent } from 'react';
import { ExternalLink, Play } from '@/components/icons';
import type { Years } from '@shared/searchIntent';
import type { Track } from '@shared/types';
import { COUNTRIES, countryByCode } from '@/data/countries';
import { sceneNote } from '@/data/sceneNotes';
import { SCENES } from '@/data/scenes';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { factsOf, type Fact } from '@/lib/almanac';
import { discsOfYear, type ArchaeologyItem } from '@/lib/archaeology';
import type { ArchiveTrackRef } from '@/lib/archiveAudio';
import { datedTrack, gatherEra } from '@/lib/eraList';
import { audioTurns } from '@/lib/audioFocus';
import { plural } from '@/lib/format';
import { playFrom } from '@/lib/go';
import { growQueue, songOf, type Found } from '@/lib/sceneSongs';
import { scenesIn, scenesToHear, songYears, spanLabel, TIME_DIAL_MIN_YEAR, timeDialMaxYear, yearHistogram, type ActiveScene } from '@/lib/timeDial';
import { bridge } from '@/platform/bridge';
import { useArchiveAudio } from '@/stores/archiveAudio';
import { COUNT_CHOICES, DEFAULT_COUNT } from '@/stores/explore';
import { useKept } from '@/stores/labMemory';
import { playerSelection, usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { TrackList } from '../tracks';
import { Button, Combobox, Flag, Spinner, Toggle } from '../ui';
import { LabHead, LabNote, LabRow, LabTitle, LabWait, Mark, RowArt, useTrackGoing } from './Lab';

const LAST = timeDialMaxYear();
const BINS = yearHistogram(2, { to: LAST });
const SPAN = LAST - TIME_DIAL_MIN_YEAR;
const TICKS = [1920, 1940, 1960, 1980, 2000, LAST];
const at = (year: number) => (year - TIME_DIAL_MIN_YEAR) / SPAN;
const SHOWN = 8;
/** La época de la goma laca: después ya casi no hay discos de 78. */
const LAST_78 = 1958;

/** La regla de los años: cuántas escenas había vivas en cada uno, y la aguja, o las dos, en los tuyos. */
function Dial({ from, to, onSpan }: Years & { onSpan: (span: Years) => void }) {
  const range = from !== to;
  const setFrom = (year: number) => onSpan({ from: Math.min(year, to - 1), to });
  const setTo = (year: number) => onSpan({ from, to: Math.max(year, from + 1) });
  /** Las dos agujas pueden quedar a un par de píxeles: se toma la más cercana al dedo, no la que esté encima. */
  const grab = (e: PointerEvent<HTMLDivElement>) => {
    if (!range || e.button !== 0) return;
    const dial = e.currentTarget;
    const yearAt = (x: number) => {
      const box = dial.getBoundingClientRect();
      return Math.round(TIME_DIAL_MIN_YEAR + Math.min(1, Math.max(0, (x - box.left) / box.width)) * SPAN);
    };
    const first = yearAt(e.clientX);
    const low = Math.abs(first - from) < Math.abs(first - to) || first < from;
    const move = (x: number) => (low ? setFrom(yearAt(x)) : setTo(yearAt(x)));
    e.preventDefault();
    dial.setPointerCapture(e.pointerId);
    dial.querySelectorAll('input')[low ? 0 : 1].focus({ preventScroll: true });
    move(e.clientX);
    const follow = (event: globalThis.PointerEvent) => move(event.clientX);
    const drop = () => {
      dial.removeEventListener('pointermove', follow);
      dial.removeEventListener('lostpointercapture', drop);
    };
    dial.addEventListener('pointermove', follow);
    dial.addEventListener('lostpointercapture', drop);
  };
  const scale = { min: TIME_DIAL_MIN_YEAR, max: LAST, step: 1 };
  return (
    <div className="era-dial" data-range={range || undefined} style={{ '--at': at(from), '--end': at(to) } as CSSProperties} onPointerDown={grab}>
      <input type="range" aria-label={range ? 'Desde el año' : 'Año'} {...scale} value={from} onChange={(e) => (range ? setFrom(Number(e.target.value)) : onSpan({ from: Number(e.target.value), to: Number(e.target.value) }))} />
      {range && <input type="range" aria-label="Hasta el año" {...scale} value={to} onChange={(e) => setTo(Number(e.target.value))} />}
      <div aria-hidden className="era-bars">
        {BINS.map((bin) => <i key={bin.from} data-now={(to >= bin.from && from <= bin.to) || undefined} data-past={(!range && from > bin.to) || undefined} style={{ height: `${Math.max(5, bin.density * 100)}%` }} />)}
      </div>
      <span aria-hidden className="era-needle" />
      {range && <span aria-hidden className="era-needle era-needle-end" />}
      <div aria-hidden className="era-scale num">{TICKS.map((tick) => <span key={tick} style={{ left: `${at(tick) * 100}%` }}>{tick === LAST ? 'Hoy' : tick}</span>)}</div>
    </div>
  );
}

const refOf = (item: ArchaeologyItem): ArchiveTrackRef[] => (item.playable?.kind === 'archive'
  ? [{ id: item.playable.archiveId, title: item.title, artist: item.artist, year: item.year, label: item.label, imageUrl: item.imageUrl, detailsUrl: item.detailsUrl }] : []);

/** Lo que se grabó justo ese año, en los discos que lo guardaron. */
function Recorded({ year, country }: { year: number; country: string }) {
  const [discs, setDiscs] = useState<ArchaeologyItem[]>([]);
  const playing = useArchiveAudio((s) => s.item?.id);
  const status = useArchiveAudio((s) => s.status);
  useEffect(() => {
    let alive = true;
    setDiscs([]);
    // Es un añadido: si el archivo no contesta, la sección no aparece.
    discsOfYear(year, bridge).then((list) => alive && setDiscs(list), () => undefined);
    return () => { alive = false; };
  }, [year]);
  const shown = discs.filter((d) => !country || d.countryCode === country).slice(0, 6);
  if (!shown.length) return null;
  const refs = shown.flatMap(refOf);
  return (
    <section aria-label={`Grabado en ${year}`}>
      <LabTitle>Grabado en {year}</LabTitle>
      <ul>{shown.map((disc, i) => {
        const ref = refs[i];
        const going = playing === ref.id && (status === 'playing' || status === 'loading') ? status : undefined;
        return (
          <LabRow key={disc.id} art={<RowArt round src={disc.imageUrl} name={disc.artist} />} name={disc.title} detail={<Detail place={countryByCode(disc.countryCode)?.name} more={disc.artist} />}>
            <Mark going={going} on={Boolean(going)} label={`${going ? 'Pausar' : 'Escuchar'} ${disc.title}`} onClick={() => { const a = useArchiveAudio.getState(); if (a.item?.id === ref.id) void a.toggle(); else void a.play(ref, refs); }} />
          </LabRow>
        );
      })}</ul>
    </section>
  );
}

/** El país va siempre en el mismo sitio, bajo el nombre; lo demás, en la línea siguiente. */
function Detail({ place, more }: { place?: string; more?: string }) {
  return (
    <>
      {place && <span className="block">{place}</span>}
      {more && <span className="block">{more}</span>}
    </>
  );
}

/** Qué pasaba entonces, con su fuente. */
function Almanac({ from, to, country }: Years & { country: string }) {
  const [state, setState] = useState<Fact[] | 'busy' | 'failed'>('busy');
  const [round, setRound] = useState(0);
  const name = countryByCode(country)?.name;
  useEffect(() => {
    let alive = true;
    setState('busy');
    factsOf(bridge, { from, to }, name).then((facts) => alive && setState(facts), () => alive && setState('failed'));
    return () => { alive = false; };
  }, [from, to, name, round]);
  const where = `${name ? `${name} ` : ''}en ${spanLabel({ from, to })}`;
  if (state === 'busy') return <LabWait rows={2} label={`Buscando efemérides ${where}`} />;
  if (state === 'failed') return <LabNote action="Reintentar" onAction={() => setRound((n) => n + 1)}>Wikipedia no respondió.</LabNote>;
  if (!state.length) return <LabNote>No encontré efemérides {name ? 'de ' : ''}{where} en Wikipedia.</LabNote>;
  return (
    <>
      <ul className="era-facts" aria-label={`Efemérides ${where}`}>
        {state.map((fact) => (
          <li key={fact.text}>
            {from !== to && <span className="num text-note text-ink-3">{fact.year}</span>}
            <span>{fact.text}</span>
          </li>
        ))}
      </ul>
      {/* La fuente, una vez: repetida en cada frase pesaba más que lo que cuenta. */}
      <p className="flex flex-wrap gap-x-3">{[...new Map(state.map((f) => [f.url, f])).values()].map((f) => (
        <a key={f.url} className="era-source" href={f.url} target="_blank" rel="noreferrer">Wikipedia, «{f.source}»<ExternalLink size={12} aria-hidden /></a>
      ))}</p>
    </>
  );
}

const ALMANAC_KEY = 'atlas.era.almanac';
const readAlmanac = () => { try { return localStorage.getItem(ALMANAC_KEY) === '1'; } catch { return false; } };

/** La lista que se reunió, y para qué selección del dial. */
interface EraList {
  key: string;
  title: string;
  asked: number;
  tracks: Track[];
  busy: boolean;
  stopped?: boolean;
}

/** Fuera del componente: la búsqueda sigue al cambiar de pestaña y ha de poder detenerse al volver. */
let round = 0;
/** La última escena tocada: si contesta otra después, no la pisa. */
let pick = 0;

const places = COUNTRIES.filter((c) => SCENES[c.code]?.length).sort((a, b) => a.name.localeCompare(b.name, 'es'))
  .map((c) => ({ value: c.code, label: c.name, prefix: <Flag code={c.code} height={12} /> }));

/** Un año, o unos cuantos, y el mundo como sonaba entonces: el globo escribe sus escenas y aquí se oyen. */
export function Era({ year: first = 1968 }: { year?: number }) {
  const mobile = useIsMobile();
  const [span, setSpan] = useKept<Years>('era:span', { from: first, to: first });
  const [country, setCountry] = useKept('era:country', '');
  const [wanted, setStyle] = useKept('era:style', '');
  const [count, setCount] = useKept<number>('era:count', DEFAULT_COUNT);
  const [list, setList] = useKept<EraList | null>('era:list', null);
  const [songs, setSongs] = useKept<Record<string, Found | 'none' | 'busy'>>('era:songs', {});
  const [turn, setTurn] = useKept('era:turn', 0);
  const [almanac, setAlmanac] = useState(readAlmanac);
  /** Donde se detuvo la aguja: al pasar no se busca nada. */
  const [settled, setSettled] = useState(span);
  const going = useTrackGoing();
  const { from, to } = span;
  const single = from === to;

  const styles = useMemo(() => [...new Set(scenesIn(span, { country }).map((s) => s.label))].sort((a, b) => a.localeCompare(b, 'es')), [span, country]);
  // El estilo elegido se conserva aunque el tramo actual no lo tenga: al volver la aguja, vuelve.
  const style = styles.includes(wanted) ? wanted : '';
  const living = useMemo(() => scenesIn(span, { country, style }), [span, country, style]);
  const dated = living.filter((s) => !s.timeless);
  const lands = new Set(dated.map((s) => s.countryCode)).size;

  useEffect(() => {
    useUi.getState().setLabMap({ year: Math.round((from + to) / 2), codes: [...new Set(living.filter((s) => !s.timeless || country).map((s) => s.countryCode))], look: country || undefined });
  }, [from, to, country, living]);
  useEffect(() => {
    const id = window.setTimeout(() => setSettled(span), 500);
    return () => window.clearTimeout(id);
  }, [span]);

  const tap = useUi((s) => s.labTap);
  useEffect(() => {
    // Un toque ya atendido no pisa lo que se haya elegido después.
    if (!tap || tap.turn === turn) return;
    setTurn(tap.turn);
    setCountry(tap.code);
    setStyle('');
  }, [tap, turn, setTurn, setCountry, setStyle]);

  const when = spanLabel(settled);
  const selection = `${when}|${country}|${style}`;
  const title = [`Dial de época: ${when}`, countryByCode(country)?.name, style].filter(Boolean).join(', ');
  const shown = list?.key === selection ? list : null;
  const stop = () => {
    round++;
    setList((l) => l && { ...l, busy: false, stopped: true });
  };
  // Con otra selección delante, seguir reuniendo la anterior solo gasta y confunde.
  useEffect(() => {
    if (list?.busy && list.key !== selection) stop();
  }, [selection]);

  const scenes = useMemo(() => scenesToHear(settled, SHOWN, { country, style }), [settled, country, style]);
  // Con un año suelto se buscan también los de alrededor: se dice, para que un disco de 1977 no parezca un error.
  const sought = spanLabel(songYears(settled));
  const keyOf = (s: ActiveScene) => `${when}|${s.countryCode}|${s.label}`;
  const seek = (scene: ActiveScene, skip?: ReadonlySet<string>) => songOf({ code: scene.countryCode, style: scene.label }, { years: songYears(settled), skip });

  // Lo que el usuario ponga mientras se busca manda sobre lo que se encuentre: canción, emisora o disco del museo.
  const lastSaid = () => `${playerSelection()}|${audioTurns()}`;

  const one = async (scene: ActiveScene) => {
    const mine = ++pick;
    const before = lastSaid();
    const known = songs[keyOf(scene)];
    if (known === 'busy') return;
    if (known && known !== 'none') return playFrom(known.track, [known.track], title);
    const key = keyOf(scene);
    setSongs((s) => ({ ...s, [key]: 'busy' }));
    const heard = await seek(scene).catch(() => null);
    const track = heard && datedTrack(heard, songYears(settled));
    const found = heard && track ? { ...heard, track } : null;
    setSongs((s) => ({ ...s, [key]: found ?? 'none' }));
    if (found && mine === pick && before === lastSaid()) playFrom(found.track, [found.track], title);
  };

  const gather = async () => {
    const mine = ++round;
    const before = lastSaid();
    pick++;
    const key = selection;
    setList({ key, title, asked: count, tracks: [], busy: true });
    let started = false;
    await gatherEra({
      scenes: scenesToHear(settled, Number.MAX_SAFE_INTEGER, { country, style }),
      count,
      years: songYears(settled),
      find: seek,
      alive: () => mine === round,
      onTrack: (track) => {
        setList((l) => (l?.key === key ? { ...l, tracks: [...l.tracks, track] } : l));
        if (started) return growQueue(title, [track]);
        started = true;
        if (before === lastSaid()) usePlayer.getState().playList([track], 0, title);
      },
    });
    if (mine === round) setList((l) => l && { ...l, busy: false });
  };

  const change = (next: Years) => setSpan(next);
  const toggleAlmanac = (on: boolean) => {
    setAlmanac(on);
    try { localStorage.setItem(ALMANAC_KEY, on ? '1' : '0'); } catch { /* sin almacenamiento: dura lo que la sesión */ }
  };
  const widen = () => {
    const low = Math.max(TIME_DIAL_MIN_YEAR, Math.min(LAST - 7, from - 3));
    change({ from: low, to: low + 7 });
  };
  const middle = Math.round((from + to) / 2);

  return (
    <div className="pb-4">
      <LabHead title="Dial de época" lead="Mueve el año y el globo escribe la música que había entonces." />
      <div className="era-head mt-7">
        <p aria-live="polite" className="num era-year" data-range={!single || undefined}>{spanLabel(span)}</p>
      </div>
      <p className="num mt-2 text-label text-ink-2">
        {!dated.length ? (living.length ? 'Solo quedan las tradiciones de siempre' : 'No tengo escenas de entonces con ese filtro') : `${plural(dated.length, 'escena viva', 'escenas vivas')} en ${plural(lands, 'país', 'países')}`}
      </p>
      <Dial from={from} to={to} onSpan={change} />
      <div className="era-actions">
        {/* Mientras reúne, el mismo sitio sirve para detener. */}
        {shown?.busy
          ? <Button icon={<Spinner size={15} />} onClick={stop}>Detener</Button>
          : <Button variant="primary" disabled={span !== settled || !living.length} icon={<Play size={15} aria-hidden className="fill-current" />} onClick={() => void gather()}>Escuchar {spanLabel(span)}</Button>}
        <div role="group" aria-label="Cuánto tiempo" className="segments ml-auto">
          <button type="button" aria-pressed={single} onClick={() => !single && change({ from: middle, to: middle })}>Un año</button>
          <button type="button" aria-pressed={!single} onClick={() => single && widen()}>Un rango</button>
        </div>
      </div>
      <div className="era-filters">
        <Combobox value={country} options={places} onChange={(code) => { setCountry(code); setStyle(''); }} placeholder="El mundo" label="País" emptyLabel="Todo el mundo" searchPlaceholder="Buscar país…" />
        <Combobox value={style} options={styles.map((s) => ({ value: s, label: s }))} onChange={setStyle} placeholder="Estilos" label="Estilo" emptyLabel="Todos los estilos" searchPlaceholder="Buscar estilo…" />
        <Combobox value={String(count)} options={COUNT_CHOICES.map((n) => ({ value: String(n), label: `${n} canciones` }))} onChange={(n) => setCount(Number(n))} placeholder="Canciones" label="Cuántas canciones" emptyLabel={null} searchable={false} active={count !== DEFAULT_COUNT} display={String(count)} width={180} />
      </div>
      {/* La fila entera es la zona de toque: la etiqueta pasa el toque al interruptor. */}
      <label className="era-almanac">
        <span className="text-label text-ink-2">Efemérides</span>
        <Toggle checked={almanac} onChange={toggleAlmanac} label="Efemérides" />
      </label>
      {almanac && <Almanac from={settled.from} to={settled.to} country={country} />}

      {shown && (shown.tracks.length > 0 || shown.busy) ? (
        <section aria-label="La lista">
          <LabTitle aside={shown.tracks.length > 0 && <Button onClick={() => useUi.getState().openDialog('save', shown.title, shown.tracks)}>Guardar lista</Button>}>
            {shown.tracks.length ? `${plural(shown.tracks.length, 'canción', 'canciones')} de ${sought}` : 'La lista'}
          </LabTitle>
          <TrackList tracks={shown.tracks} label={shown.title} meta={mobile ? (t) => t.year && <span className="num block text-note text-ink-3">{t.year}</span> : undefined} />
          {shown.busy && <LabWait rows={shown.tracks.length ? 1 : 3} label="Buscando canciones" />}
          {!shown.busy && shown.tracks.length < shown.asked && <LabNote>{shown.stopped ? `Detenida en ${shown.tracks.length} de ${shown.asked}.` : `Pediste ${shown.asked}: no encontré más canciones comprobadas de entonces.`}</LabNote>}
        </section>
      ) : (
        <>
          {shown && <LabNote>{shown.stopped ? 'Detenida antes de encontrar canciones.' : 'No encontré canciones comprobadas de entonces. Mueve el año o quita un filtro.'}</LabNote>}
          {scenes.length > 0 && <LabTitle>Qué se oía</LabTitle>}
          <ul>{scenes.map((scene) => {
            const song = songs[keyOf(scene)];
            const found = typeof song === 'object' ? song : undefined;
            const state = song === 'busy' ? 'loading' : going(found?.track.id);
            const note = found ? `${found.track.title}, de ${found.track.artist}` : song === 'none' ? 'No encontré ninguna. Toca para probar otra vez' : sceneNote(scene.countryCode, scene.label)?.line ?? (scene.timeless ? 'Tradición de siempre' : undefined);
            return (
              <LabRow key={keyOf(scene)} art={found ? <RowArt src={found.song.art} name={found.track.artist} /> : <span className="grid w-[52px] shrink-0 place-items-center"><Flag code={scene.countryCode} height={22} /></span>}
                name={scene.label} detail={<Detail place={scene.countryName} more={note} />}>
                <Mark going={state} on={Boolean(state)} label={`${state === 'playing' ? 'Pausar' : 'Escuchar'} ${scene.label} de ${scene.countryName}`} onClick={() => void one(scene)} />
              </LabRow>
            );
          })}</ul>
        </>
      )}
      {settled.from === settled.to && settled.from <= LAST_78 && <Recorded year={settled.from} country={country} />}
    </div>
  );
}
