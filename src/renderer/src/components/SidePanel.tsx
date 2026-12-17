import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ExternalLink, GripVertical, ListX, Save, SkipBack, SkipForward, Sparkles, ThumbsUp, X } from 'lucide-react';
import type { Track } from '@shared/types';
import { formatDuration } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { cx } from '@/lib/cx';
import { trackUrl } from '@/lib/export';
import { formatViews } from '@/lib/format';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { PlayButton, Progress } from './PlayerBar';
import { Cover, Equalizer, IconButton } from './ui';
import { TrackInfo } from './TrackInfo';

/**
 * Hueco donde se dibuja el reproductor de YouTube Music (una vista nativa encima de la
 * interfaz). Informa su posición; se oculta si hay menús o diálogos abiertos.
 */
function VideoSlot({ hasTrack, thumbnail }: { hasTrack: boolean; thumbnail?: string }) {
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
    <div ref={ref} className="relative aspect-video w-full overflow-hidden rounded-xl bg-sunken">
      {thumbnail && <img src={thumbnail} alt="" className="size-full object-cover opacity-60 blur-[2px]" draggable={false} />}
      {!hasTrack && <div className="absolute inset-0 grid place-items-center text-[12.5px] text-ink-3">Sin vídeo</div>}
    </div>
  );
}

function QueueRow({ track, index, current, playing }: { track: Track; index: number; current: boolean; playing: boolean }) {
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
      className={cx('group flex items-center gap-2 rounded-lg py-1.5 pl-0.5 pr-1 transition-colors hover:bg-sunken', over && 'shadow-[inset_0_2px_0_var(--accent)]')}
    >
      <span className={cx('grid w-4 place-items-center text-ink-3', current ? 'invisible' : 'cursor-grab opacity-0 group-hover:opacity-100')}>
        <GripVertical size={13} />
      </span>
      <button type="button" onClick={() => usePlayer.getState().jumpTo(index)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
        <Cover src={track.thumbnail} alt={`${track.artist} ${track.title}`} size={34} />
        <div className="min-w-0 flex-1">
          <div className={cx('truncate text-[13px]', current ? 'font-medium text-accent' : 'text-ink')}>{track.title}</div>
          <div className="truncate text-[12px] text-ink-3">{track.artist}</div>
        </div>
      </button>
      {current ? (
        <Equalizer playing={playing} className="mr-2" />
      ) : (
        <>
          <span className="num text-[11px] text-ink-3">{formatDuration(track.durationSec)}</span>
          <IconButton size="xs" label="Quitar de la cola" onClick={() => usePlayer.getState().removeAt(index)}>
            <X size={13} />
          </IconButton>
        </>
      )}
    </div>
  );
}

