import { useRef, useState } from 'react';
import { nameWidth } from '@/lib/nameWidth';
import { ChevronDown, ChevronRight, Compass, Earth, Heart, Pause, Play, RotateCw, Shuffle, Sparkles } from '@/components/icons';
import { cityName } from '@shared/cities';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { askForYou, askMadness, askNew, askSurprise } from '@/lib/askFirst';
import { playFrom } from '@/lib/go';
import { plural } from '@/lib/format';
import { entryOf, MODE_GROUPS, openEntry } from '@/lib/modes';
import { prefetchTrackDetails } from '@/lib/pinPrefetch';
import { phaseOf } from '@/lib/playback';
import { splitTitle } from '@/lib/title';
import { useShowcase } from '@/hooks/useShowcase';
import { useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { useAccounts, useActiveAi } from '@/stores/accounts';
import { channelNow } from '@/stores/channel';
import { canTaste } from '@/stores/taste';
import { useToday } from '@/stores/today';
import { useUi } from '@/stores/ui';
import { SearchBox } from '@/components/Search';
import { Artwork, IconButton, Menu, SleevePrint, Spinner } from '@/components/ui';
import { hasAccounts } from '@/platform/bridge';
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
      <button type="button" disabled={busy} onClick={() => askSurprise()}><Shuffle size={15} aria-hidden />Sorpréndeme</button>
      <button ref={anchor} type="button" disabled={busy} aria-label="Otras formas de sorprenderte" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={16} aria-hidden /></button>
      <Menu anchor={anchor.current} open={open} align="start" onClose={() => setOpen(false)} items={[
        { label: 'Un país que no has escuchado', icon: <Earth size={16} />, onSelect: () => askNew() },
        { label: 'Según lo que escuchas', icon: <Heart size={16} />, onSelect: askForYou },
        { label: 'Locura: lo más raro del mundo', icon: <Sparkles size={16} />, onSelect: () => askMadness() },
      ]} />
    </span>
  );
}

/** Las otras formas de recorrer el mundo, en un solo menú: el inicio no las enseña todas a la vez. */
function ModesMenu() {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // La sobremesa necesita algo puesto: en silencio empiezan los discos del globo.
  const start = () => {
    const { tracks } = useToday.getState();
    if (tracks[0] && !usePlayer.getState().current() && !channelNow()) playFrom(tracks[0], tracks, SHOWCASE_TITLE);
  };
  // Donde no puede sonar un fragmento sin nombre, adivinar a ciegas no tiene gracia.
  const kinds = MODE_GROUPS.flatMap((g) => g.kinds).filter((k) => k !== 'blindMap' || canTaste);
  return (
    <>
      <button ref={anchor} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-10 items-center gap-2 text-label font-medium text-ink-2 transition-colors hover:text-ink">
        <Compass size={15} aria-hidden />Modos<ChevronDown size={12} aria-hidden />
      </button>
      <Menu anchor={anchor.current} open={open} align="start" onClose={() => setOpen(false)} items={kinds.map((kind) => {
        const { name, icon: Icon } = entryOf(kind);
        return { label: name, icon: <Icon size={16} />, onSelect: () => openEntry(kind, start) };
      })} />
    </>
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

/** Lo que está puesto en el globo, en lista: tocar una fila abre su disco sobre el mapa. Llega entera o no se dibuja. */
function Showcase() {
  const tracks = useShowcase();
  const loading = useToday((s) => s.loading);
  const [first, ...rest] = tracks;
  if (!first) return null;
  return (
    <section aria-label={SHOWCASE_TITLE} aria-busy={loading} className="mt-9">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lead font-semibold tracking-[-0.02em] text-ink">{SHOWCASE_TITLE}</h2>
        <IconButton label="Otros discos" disabled={loading} onClick={() => void useToday.getState().another()}>{loading ? <Spinner size={16} /> : <RotateCw size={15} />}</IconButton>
      </div>
      <Feature track={first} order={tracks} />
      <ul className="mt-4">{rest.map((track) => <Row key={track.id} track={track} order={tracks} />)}</ul>
    </section>
  );
}

/** Solo si falta: con la IA puesta, quién propone las canciones se ve en Ajustes. */
function ConnectAi() {
  const ai = useActiveAi();
  const checked = useAccounts((s) => s.aiChecked);
  if (ai || (!checked && hasAccounts)) return null;
  return <button type="button" onClick={() => useUi.getState().showSettings('ai')} className="link mt-8 text-note text-ink-3 hover:text-ink">{hasAccounts ? 'Conectar tu IA' : 'Activar Gemini'}</button>;
}

/** El inicio del escritorio: una pregunta, un campo para contestarla y los discos que hay hoy en el globo. */
export function Home() {
  return (
    <div className="pb-4">
      <h1 style={nameWidth('¿De dónde suena hoy?')} className="headline mb-6 text-page text-ink">¿De dónde suena hoy?</h1>
      <SearchBox hero />
      <div className="ways mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        <Surprise />
        <PlacesMenu />
        <ModesMenu />
      </div>
      <LastSearch />
      <Showcase />
      <ConnectAi />
    </div>
  );
}
