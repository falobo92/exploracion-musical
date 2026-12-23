import { useEffect, useMemo, useRef, useState } from 'react';
import { nameWidth } from '@/lib/nameWidth';
import { ChevronDown, ChevronRight, Dices, Earth, Heart, Pause, Play, Shuffle, Sparkles } from 'lucide-react';
import { cityName } from '@shared/cities';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { askFirst, askForYou, askMadness, askNew, askSurprise } from '@/lib/askFirst';
import { playFrom } from '@/lib/go';
import { plural } from '@/lib/format';
import { prefetchTrackDetails } from '@/lib/pinPrefetch';
import { phaseOf } from '@/lib/playback';
import { splitTitle } from '@/lib/title';
import { useShowcase } from '@/hooks/useShowcase';
import { useExplore } from '@/stores/explore';
import { useFinds } from '@/stores/finds';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { SearchBox } from '@/components/Search';
import { Artwork, IconButton, Menu, SleevePrint, Spinner } from '@/components/ui';
import { AiLine } from './AiLine';
import { PlacesMenu } from './Places';
import './home.css';

export const SHOWCASE_TITLE = 'Hoy en el globo';

/** «Adís Abeba, Etiopía». */
export function whereFrom(track: Track): string {
  const country = countryByCode(track.countryCode)?.name;
  return [cityName(track.city), country && `${country}${track.countryUnchecked ? '?' : ''}`].filter(Boolean).join(', ');
}

/** Una sola puerta a lo inesperado. Las variantes esperan detrás de la flecha. */
function Surprise() {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const busy = useExplore((s) => s.status === 'running');
  return (
    <span className="surprise">
      <button type="button" disabled={busy} onClick={() => askSurprise()}><Dices size={17} aria-hidden />Sorpréndeme</button>
      <button ref={anchor} type="button" disabled={busy} aria-label="Otras formas de sorprenderte" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={16} aria-hidden /></button>
      <Menu anchor={anchor.current} open={open} align="start" onClose={() => setOpen(false)} items={[
        { label: 'Un país que no has escuchado', icon: <Earth size={16} />, onSelect: () => askNew() },
        { label: 'Según lo que escuchas', icon: <Heart size={16} />, onSelect: askForYou },
        { label: 'Locura: lo más raro del mundo', icon: <Sparkles size={16} />, onSelect: () => askMadness() },
      ]} />
    </span>
  );
}

/** Con una búsqueda hecha, siempre hay cómo volver a ella. */
export function LastSearch() {
  const title = useExplore((s) => s.note?.title);
  const found = useExplore((s) => s.results.length);
  const running = useExplore((s) => s.status === 'running');
  if (!running && !found) return null;
  return (
    <button type="button" data-back-results className="last-search" onClick={() => useUi.getState().setPane('results')}>
      <span className="truncate">{title || 'Tu búsqueda'}</span>
      <span className="num shrink-0 text-ink-3">{running ? 'buscando…' : plural(found, 'canción', 'canciones')}</span>
      <ChevronRight size={16} aria-hidden className="shrink-0 text-ink-3" />
    </button>
  );
}

function PlayMark({ track, order, size = 'md' }: { track: Track; order: Track[]; size?: 'md' | 'lg' }) {
  const mine = usePlayer((s) => s.queue[s.index]?.id === track.id);
  const phase = usePlayer(phaseOf);
  const playing = mine && phase === 'playing';
  const waiting = mine && (phase === 'finding' || phase === 'loading');
  const [name] = splitTitle(track.title);
  const Icon = playing ? Pause : Play;
  return (
    <button type="button" className="play-mark" data-size={size} data-on={mine || undefined} aria-label={`${playing || waiting ? 'Pausar' : 'Escuchar'} ${name}, de ${track.artist}`} onClick={() => playFrom(track, order, SHOWCASE_TITLE)}>
      {waiting ? <Spinner size={16} /> : <Icon size={size === 'lg' ? 20 : 16} aria-hidden className={playing ? 'fill-current' : 'translate-x-px fill-current'} />}
    </button>
  );
}

const look = (track: Track) => ({
  onPointerEnter: () => {
    useUi.getState().setHoverTrack(track.id);
    prefetchTrackDetails(track, track.countryCode);
  },
  onPointerLeave: () => useUi.getState().setHoverTrack(null),
  onFocus: () => useUi.getState().setHoverTrack(track.id),
  onBlur: () => useUi.getState().setHoverTrack(null),
});

