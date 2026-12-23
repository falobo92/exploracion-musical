import { useState } from 'react';
import { ListMusic, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { formatDuration } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { useCoverTint } from '@/lib/coverTint';
import { cx } from '@/lib/cx';
import { phaseOf, upNext, type Next, type Phase } from '@/lib/playback';
import { splitTitle } from '@/lib/title';
import { nextSentence, nextWords } from '@/lib/upNextText';
import { isPhone } from '@/platform/bridge';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { radioFollows, usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { HeartButton } from './HeartButton';
import { Artwork, IconButton, SleevePrint, Spinner } from './ui';

function useCurrent() {
  return usePlayer((s) => s.queue[s.index] ?? null);
}

export function usePhase(): Phase {
  return usePlayer(phaseOf);
}

/** Lo que sonará después; con `skip`, si pulsas «Siguiente». */
export function useUpNext(skip = false): Next {
  // La radio al terminar se puede apagar en Ajustes: cambia lo que sigue.
  useSettings((s) => s.continueWithRadio);
  const radio = radioFollows();
  return usePlayer(useShallow((s) => upNext(s, radio, skip)));
}

/** La luz de la portada que suena, sobre lo que la rodea. */
export function Glow({ src, videoId, at }: { src?: string; videoId?: string; at: string }) {
  const tint = useCoverTint(src, videoId);
  return <span aria-hidden className="glow" data-on={tint ? '' : undefined} style={{ background: `radial-gradient(${at}, color-mix(in srgb, ${tint ?? 'transparent'} var(--tint-mix), transparent), transparent 72%)` }} />;
}

/** Por dónde va la canción, y la orden de saltar a otro punto. Mientras se arrastra no se mueve sola. */
function useScrub() {
  const phase = usePhase();
  const waiting = phase === 'finding' || phase === 'loading';
  const position = usePlayer((s) => s.state.position);
  // Mientras carga, se enseña lo que dura según el catálogo.
  const duration = usePlayer((s) => s.state.duration || (s.queue[s.index]?.durationSec ?? 0));
  const isAd = usePlayer((s) => s.state.isAd);
  const [scrub, setScrub] = useState<number | null>(null);
  const value = scrub ?? position;
  const commit = () => {
    if (scrub !== null) usePlayer.getState().seek(scrub);
    setScrub(null);
  };
  const now = formatDuration(value) || '0:00';
  const total = formatDuration(duration) || '0:00';
  const slider = (className: string) => (
    <input
      type="range"
      aria-label="Posición"
      aria-valuetext={`${now} de ${total}`}
      min={0}
      max={Math.max(1, duration)}
      step={0.5}
      value={value}
      disabled={!duration || isAd || waiting}
      onChange={(e) => setScrub(Number(e.target.value))}
      onPointerUp={commit}
      onPointerCancel={() => setScrub(null)}
      onKeyUp={commit}
      onBlur={() => setScrub(null)}
      className={className}
      style={{ ['--fill' as string]: `${duration > 0 ? Math.min(100, (value / duration) * 100) : 0}%` }}
    />
  );
  return { now, total, waiting, slider };
}

/** Progreso con sus tiempos debajo, a los extremos. */
export function Progress({ className }: { className?: string }) {
  const { now, total, waiting, slider } = useScrub();
  return (
    <div className={cx('w-full min-w-0', className)}>
      <span className="relative flex items-center">
        {waiting && <span aria-hidden className="loading-line pointer-events-none absolute inset-x-0 h-1 rounded-full" />}
        {slider('range w-full')}
      </span>
      <span aria-hidden className="num flex justify-between text-note text-ink-3"><span>{now}</span><span>{total}</span></span>
    </div>
  );
}

/** En la barra, el progreso es su borde de arriba: una sola línea de lado a lado. */
function Edge() {
  const { now, total, waiting, slider } = useScrub();
  return (
    <>
      <span className="player-edge">
        {waiting && <span aria-hidden className="loading-line pointer-events-none absolute inset-x-0 top-[7px] h-0.5" />}
        {slider('range w-full')}
      </span>
      <span aria-hidden className="num shrink-0 text-note text-ink-3 max-lg:hidden">{now} / {total}</span>
    </>
  );
}

export function PlayButton({ size = 'lg' }: { size?: 'md' | 'lg' }) {
  const phase = usePhase();
  const hasQueue = usePlayer((s) => s.queue.length > 0);
  const playing = phase === 'playing';
  const waiting = phase === 'finding' || phase === 'loading';
  // Mientras llega, pulsarlo detiene: el nombre dice lo que va a hacer.
  const stops = playing || waiting;
  return (
    <button
      type="button"
      onClick={() => usePlayer.getState().toggle()}
      aria-label={stops ? 'Pausar' : 'Reproducir'}
      title={stops ? 'Pausar (Espacio)' : 'Reproducir (Espacio)'}
      disabled={!hasQueue}
      className={cx(
        'relative grid shrink-0 place-items-center rounded-full bg-cta text-cta-ink transition-transform hover:scale-105 disabled:opacity-40',
        size === 'lg' ? 'size-[46px]' : 'size-10',
      )}
    >
      {waiting ? <Spinner size={17} /> : playing ? <Pause size={18} className="fill-current" /> : <Play size={18} className="ml-0.5 fill-current" />}
    </button>
  );
}

function Volume() {
  const volume = useSettings((s) => s.volume);
  const muted = useSettings((s) => s.muted);
  const Icon = muted || volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;
  const shown = muted ? 0 : volume;
  return (
    <div className="flex items-center gap-1">
      <IconButton size="sm" label={muted ? 'Activar sonido (M)' : 'Silenciar (M)'} onClick={() => usePlayer.getState().toggleMute()}>
        <Icon size={16} />
      </IconButton>
      <input
        type="range"
        aria-label="Volumen"
        min={0}
        max={100}
        value={shown}
        onChange={(e) => usePlayer.getState().setVolume(Number(e.target.value))}
        className="range w-14 xl:w-[84px]"
        style={{ ['--fill' as string]: `${shown}%`, ['--range-fill' as string]: 'var(--ink-2)' }}
      />
    </div>
  );
}

/** En lugar del artista mientras no suena: qué se está haciendo. */
function Status() {
  const phase = usePhase();
  const isAd = usePlayer((s) => s.state.isAd);
  if (isAd) return <span className="shrink-0 text-ink-3" title="Sin YouTube Premium, YouTube Music muestra anuncios">, anuncio</span>;
  if (phase === 'finding') return <span className="truncate text-accent-text">, buscando en YouTube Music…</span>;
  if (phase === 'loading') return <span className="truncate text-accent-text">, cargando…</span>;
  return null;
}

/** Qué viene después; al pulsarlo, la cola entera. */
function QueueButton() {
  const next = useUpNext();
  const upcoming = usePlayer((s) => Math.max(0, s.queue.length - s.index - 1));
  const open = useUi((s) => s.panel === 'now');
  const { lead, name } = nextWords(next);
  return (
    <button
      type="button"
      aria-pressed={open}
      aria-label={`${lead}${name ? ` ${name}` : ''}. Abrir la cola, ${upcoming} por sonar`}
      title={`${nextSentence(next)}\nLo que suena y la cola (Q)`}
      onClick={() => useUi.getState().togglePanel('now')}
      className={cx('flex h-11 min-w-0 items-center gap-2.5 rounded-lg px-3 text-left transition-colors hover:bg-sunken', open && 'bg-sunken')}
    >
      <ListMusic size={18} aria-hidden className={cx('shrink-0', open ? 'text-ink' : 'text-ink-2')} />
      <span className="min-w-0 truncate text-note text-ink-3 max-xl:hidden">{lead}{name && <> <span className="text-ink-2">{name}</span></>}</span>
    </button>
  );
}

/** Un solo sitio para lo que suena: qué es, los mandos y qué sigue. */
export function PlayerBar() {
  const current = useCurrent();
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const upcoming = usePlayer((s) => Math.max(0, s.queue.length - s.index - 1));
  const panel = useUi((s) => s.panel);
  const skip = useUpNext(true);
  const favorite = useLibrary((s) => (current ? s.favorites.some((f) => f.id === current.id) : false));
  const cache = useLibrary((s) => s.artistCountry);
  const player = usePlayer.getState();
  const country = current ? countryByCode(countryOfTrack(current, cache)) : undefined;

  if (!current && !upcoming) return null;
  return (
    <footer aria-label="Reproductor" className="player-bar">
      <div className="relative flex min-w-0 items-center gap-3.5">
        {current ? (
          <>
            <button type="button" onClick={() => (panel === 'info' ? useUi.getState().setPanel(null) : useUi.getState().showInfo(null))} className="player-cover" data-flight="bar" title="Ver el disco y su historia (I)" aria-label="Ver el disco y su historia">
              <Artwork src={current.thumbnail} videoId={current.videoId} className="size-full object-cover" fallback={<SleevePrint name={current.artist} id={current.id} />} />
            </button>
            <div className="min-w-0">
              <div className="truncate text-body leading-snug font-[600] tracking-[-0.015em] text-ink" title={current.title}>{splitTitle(current.title)[0]}</div>
              <div className="flex min-w-0 items-baseline gap-1.5 text-note text-ink-2">
                <span className="truncate">{current.artist}</span>
                {country && (
                  <button type="button" onClick={() => useUi.getState().showSounding()} title={`Volar a ${country.name} en el globo (G)`} className="link min-h-6 shrink-0 whitespace-nowrap text-ink-3 hover:text-ink max-xl:hidden">
                    {country.name}{current.countryUnchecked ? '?' : ''}
                  </button>
                )}
                <Status />
              </div>
            </div>
            <HeartButton key={current.id} track={current} favorite={favorite} size={18} hint=" (L)" />
          </>
        ) : (
          <span className="text-body text-ink-3">Elige una canción</span>
        )}
      </div>

      <div className="flex items-center justify-center gap-2">
        <IconButton size="sm" className="max-lg:hidden" label={shuffle ? 'Aleatorio activado (S)' : 'Aleatorio (S)'} active={shuffle} onClick={() => player.toggleShuffle()}><Shuffle size={16} /></IconButton>
        <IconButton label="Anterior (Ctrl ←)" onClick={() => player.previous()} disabled={!current}><SkipBack size={19} className="fill-current" /></IconButton>
        <PlayButton />
        <IconButton label={skip.why === 'end' ? 'Siguiente (Ctrl →): es la última' : `Siguiente (Ctrl →). ${nextSentence(skip)}`} aria-label="Siguiente" onClick={() => void player.next()} disabled={!current}><SkipForward size={19} className="fill-current" /></IconButton>
        <IconButton size="sm" className="max-lg:hidden" label={repeat === 'off' ? 'Repetir (R)' : repeat === 'all' ? 'Repetir todo (R)' : 'Repetir una (R)'} active={repeat !== 'off'} onClick={() => player.cycleRepeat()}>
          {repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
        </IconButton>
      </div>

      <div className="flex min-w-0 items-center justify-end gap-3">
        <Edge />
        <QueueButton />
        {/* En el iPhone el volumen es de sus botones: una página no puede tocarlo. */}
        {!isPhone && <Volume />}
      </div>
    </footer>
  );
}