function NowPlaying() {
  const current = usePlayer((s) => s.queue[s.index] ?? null);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const label = usePlayer((s) => s.label);
  const status = usePlayer((s) => s.state.status);
  const cache = useLibrary((s) => s.artistCountry);
  const yt = useAccounts((s) => s.accounts.youtube);
  const isMobile = useIsMobile();
  const currentRef = useRef<HTMLDivElement>(null);
  const country = current ? countryByCode(countryOfTrack(current, cache)) : undefined;
  const upcoming = queue.length - index - 1;

  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  return (
    <div className="flex flex-col gap-5">
      <VideoSlot hasTrack={Boolean(current?.videoId)} thumbnail={current?.thumbnail} />
      {current ? (
        <div>
          <h3 className="font-display text-[28px] leading-[1.05] text-ink">{current.title}</h3>
          <div className="mt-1.5 text-[14px] text-ink-2">{current.artist}</div>
          <div className="mt-1 text-[12.5px] text-ink-3">
            {[
              country?.name,
              current.year,
              current.album,
              current.views !== undefined ? `${formatViews(current.views)} reproducciones` : undefined,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
          {current.note && <p className="mt-3 font-serif text-[14.5px] italic leading-relaxed text-ink-2">{current.note}</p>}
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
            {country && (
              <button
                type="button"
                onClick={() => {
                  useUi.getState().setMapCountry(country.code);
                  useUi.getState().setPanel(null);
                  useUi.getState().setView('map');
                }}
                className="text-accent hover:underline"
              >
                Ver {country.name} en el mapa
              </button>
            )}
            {isDesktop && yt.connected && current.videoId && (
              <button
                type="button"
                className="inline-flex items-center gap-1 text-ink-2 hover:text-ink"
                onClick={() =>
                  void bridge.ytm
                    .rate(current.videoId!, 'like')
                    .then(() => useUi.getState().toast('Marcada como «Me gusta» en YouTube Music', 'success'))
                    .catch((e) => useUi.getState().toast(errorMessage(e), 'error'))
                }
              >
                <ThumbsUp size={13} /> Me gusta
              </button>
            )}
            <button type="button" className="inline-flex items-center gap-1 text-ink-2 hover:text-ink" onClick={() => void bridge.system.openExternal(trackUrl(current))}>
              <ExternalLink size={13} /> YouTube Music
            </button>
            <button type="button" className="inline-flex items-center gap-1 text-ink-2 hover:text-ink" onClick={() => useUi.getState().showInfo(null)}>
              <Sparkles size={13} /> Sobre la canción
            </button>
          </div>
          {isMobile && (
            <div className="mt-5 flex flex-col items-center gap-3">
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
            </div>
          )}
        </div>
      ) : (
        <p className="text-[13.5px] leading-relaxed text-ink-2">Cuando suene algo, aquí verás el vídeo, de dónde viene y qué sigue.</p>
      )}

      {queue.length > 0 && (
        <section className="border-t border-line pt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="kicker">Cola</div>
              <div className="truncate text-[12.5px] text-ink-3">
                {label || 'Selección'} · {upcoming} por sonar
              </div>
            </div>
            <div className="flex shrink-0">
              <IconButton size="sm" label="Guardar la cola como lista" onClick={() => useUi.getState().openDialog('save', label || 'Mi cola', queue)}>
                <Save size={15} />
              </IconButton>
              <IconButton size="sm" label="Vaciar lo que viene" disabled={!upcoming} onClick={() => usePlayer.getState().clearUpcoming()}>
                <ListX size={15} />
              </IconButton>
            </div>
          </div>
          <div className="flex flex-col">
            {queue.map((t, i) =>
              i < index ? null : (
                <div key={`${t.id}-${i}`} ref={i === index ? currentRef : undefined}>
                  <QueueRow track={t} index={i} current={i === index} playing={status === 'playing'} />
                </div>
              ),
            )}
          </div>
        </section>
      )}
    </div>
  );
}

export function SidePanel({ floating }: { floating: boolean }) {
  const panel = useUi((s) => s.panel);
  if (!panel) return null;
  return (
    <>
      {floating && <div className="fixed inset-x-0 top-14 bottom-0 z-30 animate-fade bg-black/35 md:bottom-[82px]" onClick={() => useUi.getState().setPanel(null)} />}
      <aside
        aria-label="Reproduciendo"
        className={cx(
          'flex min-h-0 flex-col border-l border-line bg-surface',
          floating ? 'fixed top-14 right-0 bottom-0 z-40 w-full animate-slide-in shadow-card md:bottom-[82px] md:w-[400px]' : 'w-[360px] shrink-0 2xl:w-[400px]',
        )}
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line pl-3 pr-3">
          <div role="tablist" aria-label="Panel" className="flex min-w-0 items-center gap-1">
            {(
              [
                ['now', 'Reproduciendo'],
                ['info', 'Sobre la canción'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={panel === id}
                onClick={() => (id === 'info' ? useUi.getState().showInfo(useUi.getState().infoTrack) : useUi.getState().setPanel('now'))}
                className={cx('rounded-full px-2 py-1.5 text-[12px] transition-colors min-[380px]:px-3 min-[380px]:text-[13px]', panel === id ? 'bg-accent/10 font-medium text-accent' : 'text-ink-3 hover:text-ink')}
              >
                {label}
              </button>
            ))}
          </div>
          <IconButton size="sm" label="Cerrar (Esc)" onClick={() => useUi.getState().setPanel(null)}>
            <X size={16} />
          </IconButton>
        </div>
        <div data-scroll className="min-h-0 flex-1 overflow-y-auto p-5">
          {panel === 'info' ? <TrackInfo /> : <NowPlaying />}
        </div>
      </aside>
    </>
  );
}
