import { useState } from 'react';
import { Heart, ListMusic, Music2, Pause, Play, Radio, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Sparkles, Volume1, Volume2, VolumeX } from 'lucide-react';
import { formatDuration } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { cx } from '@/lib/cx';
import { isDesktop } from '@/platform/bridge';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { Cover, IconButton, Spinner } from './ui';

function useCurrent() {
  return usePlayer((s) => s.queue[s.index] ?? null);
}

/** Progreso: se puede arrastrar sin saltos. */
export function Progress({ className }: { className?: string }) {
  const position = usePlayer((s) => s.state.position);
  const duration = usePlayer((s) => s.state.duration);
  const isAd = usePlayer((s) => s.state.isAd);
  const [scrub, setScrub] = useState<number | null>(null);
  const value = scrub ?? position;
  const pct = duration > 0 ? Math.min(100, (value / duration) * 100) : 0;
  const commit = () => {
    if (scrub !== null) usePlayer.getState().seek(scrub);
    setScrub(null);
  };
  return (
    <div className={cx('num flex w-full items-center gap-3 text-[11px] text-ink-3', className)}>
      <span className="min-w-8 text-right">{formatDuration(value) || '0:00'}</span>
      <input
        type="range"
        aria-label="Posición"
        min={0}
        max={Math.max(1, duration)}
        step={0.5}
        value={value}
        disabled={!duration || isAd}
        onChange={(e) => setScrub(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={() => setScrub(null)}
        className="range flex-1 [--range-fill:var(--accent)]"
        style={{ ['--fill' as string]: `${pct}%` }}
      />
      <span className="min-w-8">{formatDuration(duration) || '0:00'}</span>
    </div>
  );
}

export function PlayButton({ size = 'lg' }: { size?: 'md' | 'lg' }) {
  const status = usePlayer((s) => s.state.status);
  const resolving = usePlayer((s) => s.resolving);
  const hasQueue = usePlayer((s) => s.queue.length > 0);
  const playing = status === 'playing';
  const waiting = resolving || status === 'loading' || status === 'buffering';
  return (
    <button
      type="button"
      onClick={() => usePlayer.getState().toggle()}
      aria-label={playing ? 'Pausar' : 'Reproducir'}
      title={playing ? 'Pausar (Espacio)' : 'Reproducir (Espacio)'}
      disabled={!hasQueue}
      className={cx(
        'relative grid shrink-0 place-items-center rounded-full bg-ink text-paper transition-transform duration-150 hover:scale-[1.04] active:scale-95 disabled:opacity-60 disabled:hover:scale-100',
        size === 'lg' ? 'size-10' : 'size-9',
      )}
    >
      {waiting ? <Spinner size={16} className="border-paper/30 border-t-paper" /> : playing ? <Pause size={16} className="fill-current" /> : <Play size={16} className="ml-0.5 fill-current" />}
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
        className="range w-14 min-[860px]:w-[84px]"
        style={{ ['--fill' as string]: `${shown}%` }}
      />
    </div>
  );
}

function Status() {
  const resolving = usePlayer((s) => s.resolving);
  const isAd = usePlayer((s) => s.state.isAd);
  if (isAd) return <span className="text-[11.5px] text-ink-3" title="Sin YouTube Premium, YouTube Music muestra anuncios">· anuncio</span>;
  if (resolving) return <span className="text-[11.5px] text-ink-3">· buscando…</span>;
  return null;
}

export function PlayerBar() {
  const current = useCurrent();
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const upcoming = usePlayer((s) => Math.max(0, s.queue.length - s.index - 1));
  const panel = useUi((s) => s.panel);
  const favorite = useLibrary((s) => (current ? s.favorites.some((f) => f.id === current.id) : false));
  const cache = useLibrary((s) => s.artistCountry);
  const player = usePlayer.getState();
  const place = current ? countryByCode(countryOfTrack(current, cache))?.name : undefined;

  return (
    <footer aria-label="Reproductor" className="relative z-30 grid h-[82px] shrink-0 grid-cols-[minmax(0,1fr)_minmax(240px,1.25fr)_minmax(0,1fr)] items-center gap-3 border-t border-line bg-surface px-4 lg:gap-6 lg:px-7">
      <div className="flex min-w-0 items-center gap-3">
        {current ? (
          <>
            <button type="button" onClick={() => useUi.getState().togglePanel('now')} className="shrink-0 rounded-md" title="Ver lo que suena y la cola">
              <Cover src={current.thumbnail} alt={`${current.artist} ${current.title}`} size={48} rounded="rounded-lg" />
            </button>
            <div className="min-w-0">
              <div className="truncate text-[14px] font-medium text-ink">{current.title}</div>
              <div className="flex min-w-0 items-center gap-1 text-[12.5px] text-ink-2">
                <span className="truncate">{current.artist}</span>
                {place && <span className="max-w-[48%] shrink-0 truncate text-ink-3 max-lg:hidden">· {place}</span>}
                <Status />
              </div>
            </div>
            <IconButton size="sm" label={favorite ? 'Quitar de favoritas (L)' : 'Guardar en favoritas (L)'} onClick={() => useLibrary.getState().toggleFavorite(current)}>
              <Heart size={15} className={favorite ? 'fill-accent text-accent' : ''} />
            </IconButton>
          </>
        ) : (
          <>
            <span className="grid size-12 shrink-0 place-items-center rounded-lg border border-line bg-sunken text-ink-3" aria-hidden>
              <Music2 size={20} />
            </span>
            <span className="text-[13px] font-medium text-ink-3">Elige una canción</span>
          </>
        )}
      </div>

      <div className="flex min-w-0 flex-col items-center gap-1">
        <div className="flex items-center gap-1.5">
          <IconButton size="sm" label={shuffle ? 'Aleatorio activado (S)' : 'Aleatorio (S)'} active={shuffle} onClick={() => player.toggleShuffle()}>
            <Shuffle size={15} />
          </IconButton>
          <IconButton label="Anterior (Ctrl ←)" onClick={() => player.previous()} disabled={!current}>
            <SkipBack size={17} className="fill-current" />
          </IconButton>
          <PlayButton />
          <IconButton label="Siguiente (Ctrl →)" onClick={() => void player.next()} disabled={!current}>
            <SkipForward size={17} className="fill-current" />
          </IconButton>
          <IconButton
            size="sm"
            label={repeat === 'off' ? 'Repetir (R)' : repeat === 'all' ? 'Repetir todo (R)' : 'Repetir una (R)'}
            active={repeat !== 'off'}
            onClick={() => player.cycleRepeat()}
          >
            {repeat === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
          </IconButton>
        </div>
        <Progress className="max-w-[520px]" />
      </div>

      <div className="flex items-center justify-end min-[900px]:gap-1">
        <IconButton size="sm" label="Radio a partir de esta canción (Shift R)" disabled={!current || !isDesktop} onClick={() => current && void player.startRadio(current)}>
          <Radio size={15} />
        </IconButton>
        <IconButton
          size="sm"
          label="Sobre la canción: historia y curiosidades (I)"
          disabled={!current}
          active={panel === 'info'}
          onClick={() => (panel === 'info' ? useUi.getState().setPanel(null) : useUi.getState().showInfo(null))}
        >
          <Sparkles size={15} />
        </IconButton>
        <span className="relative">
          <IconButton size="sm" label="Sonando, vídeo y cola (Q)" active={panel === 'now'} onClick={() => useUi.getState().togglePanel('now')}>
            <ListMusic size={16} />
          </IconButton>
          {upcoming > 0 && (
            <span className="num pointer-events-none absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9.5px] font-semibold text-accent-ink">
              {upcoming > 99 ? '99' : upcoming}
            </span>
          )}
        </span>
        <div className="ml-1 border-l border-line pl-1 min-[900px]:ml-2 min-[900px]:pl-3">
          <Volume />
        </div>
      </div>
    </footer>
  );
}

/** Reproductor compacto para pantallas pequeñas. */
export function MiniPlayer() {
  const current = useCurrent();
  const position = usePlayer((s) => s.state.position);
  const duration = usePlayer((s) => s.state.duration);
  if (!current) return null;
  const pct = duration > 0 ? (position / duration) * 100 : 0;
  return (
    <div className="relative z-30 shrink-0 border-t border-line bg-surface">
      <div className="absolute inset-x-0 top-0 h-[2px] bg-line">
        <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex items-center gap-3 px-3 py-2">
        <button type="button" onClick={() => useUi.getState().setPanel('now')} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Cover src={current.thumbnail} alt={`${current.artist} ${current.title}`} size={40} />
          <div className="min-w-0">
            <div className="truncate text-[13.5px] font-medium">{current.title}</div>
            <div className="truncate text-[12px] text-ink-2">{current.artist}</div>
          </div>
        </button>
        <PlayButton size="md" />
        <IconButton label="Siguiente" onClick={() => void usePlayer.getState().next()}>
          <SkipForward size={17} className="fill-current" />
        </IconButton>
      </div>
    </div>
  );
}
