import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, FileText, Pause, Play, X } from '@/components/icons';
import { cityName } from '@shared/cities';
import { songKey } from '@shared/trackMatch';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import type { Stop } from '@/lib/covers';
import { nameWidth } from '@/lib/nameWidth';
import { cx } from '@/lib/cx';
import { formatAudience } from '@/lib/format';
import { openPlaceId, playFrom } from '@/lib/go';
import { flyCover } from '@/lib/motion';
import { leadName } from '@/lib/past';
import { phaseOf } from '@/lib/playback';
import { agrees, discTracks, opening, type Disc } from '@/lib/songContext';
import { splitTitle } from '@/lib/title';
import { placeById } from '@/lib/worldGeometry';
import { bridge } from '@/platform/bridge';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { FromHere } from '../FromHere';
import { HeartButton } from '../HeartButton';
import { ShareButton } from '../ShareButton';
import { PersonalNote } from '../PersonalNote';
import { Glow } from '../PlayerBar';
import { Vinyl } from '../Record';
import { useSongFacts, useWiki } from '../TrackInfo';
import { Artwork, IconButton, SleevePrint, Spinner } from '../ui';
import './gatefold.css';

const LEAF = 'mb-1.5 text-label font-semibold text-ink-2';

const Waiting = ({ children }: { children: string }) => <p role="status" className="flex items-center gap-2 text-label text-ink-3"><Spinner size={13} />{children}</p>;

function Line({ track, number, on, onPlay }: { track: Track; number?: number; on: boolean; onPlay: () => void }) {
  return (
    <li>
      <button type="button" className="gate-line" data-on={on || undefined} aria-current={on || undefined} onClick={onPlay}>
        {number !== undefined && <span className="num w-5 shrink-0 text-ink-3">{number}</span>}
        <span className="min-w-0 flex-1 truncate">{splitTitle(track.title)[0]}</span>
        {number === undefined && <span className="max-w-[45%] shrink-0 truncate text-note text-ink-3">{track.artist}</span>}
        <Play size={13} aria-hidden className="gate-line-play fill-current" />
      </button>
    </li>
  );
}

