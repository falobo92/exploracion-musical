import { useState } from 'react';
import {
  Heart,
  ListMusic,
  MonitorPlay,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatDuration } from '@shared/text';
import { cx } from '@/lib/cx';
import { isDesktop } from '@/platform/bridge';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { CountryTag } from './tracks';
import { Cover, IconButton, Sonar } from './ui';

function useCurrent() {
  return usePlayer((s) => s.queue[s.index] ?? null);
}

export function useIsPlaying() {
  return usePlayer((s) => s.state.status === 'playing' || s.state.status === 'buffering' || s.state.status === 'loading');
}

/** Barra de progreso tipo traza de sonar: se puede arrastrar sin saltos. */
function Progress({ className }: { className?: string }) {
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
    <div className={cx('flex w-full items-center gap-3 font-mono text-[10.5px] tabular-nums text-fog', className)}>
      <span className="w-10 text-right">{formatDuration(value)}</span>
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
        className={cx('range flex-1', isAd && '[--color-sonar:var(--color-ember)]')}
        style={{ ['--fill' as string]: `${pct}%` }}
      />
      <span className="w-10">{formatDuration(duration)}</span>
    </div>
  );
}

function PlayButton({ size = 'lg' }: { size?: 'md' | 'lg' }) {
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
      className={cx(
        'relative grid shrink-0 place-items-center rounded-full bg-sonar text-abyss transition-transform duration-150 hover:scale-105 active:scale-95',
        'shadow-[0_0_0_1px_rgb(13_223_242/0.6),0_0_26px_-4px_rgb(13_223_242/0.8)]',
        size === 'lg' ? 'size-11' : 'size-9',
        !hasQueue && 'opacity-60',
      )}
    >
      {waiting && <span className="absolute -inset-1 animate-ping-slow rounded-full border border-sonar/60" />}
      {playing ? <Pause size={size === 'lg' ? 20 : 16} className="fill-abyss" /> : <Play size={size === 'lg' ? 20 : 16} className="ml-0.5 fill-abyss" />}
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
        <Icon size={17} />
      </IconButton>
      <input
        type="range"
        aria-label="Volumen"
        min={0}
        max={100}
        value={shown}
        onChange={(e) => usePlayer.getState().setVolume(Number(e.target.value))}
        className="range w-[92px]"
        style={{ ['--fill' as string]: `${shown}%` }}
      />
    </div>
  );
}

function StatusLine() {
  const resolving = usePlayer((s) => s.resolving);
  const isAd = usePlayer((s) => s.state.isAd);
  const status = usePlayer((s) => s.state.status);
  if (isAd)
    return (
      <span className="rounded-full border border-ember/50 bg-ember/10 px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ember" title="Sin YouTube Premium, YouTube Music muestra anuncios">
        Anuncio
      </span>
    );
  if (resolving)
    return (
      <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-sonar">
        <Sonar size={12} /> Buscando
      </span>
    );
  if (status === 'buffering' || status === 'loading')
    return (
      <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-fog">
        <Sonar size={12} /> Cargando
      </span>
    );
  return null;
}

