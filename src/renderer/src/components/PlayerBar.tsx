import { useState } from 'react';
import { FileText, ListMusic, Moon, Pause, Play, Radio, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { formatDuration } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { useCoverTint } from '@/lib/coverTint';
import { cx } from '@/lib/cx';
import { pauseHere, useKeepListening, useSilencedNotice } from '@/lib/keepListening';
import { phaseOf, upNext, type Next, type Phase } from '@/lib/playback';
import { splitTitle } from '@/lib/title';
import { nextSentence, nextWords } from '@/lib/upNextText';
import { hasAccounts, isPhone } from '@/platform/bridge';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { radioFollows, usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { HeartButton } from './HeartButton';
import { Record, Sleeve } from './Record';
import { IconButton, Spinner } from './ui';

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

/** Progreso: se puede arrastrar sin saltos. */
export function Progress({ className }: { className?: string }) {
  const phase = usePhase();
  const waiting = phase === 'finding' || phase === 'loading';
  const position = usePlayer((s) => s.state.position);
  // Mientras carga, se enseña lo que dura según el catálogo.
  const duration = usePlayer((s) => s.state.duration || (s.queue[s.index]?.durationSec ?? 0));
  const isAd = usePlayer((s) => s.state.isAd);
  const [scrub, setScrub] = useState<number | null>(null);
  const value = scrub ?? position;
  const pct = duration > 0 ? Math.min(100, (value / duration) * 100) : 0;
  const commit = () => {
    if (scrub !== null) usePlayer.getState().seek(scrub);
    setScrub(null);
  };
  return (
    <div className={cx('num flex w-full min-w-0 items-center gap-3 text-[13.5px] text-ink-3', className)}>
      <span className="min-w-8 text-right">{formatDuration(value) || '0:00'}</span>
      <span className="relative flex min-w-0 flex-1 items-center">
      {waiting && <span aria-hidden className="loading-line pointer-events-none absolute inset-x-0 h-1 rounded-full" />}
      <input
        type="range"
        aria-label="Posición"
        aria-valuetext={`${formatDuration(value) || '0:00'} de ${formatDuration(duration) || '0:00'}`}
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
        className="range w-full"
        style={{ ['--fill' as string]: `${pct}%` }}
      />
      </span>
      <span className="min-w-8">{formatDuration(duration) || '0:00'}</span>
    </div>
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
        'relative grid shrink-0 place-items-center rounded-full bg-ink text-paper transition-transform hover:scale-105 disabled:opacity-40',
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
        style={{ ['--fill' as string]: `${shown}%` }}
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

/** La cola en una línea: qué disco viene. Al pulsarlo, la lista entera. */
function QueueButton() {
  const next = useUpNext();
  const upcoming = usePlayer((s) => Math.max(0, s.queue.length - s.index - 1));
  const open = useUi((s) => s.panel === 'now');
  const { lead, name, artist } = nextWords(next);
  return (
    <button
      type="button"
      aria-pressed={open}
      aria-label={`Cola. ${nextSentence(next)}. ${upcoming} por sonar`}
      title={`${nextSentence(next)}\nLo que suena y la cola (Q)`}
      onClick={() => useUi.getState().togglePanel('now')}
      className={cx('flex h-[52px] w-full max-w-[270px] min-w-0 items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors hover:bg-sunken', open && 'bg-sunken')}
    >
      <ListMusic size={18} aria-hidden className="shrink-0 text-ink-2 lg:hidden" />
      {next.track ? (
        <span key={next.track.id} className="crate size-9 shrink-0 max-xl:hidden">
          <Sleeve src={next.track.thumbnail} videoId={next.track.videoId} alt={next.track.artist} />
        </span>
      ) : (
        <ListMusic size={18} aria-hidden className="mx-[9px] shrink-0 text-ink-3 max-xl:hidden" />
      )}
      <span className="min-w-0 flex-1 leading-tight max-lg:hidden">
        <span className="block truncate text-[12.5px] text-ink-3">{lead}{upcoming > 1 && <span className="max-xl:hidden">, {upcoming} en cola</span>}</span>
        {name && <span className="block truncate text-[14px] text-ink-2"><b className="font-[560] text-ink">{name}</b>{artist ? `, ${artist}` : ''}</span>}
      </span>
    </button>
  );
}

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
  const phase = usePhase();

  if (!current && !upcoming) return null;
  return (
    <footer
      aria-label="Reproductor"
      className="absolute inset-x-7 bottom-5 z-30 grid h-[78px] grid-cols-[minmax(0,1fr)_minmax(260px,1.25fr)_minmax(0,1fr)] items-center gap-4 rounded-2xl border border-line bg-surface pr-4 pl-[10px] shadow-card max-lg:inset-x-4 max-lg:grid-cols-[minmax(0,1fr)_minmax(258px,1.15fr)_auto] max-lg:gap-2 xl:gap-7"
    >
      <Glow src={current?.thumbnail} videoId={current?.videoId} at="520px 150px at 60px 50%" />
      <div className="relative flex min-w-0 items-center gap-3.5">
        {current ? (
          <>
            <button type="button" onClick={() => useUi.getState().togglePanel('now')} className="mr-[26px] shrink-0 rounded-md" title="Ver lo que suena y la cola" aria-label="Ver lo que suena y la cola">
              <Record src={current.thumbnail} videoId={current.videoId} alt={`${current.artist} ${current.title}`} size={58} out={phase === 'playing' || phase === 'paused' ? 0.5 : 0.1} spinning={phase === 'playing'} flight="bar" />
            </button>
            <div className="min-w-0">
              <div className="truncate text-[16px] font-[580] tracking-[-0.01em] text-ink" title={current.title}>{splitTitle(current.title)[0]}</div>
              <div className="flex min-w-0 items-baseline text-[14.5px] text-ink-3">
                <span className="truncate">{current.artist}</span>
                {country && <button type="button" onClick={() => useUi.getState().showSounding()} title={`Ir a ${country.name} en el globo (G)`} className="shrink-0 whitespace-nowrap hover:text-ink max-xl:hidden">, {country.name}{current.countryUnchecked ? '?' : ''}</button>}
                <Status />
              </div>
            </div>
            <HeartButton key={current.id} track={current} favorite={favorite} size={18} hint=" (L)" />
          </>
        ) : (
          <span className="pl-3 text-[15px] text-ink-3">Elige una canción</span>
        )}
      </div>

      <div className="relative flex min-w-0 items-center gap-1">
        <IconButton size="sm" className="max-lg:hidden" label={shuffle ? 'Aleatorio activado (S)' : 'Aleatorio (S)'} active={shuffle} onClick={() => player.toggleShuffle()}><Shuffle size={16} /></IconButton>
        <IconButton label="Anterior (Ctrl ←)" onClick={() => player.previous()} disabled={!current}><SkipBack size={18} className="fill-current" /></IconButton>
        <PlayButton />
        <IconButton label={skip.why === 'end' ? 'Siguiente (Ctrl →): es la última' : `Siguiente (Ctrl →). ${nextSentence(skip)}`} aria-label="Siguiente" onClick={() => void player.next()} disabled={!current}><SkipForward size={18} className="fill-current" /></IconButton>
        <IconButton size="sm" className="max-lg:hidden" label={repeat === 'off' ? 'Repetir (R)' : repeat === 'all' ? 'Repetir todo (R)' : 'Repetir una (R)'} active={repeat !== 'off'} onClick={() => player.cycleRepeat()}>
          {repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
        </IconButton>
        <Progress className="ml-1" />
      </div>

      <div className="relative flex min-w-0 items-center justify-end gap-0.5">
        <span className="mr-1 flex min-w-0 flex-1 justify-end max-lg:flex-none"><QueueButton /></span>
        {hasAccounts && (
          <IconButton label="Radio a partir de esta canción (Mayús R)" className="max-xl:hidden" disabled={!current} onClick={() => current && void player.startRadio(current)}><Radio size={18} /></IconButton>
        )}
        <IconButton label="Sobre la canción (I)" disabled={!current} active={panel === 'info'} onClick={() => (panel === 'info' ? useUi.getState().setPanel(null) : useUi.getState().showInfo(null))}>
          <FileText size={18} />
        </IconButton>
        {/* En el iPhone el volumen es de sus botones: una página no puede tocarlo. */}
        {!isPhone && <Volume />}
      </div>
    </footer>
  );
}

/** Reproductor compacto para pantallas pequeñas. */
export function MiniPlayer() {
  const current = useCurrent();
  const phase = usePhase();
  const next = useUpNext();
  const position = usePlayer((s) => s.state.position);
  const duration = usePlayer((s) => s.state.duration);
  const outside = useKeepListening();
  useSilencedNotice(outside);
  if (!current) return null;
  const waiting = phase === 'finding' || phase === 'loading';
  const out = phase === 'playing' || phase === 'paused';
  const pct = duration > 0 && !waiting ? Math.min(100, (position / duration) * 100) : 0;
  return (
    <div className="relative z-30 shrink-0 border-t border-line bg-paper">
      <Glow src={current.thumbnail} videoId={current.videoId} at="300px 90px at 40px 50%" />
      <div className={cx('mini-progress absolute inset-x-0 -top-px h-0.5', waiting && 'loading-line')}>
        <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <div className="mini-controls relative flex items-center gap-2 px-3 py-2">
        <button type="button" aria-label={`Abrir reproductor, ${current.title} de ${current.artist}`} onClick={() => useUi.getState().setPanel('now')} className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-left">
          <Record src={current.thumbnail} videoId={current.videoId} alt={`${current.artist} ${current.title}`} size={42} out={out ? 0.42 : 0.1} spinning={phase === 'playing'} flight="bar" className={cx('transition-[margin] duration-300', out ? 'mr-4' : 'mr-1')} />
          <div className="min-w-0">
            <div className="truncate text-[14.5px] font-semibold">{splitTitle(current.title)[0]}</div>
            <div className="truncate text-[13px] text-ink-2">{current.artist}</div>
          </div>
          {/* Lo que sigue, solo si cabe. */}
          <div className="ml-auto max-w-[44%] truncate pl-3 text-[12.5px] text-ink-3 max-[559px]:hidden">{nextSentence(next)}</div>
        </button>
        {outside && (
          <a href={outside.url()} target="_blank" rel="noopener noreferrer" aria-label="Seguir con la pantalla apagada, en YouTube Music" title="Seguir con la pantalla apagada"
            className="grid shrink-0 place-items-center rounded-full text-ink-2 active:bg-sunken"
            onClick={(e) => { e.currentTarget.href = outside.url(); pauseHere(); }}><Moon size={18} aria-hidden /></a>
        )}
        <PlayButton size="md" />
        <IconButton label="Siguiente" onClick={() => void usePlayer.getState().next()}><SkipForward size={17} className="fill-current" /></IconButton>
      </div>
    </div>
  );
}
