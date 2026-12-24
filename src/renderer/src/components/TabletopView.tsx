import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Clock, ExternalLink, Pause, Play, SkipBack, SkipForward, SlidersHorizontal, StickyNote, X } from '@/components/icons';
import { cityName } from '@shared/cities';
import { formatDuration } from '@shared/text';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { sceneNote } from '@/data/sceneNotes';
import { useIdle } from '@/hooks/useIdle';
import { useIsMobile, useMediaQuery } from '@/hooks/useMediaQuery';
import { choiceKeys } from '@/lib/choiceKeys';
import { cx } from '@/lib/cx';
import { useDiscArt } from '@/lib/discCentre';
import { nameWidth } from '@/lib/nameWidth';
import { phaseOf } from '@/lib/playback';
import { factsOf } from '@/lib/placeFacts';
import { ACCENTS, defaultAccentHex, tabletopColor, type TabletopAccent } from '@/lib/tabletopAccent';
import { splitTitle } from '@/lib/title';
import { localTimeOf } from '@/lib/turntableMath';
import { useArchiveAudio } from '@/stores/archiveAudio';
import { stepChannel, toggleChannel, useChannel } from '@/stores/channel';
import { bridge } from '@/platform/bridge';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useRadio } from '@/stores/radio';
import { useSettings, type TabletopFinish, type TabletopViewMode } from '@/stores/settings';
import { formatSleepRemaining, useSleepTimer } from '@/stores/sleepTimer';
import { useUi } from '@/stores/ui';
import { HeartIcon, useHeart } from './HeartButton';
import { PersonalNote } from './PersonalNote';
import { DiscPhoto, Sleeve, Vinyl } from './Record';
import { ShareButton } from './ShareButton';
import { StationHeart } from './StationHeart';
import type { SleeveSlotData } from './turntable/scene';
import { Artwork, Flag, IconButton, Menu, SleevePrint, Spinner, useOverlay } from './ui';
import './tabletop.css';

// Carga diferida: Three.js pesa 0 KB en el arranque inicial y nunca se importa en el teléfono.
const Turntable3D = lazy(() => import('./turntable/Turntable3D').then((m) => ({ default: m.Turntable3D })));

/** Lo que hay sobre la mesa, venga de la cola, de una emisora o del museo. */
interface Piece {
  key: string;
  trackId?: string;
  title: string;
  rest?: string;
  artist: string;
  code?: string;
  year?: string;
  place: string;
  story?: { text: string; /** De qué habla, si no es de la canción misma. */ about?: string; source?: string; url?: string };
  image?: string;
  videoId?: string;
  kind: 'song' | 'radio' | 'archive';
  /** De los discos del archivo: la foto de la etiqueta, que gira, o una portada con su vinilo detrás. */
  art?: 'label' | 'cover';
  playing: boolean;
  loading: boolean;
  previous: () => void;
  toggle: () => void;
  next: () => void;
}

const VIEW_MODES: ReadonlyArray<{ id: TabletopViewMode; label: string }> = [
  { id: 'desk', label: 'Mesa' },
  { id: 'top', label: 'Cenital' },
  { id: 'sleeve', label: 'Funda' },
];

const FINISH_OPTIONS: ReadonlyArray<{ id: TabletopFinish; label: string }> = [
  { id: 'auto', label: 'Según el tema' },
  { id: 'obsidian', label: 'Obsidiana anodizada' },
  { id: 'silver', label: 'Aluminio plata' },
  { id: 'walnut', label: 'Nogal oscuro' },
];

const minute = () => Math.floor(Date.now() / 60_000);
/** La hora del lugar cambia mientras se mira. */
function useMinute(on: boolean): number {
  const [now, setNow] = useState(minute);
  useEffect(() => {
    if (!on) return;
    setNow(minute());
    const id = window.setInterval(() => setNow(minute()), 15_000);
    return () => window.clearInterval(id);
  }, [on]);
  return now;
}

