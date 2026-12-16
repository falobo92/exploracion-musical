import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ExternalLink, GripVertical, Heart, ListX, Radio, Save, Shuffle, SkipBack, SkipForward, ThumbsUp, X } from 'lucide-react';
import type { Track } from '@shared/types';
import { formatDuration } from '@shared/text';
import { countryByCode, formatCoords } from '@/data/countries';
import { cx } from '@/lib/cx';
import { trackUrl } from '@/lib/export';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { PlayButton, Progress, Volume } from './PlayerBar';
import { Button, Cover, Equalizer, IconButton, Sonar } from './ui';

/**
 * Hueco donde se dibuja el reproductor de YouTube Music (una vista nativa encima de la
 * interfaz). Informa su posición; se oculta si hay menús o diálogos abiertos.
 */
function VideoSlot({ hasTrack }: { hasTrack: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const overlays = useUi((s) => s.overlays);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const report = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const visible = hasTrack && overlays === 0 && r.width > 40 && r.bottom > 0 && r.top < window.innerHeight;
        void bridge.player.setVideoRect(visible ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
      });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    window.addEventListener('resize', report);
    const scroller = el.closest('[data-scroll]');
    scroller?.addEventListener('scroll', report, { passive: true });
    // Las transiciones de paneles mueven el hueco sin cambiar su tamaño.
    const settle = setTimeout(report, 360);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      observer.disconnect();
      window.removeEventListener('resize', report);
      scroller?.removeEventListener('scroll', report);
      void bridge.player.setVideoRect(null);
    };
  }, [hasTrack, overlays]);

  return (
    <div ref={ref} className="ticks relative aspect-video w-full overflow-hidden rounded-[14px] border border-kelp/60 bg-abyss">
      <div className="absolute inset-0 grid place-items-center">
        <div className="relative grid size-24 place-items-center">
          <span className="absolute inset-0 rounded-full border border-sonar/20" />
          <span className="absolute inset-4 rounded-full border border-sonar/15" />
          <span className="absolute inset-0 animate-ping-slow rounded-full border border-sonar/30" />
          <Sonar size={22} />
        </div>
      </div>
      {!hasTrack && <div className="label-mono absolute inset-x-0 bottom-3 text-center">Sin señal</div>}
    </div>
  );
}