/** El disco del día: grande, con su lugar y su porqué. */
function Feature({ track, order }: { track: Track; order: Track[] }) {
  // Con su disco abierto al lado, el botón grande está allí: dos iguales confunden.
  const open = useUi((s) => s.record?.id === track.id);
  const [name] = splitTitle(track.title);
  return (
    <article className="feature" {...look(track)}>
      <button type="button" className="feature-cover" aria-label={`Abrir el disco de ${name}`} onClick={() => useUi.getState().openRecord(track)}>
        <span className="feature-disc" aria-hidden />
        <span className="feature-art"><Artwork src={track.thumbnail} videoId={track.videoId} size="card" song={track} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} /></span>
      </button>
      <div className="min-w-0">
        <p className="truncate text-label font-medium text-place">{whereFrom(track)}</p>
        <h3 style={nameWidth(name)} className="headline mt-1 line-clamp-3 text-display text-ink" title={track.title}>{name}</h3>
        <p className="mt-1.5 truncate text-body text-ink-2">{track.artist}</p>
        {(track.note || track.style) && <p className="mt-2 line-clamp-2 text-label leading-snug text-ink-3">{track.note || track.style}</p>}
      </div>
      {!open && <PlayMark track={track} order={order} size="lg" />}
    </article>
  );
}

function Row({ track, order }: { track: Track; order: Track[] }) {
  const open = useUi((s) => s.record?.id === track.id);
  const [name] = splitTitle(track.title);
  return (
    <li className="showcase-row" data-open={open || undefined} {...look(track)}>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-3.5 text-left" title={`Abrir el disco de ${name}`} onClick={() => useUi.getState().openRecord(track)}>
        <span className="size-[52px] shrink-0 overflow-hidden rounded-sm bg-sunken"><Artwork src={track.thumbnail} videoId={track.videoId} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-medium text-ink">{name}</span>
          <span className="block truncate text-label text-ink-2">{track.artist}</span>
        </span>
        <span className="max-w-[38%] shrink-0 truncate text-label text-ink-3">{countryByCode(track.countryCode)?.name}</span>
      </button>
      <PlayMark track={track} order={order} />
    </li>
  );
}

/** Lo que está puesto en el globo, en lista: tocar una fila abre su disco sobre el mapa. */
function Showcase() {
  const tracks = useShowcase();
  const loading = useFinds((s) => s.loading);
  const [first, ...rest] = tracks;
  if (!first) return loading ? <p className="mt-10 flex items-center gap-2.5 text-label text-ink-3"><Spinner size={14} />Buscando discos para el globo…</p> : null;
  return (
    <section aria-label={SHOWCASE_TITLE} aria-busy={loading} className="mt-9">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lead font-semibold tracking-[-0.02em] text-ink">{SHOWCASE_TITLE}</h2>
        <IconButton label="Buscar otros hallazgos" disabled={loading} onClick={() => void useFinds.getState().more()}>{loading ? <Spinner size={16} /> : <Shuffle size={16} />}</IconButton>
      </div>
      <Feature track={first} order={tracks} />
      <ul className="mt-4">{rest.map((track) => <Row key={track.id} track={track} order={tracks} />)}</ul>
    </section>
  );
}

function Recent() {
  const recent = useExplore((s) => s.recent);
  const shown = useMemo(() => [...recent].sort((a, b) => b.at - a.at).slice(0, 4), [recent]);
  if (!shown.length) return null;
  return (
    <section aria-label="Búsquedas recientes" className="mt-9">
      <h2 className="mb-1.5 text-lead font-semibold tracking-[-0.02em] text-ink">Tus búsquedas</h2>
      {shown.map((r) => (
        <button key={r.text} type="button" className="block min-h-9 w-full truncate text-left text-body text-ink-2 hover:text-ink" onClick={() => askFirst(r.text, r.criteria, { text: r.text })}>
          <span className="first-letter:uppercase">{r.text}</span>
        </button>
      ))}
    </section>
  );
}

/** El inicio del escritorio: una pregunta, un campo para contestarla y los discos que hay hoy en el globo. */
export function Home() {
  const busy = useExplore((s) => s.status === 'running');
  useEffect(() => {
    if (busy) return;
    const timer = window.setTimeout(() => void useFinds.getState().today(), 2500);
    return () => window.clearTimeout(timer);
  }, [busy]);
  return (
    <div className="pb-4">
      <h1 style={nameWidth('¿De dónde suena hoy?')} className="headline mb-6 text-page text-ink">¿De dónde suena hoy?</h1>
      <SearchBox hero />
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        <Surprise />
        <PlacesMenu />
      </div>
      <LastSearch />
      <Showcase />
      <Recent />
      <AiLine />
    </div>
  );
}