function useAccentHex(override: string | undefined, light: boolean, key: string): string {
  const fallback = defaultAccentHex(light);
  const [hex, setHex] = useState(override ?? fallback);
  useEffect(() => {
    if (override) {
      setHex(override);
      return;
    }
    const read = () => {
      const value = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
      setHex(value || fallback);
    };
    read();
    const id = window.setTimeout(read, 160);
    return () => window.clearTimeout(id);
  }, [override, fallback, key]);
  return hex;
}

function usePiece(on: boolean): Piece | null {
  const track = usePlayer((s) => s.queue[s.index] ?? null);
  const phase = usePlayer(phaseOf);
  const known = useLibrary((s) => s.artistCountry);
  const channel = useChannel();
  const now = useMinute(on);
  const discArt = useDiscArt(channel?.kind === 'archive' ? channel.art ?? 'cover' : 'cover', channel?.image) ?? 'cover';
  return useMemo(() => {
    const nowDate = new Date(now * 60_000);
    if (channel) {
      const year = channel.year ? String(channel.year) : undefined;
      const clock = channel.kind === 'radio' ? localTimeOf(channel.countryCode, nowDate) : '';
      return {
        key: channel.title,
        title: channel.title,
        artist: channel.detail,
        code: channel.countryCode,
        year,
        place: channel.kind === 'radio'
          ? ['En directo', countryByCode(channel.countryCode)?.name, clock].filter(Boolean).join(', ')
          : [countryByCode(channel.countryCode)?.name, year, channel.art === 'label' ? 'disco de 78 vueltas' : 'disco del archivo'].filter(Boolean).join(', '),
        story: channel.art === 'label'
          ? { text: 'Goma laca a 78 vueltas, un formato que dejó de fabricarse hacia 1960.' }
          : channel.kind === 'radio' && channel.countryCode ? { text: factsOf(channel.countryCode, nowDate) } : undefined,
        image: channel.image,
        kind: channel.kind,
        art: channel.kind === 'archive' ? discArt : undefined,
        playing: channel.status === 'playing',
        loading: channel.status === 'loading',
        previous: () => stepChannel(-1),
        toggle: toggleChannel,
        next: () => stepChannel(1),
      };
    }
    if (!track) return null;
    const code = track.countryUnchecked ? undefined : countryOfTrack(track, known);
    const [title, rest] = splitTitle(track.title);
    const scene = code && track.style ? sceneNote(code, track.style) : undefined;
    const story = track.evidence?.status === 'verified' && track.evidence.claim
      ? { text: track.evidence.claim, source: track.evidence.sources[0]?.label, url: track.evidence.sources[0]?.url }
      : scene ? { text: scene.line.replace(/[^.!?…]$/, '$&.'), about: track.style, source: 'Wikipedia', url: scene.url }
        : track.about && track.about.length > 30 && track.aboutSource && track.aboutSource !== 'ai' ? { text: track.about }
          : code ? { text: factsOf(code, nowDate) } : undefined;
    const city = track.aboutSource !== 'ai' && code ? cityName(track.city) : undefined;
    const year = track.estimatedYear ? undefined : track.year?.match(/^\d{4}/)?.[0];
    const clock = localTimeOf(code, nowDate);
    return {
      key: track.id,
      trackId: track.id,
      title,
      rest,
      artist: track.artist,
      code,
      year,
      place: [city, countryByCode(code)?.name, year, clock].filter(Boolean).join(', '),
      story,
      image: track.thumbnail,
      videoId: track.videoId,
      kind: 'song',
      playing: phase === 'playing',
      loading: phase === 'finding' || phase === 'loading',
      previous: () => usePlayer.getState().previous(),
      toggle: () => usePlayer.getState().toggle(),
      next: () => void usePlayer.getState().next(),
    };
  }, [track, phase, known, channel, discArt, now]);
}