export function PlayerBar() {
  const current = useCurrent();
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const queueSize = usePlayer((s) => Math.max(0, s.queue.length - s.index - 1));
  const panel = useUi((s) => s.panel);
  const favorite = useLibrary((s) => (current ? s.favorites.some((f) => f.id === current.id) : false));
  const cache = useLibrary((s) => s.artistCountry);
  const player = usePlayer.getState();

  return (
    <footer className="relative z-30 grid h-[84px] shrink-0 grid-cols-[minmax(0,1fr)_minmax(340px,1.3fr)_minmax(0,1fr)] items-center gap-6 border-t border-kelp/50 bg-abyss/90 px-4 backdrop-blur-md">
      <div className="pointer-events-none absolute inset-x-0 -top-px h-px bg-gradient-to-r from-transparent via-sonar/40 to-transparent" />
      {/* Pista actual */}
      <div className="flex min-w-0 items-center gap-3">
        {current ? (
          <>
            <button type="button" onClick={() => useUi.getState().togglePanel('now')} className="shrink-0" title="Ver lo que suena">
              <Cover src={current.thumbnail} alt={`${current.artist} ${current.title}`} size={54} className="ticks" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[14px] font-semibold text-foam">{current.title}</span>
                <StatusLine />
              </div>
              <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-mist">
                <span className="truncate">{current.artist}</span>
                <CountryTag code={countryOfTrack(current, cache)} compact />
              </div>
            </div>
            <IconButton size="sm" label={favorite ? 'Quitar de favoritas (L)' : 'Guardar en favoritas (L)'} onClick={() => useLibrary.getState().toggleFavorite(current)}>
              <Heart size={16} className={favorite ? 'fill-ember text-ember' : ''} />
            </IconButton>
          </>
        ) : (
          <div className="flex items-center gap-3 text-fog">
            <div className="grid size-[54px] place-items-center rounded-lg border border-dashed border-kelp">
              <Sonar size={20} />
            </div>
            <div>
              <div className="label-mono">Sin señal</div>
              <div className="text-[12.5px] text-mist">Elige una canción para empezar</div>
            </div>
          </div>
        )}
      </div>

      {/* Controles */}
      <div className="flex flex-col items-center gap-1">
        <div className="flex items-center gap-2">
          <IconButton size="sm" label={shuffle ? 'Aleatorio activado (S)' : 'Aleatorio (S)'} active={shuffle} onClick={() => player.toggleShuffle()}>
            <Shuffle size={16} />
          </IconButton>
          <IconButton label="Anterior (Ctrl ←)" onClick={() => player.previous()}>
            <SkipBack size={18} className="fill-current" />
          </IconButton>
          <PlayButton />
          <IconButton label="Siguiente (Ctrl →)" onClick={() => void player.next()}>
            <SkipForward size={18} className="fill-current" />
          </IconButton>
          <IconButton
            size="sm"
            label={repeat === 'off' ? 'Repetir (R)' : repeat === 'all' ? 'Repetir todo (R)' : 'Repetir una (R)'}
            active={repeat !== 'off'}
            onClick={() => player.cycleRepeat()}
          >
            {repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
          </IconButton>
        </div>
        <Progress className="max-w-[560px]" />
      </div>

      {/* Extras */}
      <div className="flex items-center justify-end gap-1">
        <IconButton size="sm" label="Radio a partir de esta canción (Shift R)" disabled={!current || !isDesktop} onClick={() => current && void player.startRadio(current)}>
          <Radio size={16} />
        </IconButton>
        <IconButton size="sm" label="Sonando y vídeo (V)" active={panel === 'now'} onClick={() => useUi.getState().togglePanel('now')}>
          <MonitorPlay size={16} />
        </IconButton>
        <span className="relative">
          <IconButton size="sm" label="Cola (Q)" active={panel === 'queue'} onClick={() => useUi.getState().togglePanel('queue')}>
            <ListMusic size={16} />
          </IconButton>
          {queueSize > 0 && (
            <span className="pointer-events-none absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-sonar px-1 font-mono text-[9px] font-semibold text-abyss">
              {queueSize > 99 ? '99' : queueSize}
            </span>
          )}
        </span>
        <div className="ml-2 hidden xl:block">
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
    <div className="relative z-30 mx-2 mb-1.5 overflow-hidden rounded-xl border border-kelp/70 bg-deep/95 backdrop-blur">
      <div className="absolute inset-x-0 top-0 h-[2px] bg-kelp/40">
        <div className="h-full bg-sonar shadow-[0_0_8px_rgb(13_223_242)]" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex items-center gap-3 p-2">
        <button type="button" onClick={() => useUi.getState().setPanel('now')} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Cover src={current.thumbnail} alt={`${current.artist} ${current.title}`} size={42} />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold">{current.title}</div>
            <div className="truncate text-[12px] text-mist">{current.artist}</div>
          </div>
        </button>
        <PlayButton size="md" />
        <IconButton label="Siguiente" onClick={() => void usePlayer.getState().next()}>
          <SkipForward size={18} className="fill-current" />
        </IconButton>
      </div>
    </div>
  );
}

export { Progress, PlayButton, Volume };
