import { useHasPlayer } from '@/stores/channel';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ChevronRight, Dices, GripVertical, ListX, Repeat, Repeat1, Save, Shuffle, SkipBack, SkipForward, Sparkles, X } from '@/components/icons';
import type { Track } from '@shared/types';
import { formatDuration } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { askSurprise } from '@/lib/askFirst';
import { PANEL_WIDTH } from '@/lib/atlasLayout';
import { nameWidth } from '@/lib/nameWidth';
import { cx } from '@/lib/cx';
import { choiceKeys } from '@/lib/choiceKeys';
import { trackUrl } from '@/lib/export';
import { formatAudience, formatViews } from '@/lib/format';
import { isLiked, toggleLike } from '@/lib/likes';
import { flyCover } from '@/lib/motion';
import { useOrigins } from '@/lib/knowOrigins';
import { phaseOf, upNext, upcomingSections } from '@/lib/playback';
import { splitTitle } from '@/lib/title';
import { bridge, isDesktop, isEmbedded } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { playOnDesk, useDesk } from '@/stores/desk';
import { useExternal } from '@/stores/external';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { radioFollows, usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { Glow, PlayButton, Progress } from './PlayerBar';
import { Record } from './Record';
import { Artwork, Button, IconButton, SleevePrint, Spinner } from './ui';
import { PASS_LABEL } from './PassTo';
import { TrackInfo } from './TrackInfo';

/**
 * Hueco donde se dibuja el reproductor de YouTube Music (una vista nativa encima de la
 * interfaz). Informa su posición; se oculta si hay menús o diálogos abiertos.
 */
export function VideoSlot({ videoId, thumbnail }: { videoId?: string; thumbnail?: string }) {
  const hasTrack = Boolean(videoId);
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
    // El panel entra deslizándose: al terminar se vuelve a medir, tarde lo que tarde.
    const panel = el.closest('aside');
    panel?.addEventListener('animationend', report);
    const settle = setTimeout(report, 360);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      panel?.removeEventListener('animationend', report);
      observer.disconnect();
      window.removeEventListener('resize', report);
      scroller?.removeEventListener('scroll', report);
      void bridge.player.setVideoRect(null);
    };
  }, [hasTrack, overlays]);

  return (
    <div ref={ref} className="video-slot relative aspect-video w-full overflow-hidden rounded-xl bg-sunken">
      <Artwork src={thumbnail} videoId={videoId} size="full" className="size-full object-cover" />
      {!hasTrack && <div className="absolute inset-0 grid place-items-center text-note text-ink-3">Sin vídeo</div>}
    </div>
  );
}

function QueueRow({ track, index, position }: { track: Track; index: number; position: number }) {
  const [over, setOver] = useState(false);
  return (
    <div
      draggable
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
      className={cx('crate-text group flex items-center gap-2 rounded-lg py-1.5 pl-0.5 pr-1 transition-colors hover:bg-sunken', over && 'shadow-[inset_0_2px_0_var(--ink)]')}
      style={{ '--n': Math.min(position, 10) } as CSSProperties}
    >
      <span className="grid w-4 cursor-grab place-items-center text-ink-3 opacity-0 group-hover:opacity-100 pointer-coarse:opacity-60">
        <GripVertical size={13} />
      </span>
      <button
        type="button"
        onClick={() => usePlayer.getState().jumpTo(index)}
        // Alternativa de teclado a arrastrar.
        onKeyDown={(e) => {
          if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          const to = index + (e.key === 'ArrowUp' ? -1 : 1);
          if (to > usePlayer.getState().index) usePlayer.getState().move(index, to);
        }}
        title="Alt + ↑ ↓ para cambiar el orden"
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
      >
        <Record src={track.thumbnail} videoId={track.videoId} alt={`${track.artist} ${track.title}`} size={42} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-body text-ink" title={track.title}>{splitTitle(track.title)[0]}</div>
          <div className="truncate text-note text-ink-3">{track.artist}</div>
        </div>
      </button>
      <span className="num text-note text-ink-3">{formatDuration(track.durationSec)}</span>
      <IconButton size="xs" label="Quitar de la cola" onClick={() => usePlayer.getState().removeAt(index)}>
        <X size={13} />
      </IconButton>
    </div>
  );
}