function Progress({ archive, idle }: { archive: boolean; idle: boolean }) {
  const songAt = usePlayer((s) => s.state.position);
  const songFor = usePlayer((s) => s.state.duration || (s.queue[s.index]?.durationSec ?? 0));
  const discAt = useArchiveAudio((s) => s.position);
  const discFor = useArchiveAudio((s) => s.duration);
  const [position, duration] = archive ? [discAt, discFor] : [songAt, songFor];
  const [now, total] = [formatDuration(position) || '0:00', formatDuration(duration) || '0:00'];
  const seek = (to: number) => (archive ? useArchiveAudio.getState().seek(to) : void usePlayer.getState().seek(to));
  return (
    <div className="flex flex-col">
      <input
        type="range"
        className="range tt-range w-full"
        aria-label="Posición"
        aria-valuetext={`${now} de ${total}`}
        min={0}
        max={Math.max(1, duration)}
        value={Math.min(position, Math.max(1, duration))}
        disabled={!duration}
        onChange={(e) => seek(Number(e.target.value))}
        style={{ ['--fill' as string]: `${duration > 0 ? Math.min(100, (position / duration) * 100) : 0}%`, ['--range-fill' as string]: 'var(--accent)' }}
      />
      <div className={cx('num flex justify-between text-note text-ink-3 transition-opacity duration-300', idle && 'opacity-0')}>
        <span>{now}</span>
        <span>{total}</span>
      </div>
    </div>
  );
}

/** Un clic guarda aquí y dos lo llevan a YouTube Music: lo dice al señalarlo, no siempre. */
function LikeButton({ track }: { track: Track }) {
  const heart = useHeart(track);
  return (
    <IconButton size="lg" aria-label={heart.label} aria-pressed={heart.favorite} label={`${heart.label}\n${heart.second}`} onClick={heart.onClick} className="tt-like">
      <HeartIcon track={track} favorite={heart.favorite} size={20} />
    </IconButton>
  );
}

/** El corazón de lo que suena: canción o emisora. Un disco del archivo no tiene. */
function Like({ kind }: { kind: Piece['kind'] }) {
  const track = usePlayer((s) => s.queue[s.index] ?? null);
  const station = useRadio((s) => s.active);
  if (kind === 'song' && track) return <LikeButton key={track.id} track={track} />;
  if (kind === 'radio' && station) return <StationHeart station={station} className="tt-like !size-11" />;
  return null;
}

/** La funda, entera y cuadrada. Una etiqueta del archivo sin portada no tiene. */
function SleeveStage({ piece }: { piece: Piece }) {
  if (piece.art === 'label') return null;
  return (
    <div className="tt-sleeve">
      {piece.kind === 'radio' ? (
        <div className="sleeve"><Artwork src={piece.image} size="full" className="tt-contain size-full" fallback={<SleevePrint name={piece.title} />} /></div>
      ) : (
        <Sleeve src={piece.image} videoId={piece.videoId} alt={piece.kind === 'archive' ? piece.artist : piece.title} size="full" />
      )}
      <span aria-hidden className="tt-rail" />
    </div>
  );
}

/** En el teléfono no se monta Three.js: la funda grande, con su vinilo asomando por arriba. */
function PhoneSleeve({ piece }: { piece: Piece }) {
  return (
    <div className="tt-peek" data-art={piece.art}>
      <Vinyl
        className="tt-peek-vinyl"
        spinning={piece.playing}
        label={piece.art === 'label'
          ? <DiscPhoto src={piece.image} size="card" fallback={<SleevePrint name={piece.title} />} />
          : <Artwork src={piece.image} videoId={piece.videoId} size="card" className={piece.kind === 'radio' ? 'tt-contain size-full' : 'size-full object-cover'} fallback={<SleevePrint name={piece.title} id={piece.videoId} />} />}
      />
      <SleeveStage piece={piece} />
    </div>
  );
}

const focusChosen = (group: HTMLElement | null) => group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });

