import { useCallback, useEffect, useRef, useState } from 'react';
import { Play } from '@/components/icons';
import { COUNTRIES, countryByCode } from '@/data/countries';
import { sceneNote } from '@/data/sceneNotes';
import { SCENES } from '@/data/scenes';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { formatKm, scoreGuess, type BlindScore } from '@/lib/blindMap';
import { plural } from '@/lib/format';
import { playFrom } from '@/lib/go';
import { nameWidth } from '@/lib/nameWidth';
import { songOf, type Found } from '@/lib/sceneSongs';
import { useClip } from '@/stores/clip';
import { useKept } from '@/stores/labMemory';
import { canTaste } from '@/stores/taste';
import { useUi } from '@/stores/ui';
import { Record, Vinyl } from '../Record';
import { Button, Combobox, Flag } from '../ui';
import { Board } from './Board';
import { LabHead, LabNote, Mark } from './Lab';

const PLACES = COUNTRIES.filter((c) => c.continent !== 'AN').map((c) => ({ value: c.code, label: c.name })).sort((a, b) => a.label.localeCompare(b.label, 'es'));
const CODES = Object.keys(SCENES).filter((code) => SCENES[code].length && countryByCode(code));
const any = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
/** Escenas que se prueban antes de darse por vencido: no todas tienen una canción comprobada. */
const TRIES = 8;

/** Una canción de cualquier parte del mundo, de alguien que consta que es de ahí. */
async function deal(heard: ReadonlySet<string>, past: readonly string[], alive: () => boolean): Promise<Found | null> {
  const fresh = CODES.filter((code) => !past.includes(code));
  let left = TRIES;
  let first: Found | null = null;
  // Dos a la vez: la mitad de la espera, y la primera que aparece es la que suena.
  const look = async () => {
    while (!first && left-- > 0 && alive()) {
      const code = any(fresh);
      const found = await songOf({ code, style: any(SCENES[code]).label }, { skip: heard, clip: true });
      if (found) return (first ??= found);
    }
    return Promise.reject(new Error('sin canción'));
  };
  return Promise.any([look(), look()]).catch(() => null);
}

/** El globo enseña la respuesta y, si se apostó, la distancia. */
function reveal(code: string, score: BlindScore | 'pass', guess?: string): void {
  const route = score === 'pass' || !guess || guess === code ? { route: [code], marks: [score !== 'pass' && score.exactCountry ? '✓' : '♪'] } : { route: [guess, code], marks: ['Tú', '♪'] };
  useUi.getState().setLabMap({ hush: false, look: code, codes: [code], ...route });
}