/** Lo que ya sonó, guardado: al abrirlo se puede volver atrás. */
function Past({ tracks }: { tracks: Track[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="-mb-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-9 items-center gap-1.5 text-label text-ink-3 hover:text-ink">
        <ChevronRight size={15} aria-hidden className={cx('transition-transform', open && 'rotate-90')} />
        {tracks.length === 1 ? 'Ya sonó 1' : `Ya sonaron ${tracks.length}`}
      </button>
      {open && tracks.map((t, i) => (
        <button key={`${t.id}-${i}`} type="button" onClick={() => usePlayer.getState().jumpTo(i)} title="Volver a esta" className="flex w-full items-center gap-2.5 rounded-lg py-1 pl-6 text-left hover:bg-sunken">
          <Record src={t.thumbnail} videoId={t.videoId} alt={`${t.artist} ${t.title}`} size={32} />
          <span className="min-w-0 flex-1 truncate text-label text-ink-2">{splitTitle(t.title)[0]}<span className="text-ink-3">, {t.artist}</span></span>
        </button>
      ))}
    </div>
  );
}

/** La cola: lo tuyo, lo que sigue de la lista y qué pasa al terminar. */
export function Queue() {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const mine = usePlayer((s) => s.mine);
  const repeat = usePlayer((s) => s.repeat);
  const label = usePlayer((s) => s.label);
  useSettings((s) => s.continueWithRadio);
  useOrigins(queue);
  const sections = useMemo(() => upcomingSections({ queue, index, mine }), [queue, index, mine]);
  const upcoming = Math.max(0, queue.length - index - 1);
  // Lo que pasará al llegar a la última.
  const end = upNext({ queue, index: queue.length - 1, mine, repeat }, radioFollows()).why;
  let position = 0;
  return (
    <>
      {index > 0 && <Past tracks={queue.slice(0, index)} />}
      <section id="play-queue" tabIndex={-1} aria-label="Cola">
        <div className="flex items-end justify-between gap-2 border-b border-line-2 pb-1.5">
          <div className="min-w-0">
            <div className="kicker">Cola</div>
            <div className="num text-note text-ink-3">{upcoming ? `${upcoming} por sonar` : 'No queda nada por sonar'}</div>
          </div>
          <div className="flex shrink-0">
            <Button size="sm" variant="ghost" icon={<Sparkles size={14} />} title="Otra lista con el mismo aire, con otros artistas" onClick={() => {
              void useExplore.getState().similar(queue, label || 'tu cola');
              useUi.getState().setView('explore');
            }}>
              Crear una parecida
            </Button>
            <IconButton size="sm" label="Guardar la cola como lista" onClick={() => useUi.getState().openDialog('save', label || 'Mi cola', queue)}>
              <Save size={15} />
            </IconButton>
            <IconButton size="sm" label="Vaciar lo que viene" disabled={!upcoming} onClick={() => usePlayer.getState().clearUpcoming()}>
              <ListX size={15} />
            </IconButton>
          </div>
        </div>
        {repeat === 'one' && <p className="mt-2 text-note text-accent-text">Se repite la que suena. Lo de abajo entra si pulsas «Siguiente».</p>}
        {sections.map((section) => (
          <div key={section.items[0].index}>
            <h4 className={cx('mt-3 mb-0.5 truncate text-note font-semibold', section.mine ? 'text-ink' : 'text-ink-2')}>
              {section.mine ? 'Añadidas por ti' : label ? `Sigue de ${label}` : 'Sigue de la lista'}
            </h4>
            {section.items.map(({ track, index: at }) => <QueueRow key={`${track.id}-${at}`} track={track} index={at} position={position++} />)}
          </div>
        ))}
        {repeat !== 'one' && (
          <p className="mt-3 border-t border-dashed border-line-2 pt-2.5 text-note text-ink-3">
            {end === 'repeat-all' ? 'Al terminar, vuelve a la primera.' : end === 'radio' ? 'Al terminar, sigue la radio de YouTube Music.' : 'Al terminar, se detiene.'}
          </p>
        )}
      </section>
    </>
  );
}

/** El disco es lo principal; el vídeo, si lo pides y la grabación lo tiene. Con un anuncio, siempre. */
export function useVideo(current: Track | null): boolean {
  const wanted = useSettings((s) => s.showVideo);
  const isAd = usePlayer((s) => s.state.isAd);
  const hasVideo = usePlayer((s) => s.state.hasVideo !== false);
  const needsTap = usePlayer((s) => s.state.needsTap === true);
  return Boolean(current) && (isAd || needsTap || (wanted && hasVideo && (isEmbedded || current!.kind === 'video')));
}

/** Si de esta grabación se puede elegir entre la portada y el vídeo. */
export function useVideoChoice(current: Track | null): boolean {
  return usePlayer((s) => s.state.hasVideo !== false && !s.state.isAd && s.state.needsTap !== true) && Boolean(current) && (isEmbedded || current!.kind === 'video');
}

/** Lo que hay que saber de la reproducción cuando no va de corrido. */
export function usePlaybackNote(): string {
  const phase = usePlayer(phaseOf);
  const isAd = usePlayer((s) => s.state.isAd);
  const needsTap = usePlayer((s) => s.state.needsTap === true);
  return needsTap ? 'Toca el vídeo o reproducir para empezar' : phase === 'finding' ? 'Buscando en YouTube Music…' : phase === 'loading' ? 'Cargando el audio…' : isAd ? 'Anuncio de YouTube' : '';
}

/** Qué se está haciendo y, si la grabación tiene vídeo, qué quieres ver. */
export function StageFoot({ current, video }: { current: Track; video: boolean }) {
  const phase = usePlayer(phaseOf);
  const isAd = usePlayer((s) => s.state.isAd);
  const waiting = phase === 'finding' || phase === 'loading';
  const kbps = usePlayer((s) => s.state.kbps);
  const needsTap = usePlayer((s) => s.state.needsTap === true);
  const choice = useVideoChoice(current);
  const note = usePlaybackNote();
  return (
    <div className="deck-switch mt-2 flex min-h-9 items-center justify-between gap-3 text-note">
      <span className="flex min-w-0 items-center gap-2 text-ink-3" aria-live="polite">
        {waiting && <Spinner size={12} className="text-accent-text" />}
        <span className="truncate">{note ? <span className={cx(needsTap && 'text-ink')}>{note}</span> : kbps ? <span title={kbps >= 256 ? 'La mejor calidad de YouTube Music, con Premium' : 'YouTube Music no ofrece más para esta grabación o esta cuenta'}>{kbps} kb/s</span> : ''}</span>
      </span>
      {isAd || needsTap ? null : choice ? (
        <div role="radiogroup" onKeyDown={choiceKeys} aria-label="Qué se ve" className="flex shrink-0 rounded-full border border-line-2 p-0.5">
          {([['Disco', false], ['Vídeo', true]] as const).map(([name, value]) => (
            <button key={name} type="button" role="radio" aria-checked={video === value} tabIndex={video === value ? 0 : -1} onClick={() => useSettings.getState().set({ showVideo: value })} className={cx('h-7 rounded-full px-3 transition-colors', video === value ? 'bg-line-2 font-medium text-ink' : 'text-ink-2 hover:text-ink')}>
              {name}
            </button>
          ))}
        </div>
      ) : current.videoId ? (
        <span className="shrink-0 text-ink-3" title="Esta grabación no trae vídeo, solo el sonido y la portada">Solo audio</span>
      ) : null}
    </div>
  );
}

export function Transport() {
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  return (
    <div className="playback flex flex-col items-center">
      <Progress />
      <div className="flex w-full max-w-[340px] items-center justify-between">
        <IconButton label={shuffle ? 'Aleatorio activado' : 'Aleatorio'} active={shuffle} onClick={() => usePlayer.getState().toggleShuffle()}><Shuffle size={18} /></IconButton>
        <IconButton size="lg" label="Anterior" onClick={() => usePlayer.getState().previous()}>
          <SkipBack size={23} className="fill-current" />
        </IconButton>
        <PlayButton />
        <IconButton size="lg" label="Siguiente" onClick={() => void usePlayer.getState().next()}>
          <SkipForward size={23} className="fill-current" />
        </IconButton>
        <IconButton label={repeat === 'off' ? 'Repetir' : repeat === 'all' ? 'Repetir todo' : 'Repetir una'} active={repeat !== 'off'} onClick={() => usePlayer.getState().cycleRepeat()}>
          {repeat === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}
        </IconButton>
      </div>
    </div>
  );
}

function NowPlaying({ video }: { video: boolean }) {
  const current = usePlayer((s) => s.queue[s.index] ?? null);
  const hasQueue = usePlayer((s) => s.queue.length > 0);
  const label = usePlayer((s) => s.label);
  const cache = useLibrary((s) => s.artistCountry);
  const yt = useAccounts((s) => s.accounts.youtube);
  const liked = useExternal((s) => (current ? isLiked(s.liked, current) : false));
  const deskOnline = useDesk((s) => s.online);
  const country = current ? countryByCode(countryOfTrack(current, cache)) : undefined;
  const [name, rest] = current ? splitTitle(current.title) : ['', ''];

  const metadata = current && (
    <>
      {label && <div className="mt-0.5 line-clamp-2 text-note text-ink-3">Desde: <span className="text-ink-2">{label}</span></div>}
      <div className="mt-1 text-note text-ink-3">
        {[
          current.year,
          current.album,
          current.bpm ? `${current.bpm} BPM${current.bpmSource === 'ai' ? ' (est.)' : ''}` : undefined,
          current.views !== undefined ? `${formatViews(current.views)} reproducciones` : undefined,
          current.audience ? `artista con ${formatAudience(current.audience)}` : undefined,
        ]
          .filter(Boolean)
          .join(', ')}
      </div>
      {current.instruments && current.instruments.length > 0 && (
        <p className="mt-1 text-note text-ink-3">{current.instruments.join(', ')} ({current.instrumentsSource === 'verified' ? 'créditos de MusicBrainz' : 'estimados por tu IA'})</p>
      )}
      {current.note && <p className="prose-note mt-3">{current.note}</p>}
      <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1.5 text-label text-ink-2">
        {country && (
          <button
            type="button"
            className="link hover:text-ink"
            onClick={() => {
              if (window.innerWidth < 1100) useUi.getState().setPanel(null);
              useUi.getState().openPlace(country.code);
            }}
          >
            {country.name}{current.countryUnchecked && <><span aria-hidden>?</span><span className="sr-only"> (país sin confirmar)</span></>}
          </button>
        )}
        {yt.connected && current.videoId && (
          <button
            type="button"
            className="link hover:text-ink"
            aria-pressed={liked}
            onClick={() => void toggleLike(current)}
          >
            {liked ? 'Te gusta' : 'Me gusta'}
          </button>
        )}
        <button type="button" className="link hover:text-ink" onClick={() => void bridge.system.openExternal(trackUrl(current))}>Abrir en YouTube Music</button>
        {!isDesktop && <button type="button" className="link hover:text-ink" onClick={() => passQueue()}>{PASS_LABEL}</button>}
        {deskOnline && <button type="button" className="link hover:text-ink" onClick={() => void playOnDesk()}>Seguir en el computador</button>}
      </div>
    </>
  );

  return (
    <div className="now-playing flex flex-col gap-5">
      {/* Con vídeo, el hueco va fijo arriba, fuera de lo que se desplaza. */}
      {!video && current && (
        <div className="now-deck">
          <div data-flight="panel" className="now-sleeve"><Artwork key={current.id} src={current.thumbnail} videoId={current.videoId} size="full" song={current} className="size-full object-cover" fallback={<SleevePrint name={current.artist} id={current.id} />} /></div>
          <StageFoot current={current} video={false} />
        </div>
      )}
      {current ? (
        <div className={video ? undefined : '-mt-3'}>
          <h3 style={nameWidth(name)} className="headline line-clamp-3 text-hero text-ink" title={current.title}>{name}</h3>
          {rest && <p className="mt-1.5 line-clamp-2 text-label text-ink-3" title={rest}>{rest}</p>}
          <div className="mt-1.5 text-lead text-ink-2">{current.artist}</div>
          {metadata}
        </div>
      ) : (
        <div>
          <p className="text-body text-ink-2">Cuando suene algo, aquí verás el disco, de dónde viene y qué sigue.</p>
          <Button className="mt-4" icon={<Dices size={16} />} onClick={() => {
            if (window.innerWidth < 1100) useUi.getState().setPanel(null);
            askSurprise();
          }}>Al azar</Button>
        </div>
      )}

      {hasQueue && <Queue />}
    </div>
  );
}

/** Lo que falta por oír, a la app de YouTube Music o de Spotify. */
export function passQueue() {
  const { queue, index, label } = usePlayer.getState();
  useUi.getState().openDialog('pass', label || 'Mi cola', queue.slice(Math.max(0, index)));
}

/** Al abrir, el disco sube desde la barra; al cerrar, vuelve a ella. */
function useRecordTrip(open: boolean) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !el) return;
    flyCover(document.querySelector('[data-flight="bar"]'), 'panel');
    return () => {
      // Cambiar de pestaña no es cerrar.
      if (useUi.getState().panel === null) flyCover(el.querySelector('[data-flight="panel"]'), 'bar');
    };
  }, [open]);
  return panel;
}