/** El color de la vista: el del disco o uno fijo. */
function Accents({ light }: { light: boolean }) {
  const chosen = useSettings((s) => s.tabletopAccent);
  const pick = (tabletopAccent: TabletopAccent) => useSettings.getState().set({ tabletopAccent });
  const option = (id: TabletopAccent, name: string, color?: string) => (
    <button key={id} type="button" role="radio" aria-checked={chosen === id} tabIndex={chosen === id ? 0 : -1} aria-label={name} title={name} className="accent-dot" data-cover={id === 'cover' || undefined} style={color ? { ['--dot' as string]: color } : undefined} onClick={() => pick(id)} />
  );
  const [open, setOpen] = useState(false);
  const now = tabletopColor(chosen, light)?.accent;
  return (
    <div className="flex items-center" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      {open ? (
        <div ref={focusChosen} role="radiogroup" aria-label="Color de acento" onKeyDown={choiceKeys} className="tt-accents flex animate-fade flex-wrap items-center">
          {option('cover', 'El color del disco')}
          {ACCENTS.map((a) => option(a.id, a.name, tabletopColor(a.id, light)!.accent))}
        </div>
      ) : (
        <button type="button" className="btn btn-icon btn-ghost accent-dot accent-now" data-cover={!now || undefined} style={now ? { ['--dot' as string]: now } : undefined} aria-expanded={false} aria-label="Color de acento" title="Color de acento" onClick={() => setOpen(true)} />
      )}
    </div>
  );
}

function SleepTimerControl() {
  const mode = useSleepTimer((s) => s.mode);
  const remainingSec = useSleepTimer((s) => s.remainingSec);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const label = formatSleepRemaining(mode, remainingSec);

  return (
    <>
      <span ref={anchorRef} className="inline-flex items-center">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={label ? `Temporizador de sueño: ${label}` : 'Temporizador de sueño'}
          title={label ? `Temporizador: ${label}` : 'Temporizador de sueño'}
          onClick={() => setOpen((o) => !o)}
          className={cx(
            'inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-note transition-colors hover:bg-sunken hover:text-ink max-md:h-11',
            mode !== 'off' ? 'bg-sunken text-ink' : 'text-ink-2',
          )}
        >
          <Clock size={15} />
          {label && <span className="num whitespace-nowrap">{label}</span>}
        </button>
      </span>
      <Menu
        anchor={anchorRef.current}
        open={open}
        align="end"
        onClose={() => setOpen(false)}
        items={[
          { label: '15 minutos', onSelect: () => useSleepTimer.getState().setMinutes(15) },
          { label: '30 minutos', onSelect: () => useSleepTimer.getState().setMinutes(30) },
          { label: '60 minutos', onSelect: () => useSleepTimer.getState().setMinutes(60) },
          { label: 'Al terminar la canción', onSelect: () => useSleepTimer.getState().setEndOfTrack() },
          ...(mode !== 'off' ? [{ label: 'Apagar temporizador', divider: true, danger: true, onSelect: () => useSleepTimer.getState().cancel() }] : []),
        ]}
      />
    </>
  );
}

function FinishControl() {
  const finish = useSettings((s) => s.tabletopFinish);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <span ref={anchorRef} className="inline-flex items-center">
        <IconButton size="md" label="Acabado del tocadiscos" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <SlidersHorizontal size={15} />
        </IconButton>
      </span>
      <Menu
        anchor={anchorRef.current}
        open={open}
        align="end"
        onClose={() => setOpen(false)}
        items={FINISH_OPTIONS.map((opt) => ({
          label: finish === opt.id ? `• ${opt.label}` : opt.label,
          onSelect: () => useSettings.getState().set({ tabletopFinish: opt.id }),
        }))}
      />
    </>
  );
}

/**
 * Modo «Sobremesa»: tocadiscos 3D («Estudio Cartográfico») en escritorio con visor de país,
 * estante físico de cola, vistas Mesa/Cenital/Funda, temporizador de sueño y notas personales.
 * En teléfono conserva la vista ligera de funda y vinilo sin cargar Three.js.
 */