function NowPlaying() {
  const current = usePlayer((s) => s.queue[s.index] ?? null);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const upcoming = queue.slice(index + 1, index + 6);
  const label = usePlayer((s) => s.label);
  const cache = useLibrary((s) => s.artistCountry);
  const favorite = useLibrary((s) => (current ? s.favorites.some((f) => f.id === current.id) : false));
  const yt = useAccounts((s) => s.accounts.youtube);
  const isMobile = useIsMobile();
  const code = current ? countryOfTrack(current, cache) : undefined;
  const country = countryByCode(code);

  return (
    <div className="flex flex-col gap-5">
      <VideoSlot hasTrack={Boolean(current?.videoId)} />
      {current ? (
        <>
          <div>
            <div className="label-mono mb-1.5 truncate text-sonar/80">Sonando{label ? ` · ${label}` : ''}</div>
            <h3 className="font-display text-[19px] font-medium leading-tight tracking-tight text-foam">{current.title}</h3>
            <div className="mt-1 text-[14px] text-mist">{current.artist}</div>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11.5px]">
              {country && (
                <button
                  type="button"
                  onClick={() => {
                    useUi.getState().setMapCountry(country.code);
                    useUi.getState().setView('map');
                  }}
                  className="flex items-center gap-1.5 rounded-full border border-kelp px-2.5 py-1 text-mist hover:border-sonar/60 hover:text-sonar"
                >
                  <span className="text-[14px] leading-none">{country.flag}</span>
                  {country.name}
                  <span className="font-mono text-[10px] text-fog">{formatCoords(country.lat, country.lng)}</span>
                </button>
              )}
              {current.year && <span className="rounded-full border border-kelp px-2.5 py-1 font-mono text-mist">{current.year}</span>}
              {current.album && <span className="max-w-full truncate rounded-full border border-kelp px-2.5 py-1 text-mist">{current.album}</span>}
              {current.style && <span className="rounded-full border border-kelp px-2.5 py-1 font-mono uppercase tracking-wider text-fog">{current.style}</span>}
            </div>
            {current.note && <p className="mt-3 text-[13px] leading-relaxed text-mist">{current.note}</p>}
          </div>
          {isMobile && (
            <div className="flex flex-col items-center gap-3">
              <Progress />
              <div className="flex items-center gap-4">
                <IconButton size="lg" label="Anterior" onClick={() => usePlayer.getState().previous()}>
                  <SkipBack size={20} className="fill-current" />
                </IconButton>
                <PlayButton />
                <IconButton size="lg" label="Siguiente" onClick={() => void usePlayer.getState().next()}>
                  <SkipForward size={20} className="fill-current" />
                </IconButton>
              </div>
              <Volume />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<Heart size={14} className={favorite ? 'fill-ember text-ember' : ''} />} onClick={() => useLibrary.getState().toggleFavorite(current)}>
              {favorite ? 'En favoritas' : 'Favorita'}
            </Button>
            <Button size="sm" icon={<Radio size={14} />} disabled={!isDesktop} onClick={() => void usePlayer.getState().startRadio(current)}>
              Radio
            </Button>
            <Button
              size="sm"
              icon={<ThumbsUp size={14} />}
              disabled={!isDesktop || !yt.connected || !current.videoId}
              title={yt.connected ? 'Marcar «Me gusta» en YouTube Music' : 'Conecta YouTube Music para usar «Me gusta»'}
              onClick={() =>
                void bridge.ytm
                  .rate(current.videoId!, 'like')
                  .then(() => useUi.getState().toast('Marcada como «Me gusta» en YouTube Music', 'success'))
                  .catch((e) => useUi.getState().toast(errorMessage(e), 'error'))
              }
            >
              Me gusta
            </Button>
            <Button size="sm" variant="ghost" icon={<ExternalLink size={14} />} onClick={() => void bridge.system.openExternal(trackUrl(current))}>
              YouTube Music
            </Button>
          </div>
          {upcoming.length > 0 && (
            <div>
              <div className="label-mono mb-2">A continuación</div>
              <div className="flex flex-col gap-1">
                {upcoming.map((t, i) => (
                  <button
                    key={`${t.id}-${i}`}
                    type="button"
                    onClick={() => usePlayer.getState().jumpTo(index + 1 + i)}
                    className="flex items-center gap-3 rounded-lg p-1.5 text-left hover:bg-reef/70"
                  >
                    <Cover src={t.thumbnail} alt={`${t.artist} ${t.title}`} size={34} rounded="rounded-md" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] text-foam">{t.title}</div>
                      <div className="truncate text-[11.5px] text-fog">{t.artist}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <p className="text-[13px] leading-relaxed text-mist">
          Cuando suene algo, aquí verás el vídeo (si lo tiene), de dónde viene y qué sigue. En canciones del catálogo de YouTube Music se muestra la portada.
        </p>
      )}
    </div>
  );
}

function QueueRow({ track, index, current, played, playing }: { track: Track; index: number; current: boolean; played: boolean; playing: boolean }) {
  const [over, setOver] = useState(false);
  return (
    <div
      draggable={!current}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/x-queue-index', String(index));
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('text/x-queue-index')) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const from = Number(e.dataTransfer.getData('text/x-queue-index'));
        if (Number.isFinite(from) && from !== index) usePlayer.getState().move(from, index);
      }}
      className={cx(
        'group flex items-center gap-2.5 rounded-lg py-1.5 pl-1 pr-1.5 transition-colors',
        current ? 'bg-sonar/[0.08]' : 'hover:bg-reef/70',
        played && !current && 'opacity-50',
        over && 'shadow-[inset_0_2px_0_var(--color-sonar)]',
      )}
    >
      <span className={cx('grid w-4 place-items-center text-fog', current ? 'invisible' : 'cursor-grab opacity-0 group-hover:opacity-100')}>
        <GripVertical size={14} />
      </span>
      <button type="button" onClick={() => usePlayer.getState().jumpTo(index)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
        <Cover src={track.thumbnail} alt={`${track.artist} ${track.title}`} size={36} rounded="rounded-md" />
        <div className="min-w-0 flex-1">
          <div className={cx('truncate text-[12.5px]', current ? 'font-semibold text-sonar' : 'text-foam')}>{track.title}</div>
          <div className="truncate text-[11.5px] text-fog">{track.artist}</div>
        </div>
      </button>
      {current ? (
        <Equalizer playing={playing} className="mr-2" />
      ) : (
        <>
          <span className="font-mono text-[10.5px] text-fog group-hover:hidden">{formatDuration(track.durationSec)}</span>
          <IconButton size="xs" label="Quitar de la cola" onClick={() => usePlayer.getState().removeAt(index)} className="hidden group-hover:inline-grid">
            <X size={13} />
          </IconButton>
        </>
      )}
    </div>
  );
}

function Queue() {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const label = usePlayer((s) => s.label);
  const shuffle = usePlayer((s) => s.shuffle);
  const status = usePlayer((s) => s.state.status);
  const [showPlayed, setShowPlayed] = useState(false);
  const currentRef = useRef<HTMLDivElement>(null);
  const upcoming = queue.slice(index + 1);
  const remaining = upcoming.reduce((sum, t) => sum + (t.durationSec ?? 0), 0);

  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  if (queue.length === 0) {
    return <p className="text-[13px] leading-relaxed text-mist">La cola está vacía. Usa «Añadir a la cola» en cualquier canción, o reproduce una exploración completa.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="label-mono">Reproduciendo desde</div>
          <div className="truncate text-[13.5px] font-medium text-foam">{label || 'Selección'}</div>
          <div className="font-mono text-[10.5px] text-fog">
            {upcoming.length} por sonar{remaining ? ` · ${formatDuration(remaining)}` : ''}
          </div>
        </div>
        <div className="flex shrink-0 gap-1">
          <IconButton size="sm" label="Aleatorio" active={shuffle} onClick={() => usePlayer.getState().toggleShuffle()}>
            <Shuffle size={15} />
          </IconButton>
          <IconButton size="sm" label="Guardar la cola como lista" onClick={() => useUi.getState().openDialog('save', label || 'Mi cola', queue)}>
            <Save size={15} />
          </IconButton>
          <IconButton size="sm" label="Vaciar lo que viene" disabled={!upcoming.length} onClick={() => usePlayer.getState().clearUpcoming()}>
            <ListX size={15} />
          </IconButton>
        </div>
      </div>
      {index > 0 && (
        <button type="button" onClick={() => setShowPlayed((v) => !v)} className="label-mono self-start hover:text-mist">
          {showPlayed ? 'Ocultar' : 'Mostrar'} las {index} que ya sonaron
        </button>
      )}
      <div className="flex flex-col">
        {queue.map((t, i) => {
          if (i < index && !showPlayed) return null;
          return (
            <div key={`${t.id}-${i}`} ref={i === index ? currentRef : undefined}>
              {i === index + 1 && <div className="label-mono mb-1 mt-3 px-1">Siguientes</div>}
              <QueueRow track={t} index={i} current={i === index} played={i < index} playing={status === 'playing'} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SidePanel({ floating }: { floating: boolean }) {
  const panel = useUi((s) => s.panel);
  const queueCount = usePlayer((s) => Math.max(0, s.queue.length - s.index - 1));
  if (!panel) return null;
  const tabs = [
    { id: 'now' as const, label: 'Sonando' },
    { id: 'queue' as const, label: `Cola${queueCount ? ` · ${queueCount}` : ''}` },
  ];
  return (
    <>
      {floating && <div className="fixed inset-0 z-30 bg-abyss/60 backdrop-blur-[2px]" onClick={() => useUi.getState().setPanel(null)} />}
      <aside
        className={cx(
          'flex min-h-0 flex-col border-l border-kelp/50 bg-deep/95',
          floating ? 'fixed inset-y-0 right-0 z-40 w-[min(400px,100vw)] animate-rise shadow-2xl max-md:w-full' : 'w-[360px] shrink-0 2xl:w-[400px]',
        )}
      >
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-kelp/40 px-3">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => useUi.getState().setPanel(t.id)}
              className={cx(
                'relative h-12 px-3 font-mono text-[11px] uppercase tracking-[0.12em] transition-colors',
                panel === t.id ? 'text-sonar' : 'text-fog hover:text-foam',
              )}
            >
              {t.label}
              {panel === t.id && <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-sonar shadow-[0_0_10px_rgb(13_223_242)]" />}
            </button>
          ))}
          <IconButton size="sm" label="Cerrar panel (Esc)" className="ml-auto" onClick={() => useUi.getState().setPanel(null)}>
            <X size={16} />
          </IconButton>
        </div>
        <div data-scroll className="min-h-0 flex-1 overflow-y-auto p-4">
          {panel === 'now' ? <NowPlaying /> : <Queue />}
        </div>
      </aside>
    </>
  );
}