export function SidePanel({ floating }: { floating: boolean }) {
  const panel = useUi((s) => s.panel);
  const hasPlayer = useHasPlayer();
  const current = usePlayer((s) => s.queue[s.index] ?? null);
  const aside = useRecordTrip(Boolean(panel));
  const visible = Boolean(panel);
  useLayoutEffect(() => {
    if (!visible || !floating) return;
    const previous = document.activeElement as HTMLElement | null;
    aside.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, [visible, floating, aside]);
  const video = useVideo(current);
  if (!panel) return null;
  return (
    <>
      {floating && <div className="absolute inset-0 z-30 animate-fade bg-black/50" onClick={() => useUi.getState().setPanel(null)} />}
      <aside
        ref={aside}
        data-slide
        data-video={panel === 'now' && video || undefined}
        aria-label="Lo que suena y su ficha"
        onKeyDown={(e) => {
          if (!floating || e.key !== 'Tab' || !aside.current) return;
          const all = [
            ...aside.current.querySelectorAll<HTMLElement>(
              'button:not(:disabled):not([tabindex="-1"]), [href], input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])',
            ),
          ].filter((el) => el.getClientRects().length > 0);
          if (!all.length) return;
          const first = all[0];
          const last = all[all.length - 1];
          const at = document.activeElement;
          if (e.shiftKey && (at === first || !aside.current.contains(at))) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && (at === last || !aside.current.contains(at))) {
            e.preventDefault();
            first.focus();
          }
        }}
        className="absolute right-0 z-30 flex min-h-0 animate-slide-in flex-col border-l border-line bg-surface"
        style={{ width: PANEL_WIDTH, top: 64, bottom: hasPlayer ? 84 : 0 }}
      >
        <Glow src={current?.thumbnail} videoId={current?.videoId} at="460px 340px at 50% 90px" />
        <div className="side-header relative flex shrink-0 items-center justify-between pt-3 pr-3 pb-1 pl-5">
          <div role="tablist" onKeyDown={choiceKeys} aria-label="Panel" className="flex min-w-0 gap-5">
            {(
              [
                ['now', 'Suena ahora'],
                ['info', 'La ficha'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`side-tab-${id}`}
                aria-controls={panel === id ? 'side-content' : undefined}
                aria-selected={panel === id}
                tabIndex={panel === id ? 0 : -1}
                onClick={() => {
                  if (panel === id) document.getElementById('side-content')?.scrollTo({ top: 0 });
                  else if (id === 'info') useUi.getState().showInfo(useUi.getState().infoTrack);
                  else useUi.getState().setPanel('now');
                }}
                className={cx('h-9 text-body transition-colors', panel === id ? 'font-[580] text-ink' : 'text-ink-3 hover:text-ink')}
              >
                {label}
              </button>
            ))}
          </div>
          <IconButton label="Cerrar" onClick={() => useUi.getState().setPanel(null)}>
            <X size={18} />
          </IconButton>
        </div>
        {panel === 'now' && video && current && (
          <div className="now-video relative shrink-0 px-5 pt-2">
            <VideoSlot videoId={current.videoId} thumbnail={current.thumbnail} />
            <StageFoot current={current} video />
          </div>
        )}
        <div data-scroll key={panel} id="side-content" role="tabpanel" aria-labelledby={`side-tab-${panel}`} className="fade-y relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-5 pt-4">
          {panel === 'info' ? <TrackInfo /> : <NowPlaying video={video} />}
        </div>
      </aside>
    </>
  );
}
