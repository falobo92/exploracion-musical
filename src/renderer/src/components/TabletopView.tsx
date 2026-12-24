import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ExternalLink, Pause, Play, SkipBack, SkipForward, X } from '@/components/icons';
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
import { ACCENTS, tabletopColor, type TabletopAccent } from '@/lib/tabletopAccent';
import { splitTitle } from '@/lib/title';
import { useArchiveAudio } from '@/stores/archiveAudio';
import { stepChannel, toggleChannel, useChannel } from '@/stores/channel';
import { bridge } from '@/platform/bridge';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useRadio } from '@/stores/radio';
import { useSettings } from '@/stores/settings';
import { HeartIcon, useHeart } from './HeartButton';
import { DiscPhoto, Sleeve, Vinyl } from './Record';
import { StationHeart } from './StationHeart';
import { Turntable } from './Turntable';
import { Artwork, Flag, IconButton, SleevePrint, Spinner, useOverlay } from './ui';
import './tabletop.css';

/** Lo que hay sobre la mesa, venga de la cola, de una emisora o del museo. */
interface Piece {
  key: string;
  title: string;
  rest?: string;
  artist: string;
  code?: string;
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

function usePiece(on: boolean): Piece | null {
  const track = usePlayer((s) => s.queue[s.index] ?? null);
  const phase = usePlayer(phaseOf);
  const known = useLibrary((s) => s.artistCountry);
  const channel = useChannel();
  const now = useMinute(on);
  const discArt = useDiscArt(channel?.kind === 'archive' ? channel.art ?? 'cover' : 'cover', channel?.image) ?? 'cover';
  return useMemo(() => {
    if (channel) {
      return {
        key: channel.title, title: channel.title, artist: channel.detail, code: channel.countryCode,
        place: channel.kind === 'radio' ? 'En directo' : [countryByCode(channel.countryCode)?.name, channel.year, channel.art === 'label' ? 'disco de 78 vueltas' : 'disco del archivo'].filter(Boolean).join(', '),
        // De un 78 interesa el objeto; la hora de su país no cuenta nada de una grabación de hace ochenta años.
        story: channel.art === 'label' ? { text: 'Goma laca a 78 vueltas, un formato que dejó de fabricarse hacia 1960.' } : channel.kind === 'radio' && channel.countryCode ? { text: factsOf(channel.countryCode, new Date(now * 60_000)) } : undefined,
        image: channel.image, kind: channel.kind, art: channel.kind === 'archive' ? discArt : undefined, playing: channel.status === 'playing', loading: channel.status === 'loading',
        previous: () => stepChannel(-1), toggle: toggleChannel, next: () => stepChannel(1),
      };
    }
    if (!track) return null;
    const code = track.countryUnchecked ? undefined : countryOfTrack(track, known);
    const [title, rest] = splitTitle(track.title);
    const scene = code && track.style ? sceneNote(code, track.style) : undefined;
    // Siempre hay algo que leer: lo comprobado de la canción, lo que consta del artista, su escena o su lugar ahora mismo.
    const story = track.evidence?.status === 'verified' && track.evidence.claim
      ? { text: track.evidence.claim, source: track.evidence.sources[0]?.label, url: track.evidence.sources[0]?.url }
      : scene ? { text: scene.line.replace(/[^.!?…]$/, '$&.'), about: track.style, source: 'Wikipedia', url: scene.url }
        : track.about && track.about.length > 30 && track.aboutSource && track.aboutSource !== 'ai' ? { text: track.about }
          : code ? { text: factsOf(code, new Date(now * 60_000)) } : undefined;
    const city = track.aboutSource !== 'ai' && code ? cityName(track.city) : undefined;
    const year = track.estimatedYear ? undefined : track.year?.match(/^\d{4}/)?.[0];
    return {
      key: track.id, title, rest, artist: track.artist, code, place: [city, countryByCode(code)?.name, year].filter(Boolean).join(', '), story,
      image: track.thumbnail, videoId: track.videoId, kind: 'song', playing: phase === 'playing', loading: phase === 'finding' || phase === 'loading',
      previous: () => usePlayer.getState().previous(), toggle: () => usePlayer.getState().toggle(), next: () => void usePlayer.getState().next(),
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
      <input type="range" className="range tt-range w-full" aria-label="Posición" aria-valuetext={`${now} de ${total}`} min={0} max={Math.max(1, duration)} value={Math.min(position, Math.max(1, duration))} disabled={!duration}
        onChange={(e) => seek(Number(e.target.value))} style={{ ['--fill' as string]: `${duration > 0 ? Math.min(100, (position / duration) * 100) : 0}%`, ['--range-fill' as string]: 'var(--accent)' }} />
      <div className={cx('num flex justify-between text-note text-ink-3 transition-opacity duration-300', idle && 'opacity-0')}><span>{now}</span><span>{total}</span></div>
    </div>
  );
}

/** Un clic guarda aquí y dos lo llevan a YouTube Music: lo dice al señalarlo, no siempre. */
function LikeButton({ track }: { track: Track }) {
  const heart = useHeart(track);
  return (
    <IconButton size="lg" aria-label={heart.label} aria-pressed={heart.favorite} label={`${heart.label}\n${heart.second}`} onClick={heart.onClick} className="tt-like"><HeartIcon track={track} favorite={heart.favorite} size={20} /></IconButton>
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

/** En el teléfono no cabe un plato: la funda grande, con su vinilo asomando por arriba. */
function PhoneSleeve({ piece }: { piece: Piece }) {
  return (
    <div className="tt-peek" data-art={piece.art}>
      <Vinyl className="tt-peek-vinyl" spinning={piece.playing} label={piece.art === 'label' ? <DiscPhoto src={piece.image} size="card" fallback={<SleevePrint name={piece.title} />} /> : <Artwork src={piece.image} videoId={piece.videoId} size="card" className={piece.kind === 'radio' ? 'tt-contain size-full' : 'size-full object-cover'} fallback={<SleevePrint name={piece.title} id={piece.videoId} />} />} />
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
    // Un punto con el color puesto; al pedirlos, los demás ocupan su lugar y se guardan solos al irse.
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

/**
 * Modo «Sobremesa»: vista calma centrada en el disco girando, el lugar de origen y un texto breve. Los mandos se
 * atenúan tras 5 s sin mover el puntero, dejando Cerrar siempre visible y operable.
 */
export function TabletopView({ open, onClose }: { open: boolean; onClose: () => void }) {
  const piece = usePiece(open);
  const idle = useIdle(open);
  const chosen = useSettings((s) => s.tabletopAccent);
  const theme = useSettings((s) => s.theme);
  const systemLight = useMediaQuery('(prefers-color-scheme: light)');
  const light = theme === 'light' || (theme !== 'dark' && systemLight);
  const phone = useIsMobile();
  useOverlay(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  // El foco entra en Cerrar y, al salir, vuelve al botón que la abrió.
  const close = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    close.current?.querySelector('button')?.focus({ preventScroll: true });
    return () => void window.setTimeout(() => document.querySelector<HTMLElement>('[data-tabletop-open]')?.focus({ preventScroll: true }));
  }, [open]);
  if (!open) return null;

  const color = tabletopColor(chosen, light);
  const own = color ? { '--accent': color.accent, '--accent-text': color.accent, '--accent-strong': color.strong, '--accent-ink': color.ink } as CSSProperties : undefined;
  const fading = cx('transition-opacity duration-300', idle && 'pointer-events-none opacity-0');
  const accents = (
    <div className={fading}><Accents light={light} /></div>
  );
  return (
    <div role="dialog" aria-modal="true" aria-label="Modo sobremesa" data-accent={color ? '' : undefined} data-phone={phone || undefined} style={own} className="tabletop fixed inset-0 z-50 flex flex-col overflow-x-hidden overflow-y-auto bg-paper">
      <header className="tt-head-bar flex flex-none items-center justify-end gap-4">
        <div className="flex items-center gap-1">
          {accents}
          <div ref={close} data-awake>
            <IconButton size="lg" label="Cerrar modo sobremesa" onClick={onClose} className="text-ink"><X size={20} /></IconButton>
          </div>
        </div>
      </header>

      {piece ? (
        <main className="tt-main">
          {phone ? <PhoneSleeve piece={piece} /> : (
            <>
              <Turntable kind={piece.kind} art={piece.art} playing={piece.playing} src={piece.image} videoId={piece.videoId} name={piece.title} />
              <div className="tt-middle"><SleeveStage piece={piece} /></div>
            </>
          )}
          <section aria-label="Lo que suena" className="tt-text">
            {piece.place && <p className="tabletop-place flex items-center gap-2.5 text-label"><Flag code={piece.code} height={14} className="tt-flag" />{piece.place}</p>}
            <h1 style={nameWidth(piece.title)} className={cx('headline mt-3 text-ink', piece.title.length > 34 ? 'text-hero max-md:text-heading' : 'text-page max-md:text-display')}>{piece.title}</h1>
            {piece.rest && <p className="mt-1 text-lead text-ink-3">{piece.rest}</p>}
            <p className="mt-2 text-title text-ink-2 max-md:text-lead">{piece.artist}</p>
            {piece.story?.text && (
              <p className="tabletop-story mt-5 text-body leading-relaxed text-ink-2">
                {piece.story.text}
                {piece.story.source && <span className="mt-2 block text-note text-ink-3">{piece.story.about && `${piece.story.about} · `}Fuente: {piece.story.url ? <a className="link" href={piece.story.url} target="_blank" rel="noreferrer">{piece.story.source}</a> : piece.story.source}</span>}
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
                {piece.kind === 'song' && piece.videoId && <IconButton size="lg" label="Abrir en YouTube Music" className="tt-open" onClick={() => void bridge.system.openExternal(`https://music.youtube.com/watch?v=${piece.videoId}`)}><ExternalLink size={18} /></IconButton>}
                <Like kind={piece.kind} />
              </div>
            </div>
          </section>
        </main>
      ) : <main className="grid flex-1 place-items-center"><p className="text-lead text-ink-2">No hay ninguna canción sonando ahora.</p></main>}
    </div>
  );
}
