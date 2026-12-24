import { useEffect, useMemo, useState } from 'react';
import { Play, Shuffle } from '@/components/icons';
import { countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { growQueue, songsOf, type Found } from '@/lib/sceneSongs';
import { interleaveSides, SIDE_BY_SIDE_PRESETS, sideInfo, type SideChoice } from '@/lib/sideBySide';
import { usePlayer } from '@/stores/player';
import { useKept } from '@/stores/labMemory';
import { useUi } from '@/stores/ui';
import { Button, Combobox, Flag, Spinner } from '../ui';
import { LabHead, LabNote, LabRow, LabTitle, LabWait, Mark, RowArt, useTrackGoing } from './Lab';

type Side = 'A' | 'B';
type Pair = Record<Side, Required<SideChoice>>;

const PLACES = Object.keys(SCENES).filter((code) => SCENES[code].length && countryByCode(code)).map((code) => ({ value: code, label: countryByCode(code)!.name })).sort((a, b) => a.label.localeCompare(b.label, 'es'));
const fill = (side: SideChoice): Required<SideChoice> => ({ countryCode: side.countryCode, scene: side.scene ?? SCENES[side.countryCode][0].label });
const PAIRS = SIDE_BY_SIDE_PRESETS.map((p) => ({ id: p.id, name: p.title, about: p.subtitle, pair: { A: fill(p.sideA), B: fill(p.sideB) } as Pair }));
const same = (a: Pair, b: Pair) => (['A', 'B'] as const).every((s) => a[s].countryCode === b[s].countryCode && a[s].scene === b[s].scene);
const any = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
const EACH = 4;

/** Dos escenas que se contestan: una canción de cada lado, por turnos. */
export function SideBySide() {
  const [pair, setPair] = useKept<Pair>('sideBySide:pair', () => any(PAIRS).pair);
  const [found, setFound] = useState<Record<Side, Found[] | null>>({ A: null, B: null });
  const [done, setDone] = useState<Record<Side, boolean>>({ A: false, B: false });
  const [waiting, setWaiting] = useState(false);
  const [cache] = useKept('sideBySide:songs', () => new Map<string, Found[]>());
  const going = useTrackGoing();

  useEffect(() => {
    let alive = true;
    setWaiting(false);
    for (const side of ['A', 'B'] as const) {
      const { countryCode, scene } = pair[side];
      const key = `${countryCode}|${scene}`;
      const known = cache.get(key);
      setFound((f) => ({ ...f, [side]: known ?? null }));
      setDone((d) => ({ ...d, [side]: Boolean(known) }));
      if (known) continue;
      void songsOf({ code: countryCode, style: scene }, EACH, (soFar) => { if (alive) setFound((f) => ({ ...f, [side]: soFar })); }).then((list) => {
        if (list.length) cache.set(key, list);
        if (!alive) return;
        setFound((f) => ({ ...f, [side]: list }));
        setDone((d) => ({ ...d, [side]: true }));
      });
    }
    useUi.getState().setLabMap({ route: [pair.A.countryCode, pair.B.countryCode], marks: ['A', 'B'], look: undefined });
    return () => { alive = false; };
  }, [pair, cache]);

  const settled = done.A && done.B;
  const list = useMemo(() => {
    if (!found.A || !found.B) return [];
    const art = new Map([...found.A, ...found.B].map((f) => [f.track.id, f.song.art]));
    // Por turnos de verdad: si de un lado hay menos, el otro no sigue solo.
    const least = Math.min(found.A.length, found.B.length);
    const most = least ? least + 1 : EACH;
    return interleaveSides(found.A.slice(0, most).map((f) => f.track), found.B.slice(0, most).map((f) => f.track)).map((x) => ({ ...x, art: art.get(x.track.id) }));
  }, [found]);
  const label = `${pair.A.scene} y ${pair.B.scene}`;
  const start = (at = 0) => usePlayer.getState().playList(list.map((x) => x.track), at, label);
  useEffect(() => {
    // Lo que llega después se suma a lo que ya suena.
    growQueue(label, list.map((x) => x.track));
    if (!waiting || (!list.length && !settled)) return;
    setWaiting(false);
    if (list.length) start();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- espera a que termine la búsqueda en curso.
  }, [waiting, settled, list]);

  const about = PAIRS.find((p) => same(p.pair, pair))?.about;
  const sideOf = (side: Side) => {
    const { countryCode, scene } = pair[side];
    const info = sideInfo(pair[side]);
    return (
      <div key={side}>
        <p className="flex items-center gap-2.5 text-label text-ink-2"><span className="side-mark" data-side={side}>{side}</span><Flag code={countryCode} height={13} />
          <Combobox inline value={countryCode} options={PLACES} emptyLabel={null} placeholder="País" label={`País del lado ${side}`} searchPlaceholder="Buscar un país…" onChange={(code) => setPair({ ...pair, [side]: fill({ countryCode: code }) })} /></p>
        <p className="mt-3 text-lead leading-snug"><Combobox inline value={scene} options={SCENES[countryCode].map((s) => ({ value: s.label, label: s.label }))} searchable={false} emptyLabel={null} placeholder="Escena" label={`Escena del lado ${side}`} onChange={(next) => setPair({ ...pair, [side]: { countryCode, scene: next } })} /></p>
        {!about && info.note && <p className="mt-2 text-label text-ink-2">{info.note}</p>}
        {found[side]?.length === 0 && <p className="mt-2 text-label text-ink-3">Sin canciones comprobadas</p>}
      </div>
    );
  };
  return (
    <div className="pb-4">
      <LabHead title="Lado A, lado B" lead="Dos escenas que se parecen sin conocerse, una canción de cada una por turnos." />
      <div className="sides">{sideOf('A')}{sideOf('B')}</div>
      {about && <p className="mt-4 max-w-[50ch] text-label text-ink-2">{about}</p>}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={waiting || (settled && !list.length)} icon={waiting ? <Spinner size={15} /> : <Play size={15} aria-hidden className="fill-current" />} onClick={() => (list.length ? start() : setWaiting(true))}>{waiting ? 'Buscando las canciones' : 'Escuchar por turnos'}</Button>
        <Button icon={<Shuffle size={15} aria-hidden />} onClick={() => setPair(any(PAIRS.filter((p) => !same(p.pair, pair))).pair)}>Otra pareja</Button>
      </div>
      {!settled && !list.length && <LabWait label="Buscando canciones de los dos lados" />}
      {settled && !list.length && <LabNote action="Reintentar" onAction={() => setPair({ ...pair })}>No encontré canciones comprobadas de estas escenas. Prueba con otra pareja.</LabNote>}
      {list.length > 0 && <>
        <LabTitle>Por turnos</LabTitle>
        <ul>{list.map(({ track, side, art }, i) => {
          const state = going(track.id);
          return (
            <LabRow key={track.id} open={Boolean(state)} art={<><span className="side-mark" data-side={side}>{side}</span><RowArt src={art} name={track.artist} /></>} name={track.title} detail={track.artist} aside={countryByCode(track.countryCode ?? track.countryHint)?.name}>
              <Mark going={state} on={Boolean(state)} label={`${state === 'playing' ? 'Pausar' : 'Escuchar'} ${track.title}`} onClick={() => (state ? usePlayer.getState().toggle() : start(i))} />
            </LabRow>
          );
        })}</ul>
      </>}
    </div>
  );
}