export function TabletopView({ open, onClose }: { open: boolean; onClose: () => void }) {
  const piece = usePiece(open);
  const idle = useIdle(open);
  const chosen = useSettings((s) => s.tabletopAccent);
  const viewMode = useSettings((s) => s.tabletopView);
  const finish = useSettings((s) => s.tabletopFinish);
  const theme = useSettings((s) => s.theme);
  const systemLight = useMediaQuery('(prefers-color-scheme: light)');
  const light = theme === 'light' || (theme !== 'dark' && systemLight);
  const phone = useIsMobile();
  const queue = usePlayer((s) => s.queue);
  const queueIndex = usePlayer((s) => s.index);
  const [noteOpen, setNoteOpen] = useState(false);

  useOverlay(open);

  useEffect(() => {
    setNoteOpen(false);
  }, [piece?.key]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      // Con un diálogo encima, los números son suyos.
      if (useUi.getState().dialog) return;
      if (phone || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === '1') useSettings.getState().set({ tabletopView: 'desk' });
      else if (key === '2') useSettings.getState().set({ tabletopView: 'top' });
      else if (key === '3') useSettings.getState().set({ tabletopView: 'sleeve' });
      else if (key === 'v') {
        const order: TabletopViewMode[] = ['desk', 'top', 'sleeve'];
        const current = useSettings.getState().tabletopView;
        useSettings.getState().set({ tabletopView: order[(order.indexOf(current) + 1) % order.length] });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, phone]);

  const close = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    close.current?.querySelector('button')?.focus({ preventScroll: true });
    return () => void window.setTimeout(() => document.querySelector<HTMLElement>('[data-tabletop-open]')?.focus({ preventScroll: true }));
  }, [open]);

  const sleeves = useMemo<SleeveSlotData[]>(() => {
    if (!piece) return [];
    const list: SleeveSlotData[] = [{
      id: piece.key,
      title: piece.title,
      artist: piece.artist,
      src: piece.image,
      videoId: piece.videoId,
    }];
    if (piece.kind === 'song') {
      for (let i = 1; i <= 3; i++) {
        const idx = queueIndex + i;
        const t = queue[idx];
        if (!t) break;
        const [name] = splitTitle(t.title);
        list.push({
          id: t.id,
          title: name,
          artist: t.artist,
          src: t.thumbnail,
          videoId: t.videoId,
          queueIndex: idx,
        });
      }
    }
    return list;
  }, [piece, queue, queueIndex]);

  const upcomingTracks = useMemo(() => {
    if (piece?.kind !== 'song') return [];
    return queue.slice(queueIndex + 1, queueIndex + 5).map((track, offset) => ({ track, index: queueIndex + 1 + offset }));
  }, [piece?.kind, queue, queueIndex]);

  const color = tabletopColor(chosen, light);
  const accentHex = useAccentHex(color?.accent, light, piece?.key ?? '');

  if (!open) return null;

  const own = color ? { '--accent': color.accent, '--accent-text': color.accent, '--accent-strong': color.strong, '--accent-ink': color.ink } as CSSProperties : undefined;
  const fading = cx('transition-opacity duration-300', idle && 'pointer-events-none opacity-0');
  const activeView: TabletopViewMode = phone ? 'desk' : viewMode;
  const is3D = !phone && activeView !== 'sleeve';
  const cameraPreset = activeView === 'top' ? 'top' : 'desk';

  const openOnGlobe = (code: string) => {
    onClose();
    useUi.getState().openPlace(code);
  };

  const handleSeek = (progress: number) => {
    if (!piece || piece.kind === 'radio') return;
    if (piece.kind === 'archive') {
      const duration = useArchiveAudio.getState().duration;
      if (duration > 0) useArchiveAudio.getState().seek(progress * duration);
      return;
    }
    const { state, queue: q, index } = usePlayer.getState();
    const duration = state.duration || q[index]?.durationSec || 0;
    if (duration > 0) usePlayer.getState().seek(progress * duration);
  };

  const nextTrack = upcomingTracks[0];

  const textBlock = piece && (
    <section aria-label="Lo que suena" className="tt-text">
      {piece.place && (
        piece.code ? (
          <button
            type="button"
            onClick={() => openOnGlobe(piece.code!)}
            title={`Ver ${countryByCode(piece.code)?.name ?? piece.code} en el globo`}
            className="tabletop-place flex min-h-7 w-fit items-center gap-2.5 text-left text-label hover:underline"
          >
            <Flag code={piece.code} height={14} className="tt-flag" />
            <span>{piece.place}</span>
          </button>
        ) : (
          <p className="tabletop-place flex items-center gap-2.5 text-label">{piece.place}</p>
        )
      )}
      <h1 style={nameWidth(piece.title)} className={cx('headline mt-3 text-ink', piece.title.length > 34 ? 'text-hero max-md:text-heading' : 'text-page max-md:text-display')}>
        {piece.title}
      </h1>
      {piece.rest && <p className="mt-1 text-lead text-ink-3">{piece.rest}</p>}
      <p className="mt-2 text-title text-ink-2 max-md:text-lead">{piece.artist}</p>
      {piece.story?.text && (
        <p className="tabletop-story mt-5 text-body leading-relaxed text-ink-2">
          {piece.story.text}
          {piece.story.source && (
            <span className="mt-2 block text-note text-ink-3">
              {piece.story.about && `${piece.story.about} · `}
              Fuente: {piece.story.url ? <a className="link" href={piece.story.url} target="_blank" rel="noreferrer">{piece.story.source}</a> : piece.story.source}
            </span>
          )}
        </p>
      )}
      <div className="tt-controls">
        {piece.kind !== 'radio' && <Progress archive={piece.kind === 'archive'} idle={idle} />}
        <div className={cx('tt-actions', fading)}>
          <div className="tt-transport">
            <IconButton size="lg" label="Anterior" onClick={piece.previous}><SkipBack size={18} className="fill-current" /></IconButton>
            <IconButton size="lg" label={piece.playing ? 'Pausar' : 'Reproducir'} onClick={piece.toggle} className="tabletop-play">
              {piece.loading ? <Spinner size={18} /> : piece.playing ? <Pause size={20} className="fill-current" /> : <Play size={20} className="translate-x-px fill-current" />}
            </IconButton>
            <IconButton size="lg" label="Siguiente" onClick={piece.next}><SkipForward size={18} className="fill-current" /></IconButton>
          </div>
          {piece.trackId && activeView !== 'sleeve' && (
            <IconButton size="lg" label="Nota personal" active={noteOpen} onClick={() => setNoteOpen((o) => !o)}>
              <StickyNote size={18} />
            </IconButton>
          )}
          {piece.trackId && queue[queueIndex]?.id === piece.trackId && <ShareButton track={queue[queueIndex]} size={18} button="lg" className="tt-share" />}
          {piece.kind === 'song' && piece.videoId && (
            <IconButton size="lg" label="Abrir en YouTube Music" className="tt-open" onClick={() => void bridge.system.openExternal(`https://music.youtube.com/watch?v=${piece.videoId}`)}>
              <ExternalLink size={18} />
            </IconButton>
          )}
          <Like kind={piece.kind} />
        </div>
      </div>

      {piece.trackId && (activeView === 'sleeve' || noteOpen) && (
        <div className={cx('mt-5', fading)}>
          <PersonalNote noteKey={`track:${piece.trackId}`} />
        </div>
      )}

      {activeView !== 'sleeve' && nextTrack && (
        <button
          type="button"
          onClick={() => usePlayer.getState().jumpTo(nextTrack.index)}
          className={cx('tt-next mt-6 flex min-h-8 w-full items-baseline gap-2 truncate text-left text-note text-ink-3 hover:text-ink', fading)}
        >
          <span className="shrink-0">A continuación:</span>
          <span className="truncate text-ink-2">{splitTitle(nextTrack.track.title)[0]}</span>
          <span className="truncate text-ink-3">— {nextTrack.track.artist}</span>
        </button>
      )}
    </section>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Modo sobremesa"
      data-accent={color ? '' : undefined}
      data-phone={phone || undefined}
      data-view={activeView}
      data-idle={idle || undefined}
      style={own}
      className="tabletop fixed inset-0 z-50 flex flex-col overflow-x-hidden overflow-y-auto bg-paper"
    >
      <header className="tt-head-bar flex flex-none items-center justify-between gap-4">
        <div className={cx('min-w-0', fading)}>
          {!phone && piece && (
            <div role="group" aria-label="Vista del tocadiscos" className="segments">
              {VIEW_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={activeView === m.id}
                  onClick={() => useSettings.getState().set({ tabletopView: m.id })}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1">
          <div className={cx('flex items-center gap-1', fading)}>
            <SleepTimerControl />
            {!phone && <FinishControl />}
            <Accents light={light} />
          </div>
          <div ref={close} data-awake>
            <IconButton size="lg" label="Cerrar modo sobremesa" onClick={onClose} className="text-ink"><X size={20} /></IconButton>
          </div>
        </div>
      </header>

      {piece ? (
        phone ? (
          <main className="tt-main">
            <PhoneSleeve piece={piece} />
            {textBlock}
          </main>
        ) : activeView === 'sleeve' ? (
          <main className="tt-main-sleeve">
            <div className="tt-sleeve-hero">
              <SleeveStage piece={piece} />
              {upcomingTracks.length > 0 && (
                <div className={cx('mt-7 w-full', fading)}>
                  <h2 className="kicker mb-2">A continuación</h2>
                  <ul className="divide-y divide-line border-t border-line">
                    {upcomingTracks.map(({ track, index }) => {
                      const [name] = splitTitle(track.title);
                      return (
                        <li key={`${track.id}-${index}`}>
                          <button
                            type="button"
                            onClick={() => usePlayer.getState().jumpTo(index)}
                            className="flex min-h-11 w-full items-center gap-3 py-2 text-left transition-colors hover:text-ink"
                          >
                            <span className="size-9 shrink-0 overflow-hidden rounded-sm bg-sunken">
                              <Artwork src={track.thumbnail} videoId={track.videoId} size="pin" className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-label font-medium text-ink">{name}</span>
                              <span className="block truncate text-note text-ink-3">{track.artist}</span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
            {textBlock}
          </main>
        ) : (
          <main className="tt-main-3d">
            {is3D && (
              <div className="tt-stage">
                <Suspense fallback={null}>
                  <Turntable3D
                    pieceKey={piece.key}
                    kind={piece.kind}
                    art={piece.art}
                    playing={piece.playing}
                    src={piece.image}
                    videoId={piece.videoId}
                    title={piece.title}
                    artist={piece.artist}
                    year={piece.year}
                    countryCode={piece.code}
                    accentHex={accentHex}
                    light={light}
                    finish={finish}
                    view={cameraPreset}
                    idle={idle}
                    seekable={piece.kind !== 'radio'}
                    sleeves={sleeves}
                    onToggle={piece.toggle}
                    onSeek={handleSeek}
                    onOpenGlobe={openOnGlobe}
                    onSelectQueue={(idx) => usePlayer.getState().jumpTo(idx)}
                    onOpenSleeve={() => useSettings.getState().set({ tabletopView: 'sleeve' })}
                  />
                </Suspense>
              </div>
            )}
            <div className="tt-side">{textBlock}</div>
          </main>
        )
      ) : (
        <main className="grid flex-1 place-items-center">
          <p className="text-lead text-ink-2">No hay ninguna canción sonando ahora.</p>
        </main>
      )}
    </div>
  );
}