/** El disco de la canción, pista por pista, y los demás del artista. */
function Album({ track, discs, country }: { track: Track; discs: Disc[]; country?: string }) {
  const [key, setKey] = useState(() => (discs.find((d) => d.here) ?? discs[0])?.key);
  const [songs, setSongs] = useState<{ key: string; tracks: Track[] }>();
  const playing = usePlayer((s) => s.queue[s.index]?.id);
  const disc = discs.find((d) => d.key === key);
  useEffect(() => {
    if (!disc) return;
    let alive = true;
    const done = (tracks: Track[]) => alive && setSongs({ key: disc.key, tracks });
    void discTracks(bridge, disc, leadName(track), country).then(done, () => done([]));
    return () => { alive = false; };
    // El disco elegido manda; la canción no cambia sin montar esto de nuevo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disc?.key]);
  if (!disc) return null;
  const tracks = songs?.key === disc.key ? songs.tracks : undefined;
  return (
    <>
      <p className="mb-1 truncate text-body font-medium text-ink">
        {disc.title}
        <span className="num font-normal text-ink-3">
          {disc.year && `, ${disc.year}`}
          {disc.label && (
            <>
              {', '}
              <button
                type="button"
                className="link hover:text-ink"
                title={`Explorar el sello ${disc.label} en el Museo de vinilos`}
                onClick={() => useUi.getState().openLab({ kind: 'archaeology', label: disc.label })}
              >
                {disc.label}
              </button>
            </>
          )}
        </span>
      </p>
      {!tracks ? <Waiting>Buscando sus canciones…</Waiting>
        : tracks.length ? <ol>{tracks.map((t, i) => <Line key={`${t.id}-${i}`} track={t} number={i + 1} on={t.id === playing || songKey(t.title) === songKey(track.title)} onPlay={() => usePlayer.getState().playList(tracks, i, disc.title)} />)}</ol>
          : <p className="text-label text-ink-3">No encontré sus canciones para escucharlas aquí.</p>}
      {discs.length > 1 && (
        <div role="group" aria-label="Otros discos" className="gate-discs">
          {discs.slice(0, 12).map((d) => (
            <button key={d.key} type="button" aria-pressed={d.key === key} aria-label={`${d.title}${d.year ? `, ${d.year}` : ''}`} title={[d.title, d.year].filter(Boolean).join(', ')} onClick={() => setKey(d.key)}>
              <Artwork src={d.thumbnail} videoId={d.songs?.[0]?.videoId} className="size-full object-cover" fallback={<SleevePrint name={d.title} id={d.key} />} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function Inside({ track, stop, order, title }: { track: Track; stop?: Stop; order: Track[]; title: string }) {
  const cache = useLibrary((s) => s.artistCountry);
  const favorite = useLibrary((s) => s.favorites.some((f) => f.id === track.id));
  const mine = usePlayer((s) => s.queue[s.index]?.id === track.id);
  const sounding = usePlayer((s) => s.queue[s.index]?.id);
  const phase = usePlayer(phaseOf);
  const cover = useRef<HTMLDivElement>(null);
  const code = countryOfTrack(track, cache);
  const country = countryByCode(code);
  const facts = useSongFacts(track, code);
  const article = useWiki(leadName(track), country?.name);
  // Un artículo que lo sitúa en otro país es de otro que se llama igual.
  const wiki = article && !agrees(article.extract, code) ? null : article;
  const about = wiki?.extract ?? facts?.context.description ?? (track.aboutSource !== 'ai' ? track.about : undefined);
  const place = placeById(stop?.place ?? code);
  const [name, rest] = splitTitle(track.title);
  const playing = mine && phase === 'playing';
  const waiting = mine && (phase === 'finding' || phase === 'loading');
  const where = [cityName(track.city), country && country.name].filter(Boolean).join(', ');
  const play = () => {
    if (!mine) flyCover(cover.current, 'bar');
    playFrom(track, order, title);
  };
  const discs = facts?.context.discs ?? [];
  const told = Boolean((track.note && track.note !== track.style) || about || facts?.context.facts.length || track.audience);
  const reading = article === undefined || facts === undefined;
  return (
    <>
      <Glow src={track.thumbnail} videoId={track.videoId} at="520px 480px at 30% 0%" />
      <div data-scroll tabIndex={0} aria-label="Dentro del disco" className="gate-page">
        <div className="gate-record">
          <Vinyl src={track.thumbnail} videoId={track.videoId} spinning={playing} className="gate-vinyl" />
          <div ref={cover} className="gate-cover">
            <Artwork src={track.thumbnail} videoId={track.videoId} size="full" song={track} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} />
          </div>
        </div>
        <div className="gate-head">
          {place ? <button type="button" className="min-h-8 max-w-full truncate text-left text-label font-medium text-place hover:underline" onClick={() => openPlaceId(place.id)}>{where || place.name}{country && track.countryUnchecked && <><span aria-hidden>?</span><span className="sr-only"> (país sin confirmar)</span></>}</button>
            : <span className="text-label text-ink-3">Lugar por confirmar</span>}
          <h2 style={nameWidth(name)} className={cx('headline line-clamp-3 text-ink', name.length > 26 ? 'text-display' : 'text-hero')} title={track.title}>{name}</h2>
          <p className="text-lead text-ink-2">{track.artist}</p>
          <p className="num text-label text-ink-3">{[track.year && `${track.year}${track.estimatedYear ? '?' : ''}`, track.style, rest].filter(Boolean).join(', ')}</p>
        </div>
        <div className="gate-actions">
          <button type="button" className="gate-play" onClick={play}>
            {waiting ? <Spinner size={16} /> : playing ? <Pause size={17} aria-hidden className="fill-current" /> : <Play size={17} aria-hidden className="fill-current" />}
            {playing || waiting ? 'Pausar' : 'Escuchar'}
          </button>
          <HeartButton track={track} favorite={favorite} size={19} />
          <ShareButton track={track} size={18} />
          <IconButton label="Ficha completa" onClick={() => useUi.getState().showInfo(track)}><FileText size={18} /></IconButton>
        </div>
        <div className="gate-leaves">
          {(told || reading) && (
            <section>
              {track.note && track.note !== track.style && <p className="text-lead leading-normal text-ink">{track.note}</p>}
              {about ? (
                <p className="prose-note">{opening(about, 620)}{wiki?.url && about === wiki.extract && <> <button type="button" className="link text-ink-3 hover:text-ink" onClick={() => void bridge.system.openExternal(wiki.url)}>Wikipedia</button></>}</p>
              ) : reading && <Waiting>Leyendo los catálogos…</Waiting>}
              {(facts?.context.facts.length || track.audience) && (
                <ul className="gate-facts">
                  {facts?.context.facts.map((f) => <li key={f}>{f}</li>)}
                  {track.audience && <li>{leadName(track)}: {formatAudience(track.audience)}.</li>}
                </ul>
              )}
            </section>
          )}
          {discs.length > 0 && <section><h3 className={LEAF}>El disco</h3><Album track={track} discs={discs} country={code} /></section>}
          {stop && stop.tracks.length > 1 && (
            <section>
              <h3 className={LEAF}>También en este punto</h3>
              <ul>{stop.tracks.filter((t) => t.id !== track.id).map((t) => <Line key={t.id} track={t} on={t.id === sounding} onPlay={() => useUi.getState().openRecord(t)} />)}</ul>
            </section>
          )}
          <FromHere place={place?.id} title={LEAF} />
          <PersonalNote noteKey={`track:${track.id}`} />
        </div>
      </div>
    </>
  );
}

/**
 * Un disco abierto junto al globo: la carátula, su historia, sus canciones y qué más suena en ese lugar, todo a la
 * vista y sin pestañas. Con las flechas se viaja al siguiente y el mundo gira hasta su lugar.
 */
export function Gatefold({ track, stops, order, title, style }: { track: Track; stops: Stop[]; order: Track[]; title: string; style: React.CSSProperties }) {
  const box = useRef<HTMLElement>(null);
  const at = order.findIndex((t) => t.id === track.id);
  const stop = useMemo(() => stops.find((s) => s.tracks.some((t) => t.id === track.id)), [stops, track.id]);
  const go = (step: number) => order.length > 1 && useUi.getState().openRecord(order[(Math.max(0, at) + step + order.length) % order.length]);
  const close = () => useUi.getState().openRecord(null);
  // Al abrir, el foco entra; al cerrar, vuelve a la fila o al pin si sigue visible, o a un control visible.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected && previous.getClientRects().length > 0 && getComputedStyle(previous).visibility !== 'hidden') {
        previous.focus({ preventScroll: true });
      } else {
        document.querySelector<HTMLElement>('[data-back-results], #search-input, [aria-label="Buscar y explorar"], main')?.focus({ preventScroll: true });
      }
    };
  }, []);
  return (
    <section
      ref={box} tabIndex={-1} aria-label={`Disco abierto: ${splitTitle(track.title)[0]}, de ${track.artist}`} className="gate" style={style}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        } else if (
          (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
          !e.ctrlKey && !e.metaKey && !e.altKey &&
          !(e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable="true"]')) &&
          (e.target === e.currentTarget || (e.target instanceof HTMLElement && Boolean(e.target.closest('.gate-page'))))
        ) {
          e.preventDefault();
          e.stopPropagation();
          go(e.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
    >
      <div className="gate-travel">
        {at >= 0 && order.length > 1 && <>
          <span className="num mr-auto text-label text-ink-3">{at + 1} de {order.length}</span>
          <IconButton size="sm" label="Disco anterior (←)" onClick={() => go(-1)}><ArrowLeft size={17} /></IconButton>
          <IconButton size="sm" label="Disco siguiente (→)" onClick={() => go(1)}><ArrowRight size={17} /></IconButton>
        </>}
        <IconButton size="sm" label="Cerrar" onClick={close}><X size={17} /></IconButton>
      </div>
      <Inside key={track.id} track={track} stop={stop} order={at < 0 ? [track, ...order] : order} title={title} />
    </section>
  );
}