/** Suena una canción sin nombre y se apuesta un país. Nada en pantalla la delata hasta entonces. */
export function BlindMap() {
  const [round, setRound] = useKept<Found | null>('blindMap:round', null);
  const [failed, setFailed] = useState(false);
  const [score, setScore] = useKept<BlindScore | 'pass' | null>('blindMap:score', null);
  const [misses, setMisses] = useKept<number[]>('blindMap:misses', []);
  const status = useClip((s) => s.status);
  const mobile = useIsMobile();
  const [heard] = useKept('blindMap:heard', () => new Set<string>());
  const past = useRef<string[]>([]);
  const turn = useRef(0);

  const back = useRef({ round, score });

  const next = useCallback(async (sound: boolean) => {
    const mine = ++turn.current;
    const alive = () => mine === turn.current;
    // Dentro del toque: la canción llega un momento después, y el navegador ya no la dejaría sonar.
    if (sound) useClip.getState().unlock();
    else useClip.getState().stop();
    setRound(null);
    setScore(null);
    setFailed(false);
    useUi.getState().setLabMap({ hush: true, route: undefined, marks: undefined, look: undefined, codes: [] });
    const found = await deal(heard, past.current, alive);
    if (!alive()) return;
    if (!found) return setFailed(true);
    heard.add(found.song.url);
    past.current = [...past.current, found.want.code].slice(-12);
    setRound(found);
    if (sound) useClip.getState().play(found.song.url);
  }, [heard, setRound, setScore]);

  useEffect(() => {
    if (!canTaste) return;
    // Al volver, la ronda sigue como estaba: ni otra canción ni la respuesta a la vista antes de tiempo.
    const { round: mine, score: said } = back.current;
    if (!mine) void next(false);
    else if (said) reveal(mine.want.code, said);
    else useUi.getState().setLabMap({ hush: true, codes: [] });
    return () => {
      turn.current++;
      // Fuera del juego vuelve la barra: se puede estar oyendo otra cosa.
      useUi.getState().setLabMap({ hush: false });
      useClip.getState().stop();
    };
  }, [next]);

  const guess = useCallback((code: string) => {
    if (!round || score) return;
    const result = scoreGuess(round.want.code, code);
    setScore(result);
    setMisses((list) => [...list, result.distanceKm]);
    reveal(round.want.code, result, code);
  }, [round, score, setMisses, setScore]);
  const pass = () => {
    if (!round) return;
    setScore('pass');
    reveal(round.want.code, 'pass');
  };

  const tap = useUi((s) => s.labTap);
  const tapped = useRef(tap);
  useEffect(() => {
    if (!tap || tap === tapped.current) return;
    tapped.current = tap;
    guess(tap.code);
  }, [tap, guess]);

  if (!canTaste) {
    return <div className="pb-4"><LabHead title="Ciego al mapa" /><LabNote>Aquí la música solo puede sonar con su nombre a la vista. Juega desde el navegador o el computador.</LabNote></div>;
  }

  const country = round && score ? countryByCode(round.want.code) : undefined;
  const note = round && score ? sceneNote(round.want.code, round.want.style) : undefined;
  const mean = misses.length ? misses.reduce((a, b) => a + b, 0) / misses.length : 0;
  const hits = misses.filter((km) => km === 0).length;
  const play = () => (status === 'idle' && round ? useClip.getState().play(round.song.url) : useClip.getState().toggle());
  const sounding = status === 'playing' || status === 'loading' ? status : undefined;
  const tally = misses.length > 0 && (
    <p className="num mt-4 text-label text-ink-2 max-md:mt-8 max-md:border-t max-md:border-line max-md:pt-4">{plural(misses.length, 'ronda', 'rondas')}{hits > 0 && `, ${plural(hits, 'acierto', 'aciertos')}`}, a {formatKm(mean)} de media</p>
  );
  return (
    <Board title="Ciego al mapa" lead="Escucha y toca en el globo el país de donde crees que es." aside={tally}>
      <div className={mobile ? 'blind' : 'bet'}>
        <div className="blind-disc" data-open={Boolean(score) || undefined}>
          {score && round
            ? <Record src={round.song.art} alt={round.track.title} out={0.3} spinning={status === 'playing'} />
            : <Vinyl className="w-full" spinning={status === 'playing'} label={<span className="blind-label" />} />}
          <Mark large={mobile} filled going={!round && !failed ? 'loading' : sounding} on={status === 'playing'} disabled={!round} label={sounding ? 'Pausar' : 'Escuchar'} onClick={play} />
        </div>
        {failed && (mobile ? null : <><p role="alert" className="min-w-0 flex-1 text-body text-ink-2">No conseguí una canción para esta ronda. Puede ser la conexión.</p><Button onClick={() => void next(true)}>Reintentar</Button></>)}
        {!score && !failed && (
          <>
            {!mobile && <p className="min-w-0 flex-1 text-title text-ink" role="status">{round ? '¿De dónde es?' : 'Buscando una canción'}<span className="mt-1 block text-label text-ink-2">Toca el país en el globo.</span></p>}
            <div className="flex flex-wrap items-center gap-2 max-md:mt-6">
              <Combobox value="" options={PLACES} emptyLabel={null} placeholder="Elegir de una lista" label="País de tu apuesta" searchPlaceholder="Buscar un país…" onChange={guess} />
              <Button variant="ghost" disabled={!round} onClick={pass}>No tengo idea</Button>
            </div>
          </>
        )}
        {round && score && country && (
          <div aria-live="polite" className="max-md:mt-6 md:contents">
            <div className="min-w-0 md:w-[34%]">
              <p className="text-body text-ink-2">{score === 'pass' ? 'Era de' : score.exactCountry ? 'Acertaste. Es de' : `A ${formatKm(score.distanceKm)} de tu apuesta. Es de`}</p>
              <h2 style={nameWidth(country.name)} className="headline mt-1 text-display text-ink"><Flag code={country.code} height={24} className="mr-3" />{country.name}</h2>
            </div>
            <div className="min-w-0 flex-1 max-md:mt-3">
              <p className="text-body font-medium text-ink">{round.track.title}</p>
              <p className="text-label text-ink-2">{round.track.artist}, {round.want.style}</p>
              {note && <p className="mt-1 max-w-[46ch] text-label text-ink-2 max-md:mt-3 md:line-clamp-2" title={note.line}>{note.line}</p>}
            </div>
            <div className="flex flex-none flex-wrap items-center gap-2 max-md:mt-5 md:flex-col md:items-stretch">
              <Button variant="primary" onClick={() => void next(true)}>Otra canción</Button>
              <Button icon={<Play size={14} aria-hidden className="fill-current" />} onClick={() => playFrom(round.track, [round.track], 'Ciego al mapa')}>Escucharla entera</Button>
            </div>
          </div>
        )}
      </div>
      {failed && mobile && <LabNote alert action="Reintentar" onAction={() => void next(true)}>No conseguí una canción para esta ronda. Puede ser la conexión.</LabNote>}
    </Board>
  );
}
