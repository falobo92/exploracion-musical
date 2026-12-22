import { Fragment, memo, useCallback, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { Check, CircleDashed, CircleHelp, Copy, Earth, Ellipsis, ExternalLink, FileText, Heart, ListEnd, ListStart, Pause, Play, Radio, Search, ThumbsUp, Trash2 } from 'lucide-react';
import type { Track } from '@shared/types';
import { regionById, type Region } from '@shared/regions';
import { formatDuration } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { countryByAi } from '@/lib/origins';
import { cx } from '@/lib/cx';
import { trackUrl } from '@/lib/export';
import { formatAudience, formatViews } from '@/lib/format';
import { isLiked, toggleLike } from '@/lib/likes';
import { flyCover } from '@/lib/motion';
import { phaseOf, upNext } from '@/lib/playback';
import { splitTitle } from '@/lib/title';
import { byTrust, trackTrust, type Asked, type Trust, type TrustState } from '@/lib/trust';
import { bridge, errorMessage, hasAccounts } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { useExternal } from '@/stores/external';
import { artistKey, countryOfTrack, useLibrary } from '@/stores/library';
import { radioFollows, usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { HeartButton, HeartIcon } from './HeartButton';
import { Record } from './Record';
import { IconButton, Menu, Spinner, type MenuItem } from './ui';

export function trackMenuItems(track: Track, extra: MenuItem[] = []): MenuItem[] {
  const player = usePlayer.getState();
  const ui = useUi.getState();
  const library = useLibrary.getState();
  const yt = useAccounts.getState().accounts.youtube;
  const fav = library.isFavorite(track.id);
  const liked = isLiked(useExternal.getState().liked, track);
  const country = countryOfTrack(track, library.artistCountry);
  const artist = track.artist.split(',')[0];
  return [
    { label: 'Reproducir ahora', icon: <Play size={15} />, onSelect: () => player.playTrack(track) },
    { label: 'Reproducir a continuación', icon: <ListStart size={15} />, onSelect: () => player.enqueue([track], 'next') },
    { label: 'Añadir a la cola', icon: <ListEnd size={15} />, onSelect: () => player.enqueue([track], 'end') },
    { label: 'Radio a partir de esta', icon: <Radio size={15} />, onSelect: () => void player.startRadio(track), disabled: !hasAccounts },
    {
      label: fav ? 'Quitar de favoritas' : 'Guardar en favoritas',
      icon: <Heart size={15} className={fav ? 'fill-current' : ''} />,
      onSelect: () => {
        const added = useLibrary.getState().toggleFavorite(track);
        ui.toast(added ? 'Guardada en favoritas' : 'Quitada de favoritas', 'success');
      },
      divider: true,
    },
    {
      label: liked ? 'Quitar «Me gusta» de YouTube Music' : 'Me gusta en YouTube Music',
      icon: <ThumbsUp size={15} className={liked ? 'fill-current' : ''} />,
      disabled: !yt.connected || !track.videoId,
      onSelect: () => void toggleLike(track),
    },
    {
      label: 'Sobre la canción',
      icon: <FileText size={15} />,
      onSelect: () => ui.showInfo(track),
    },
    {
      label: `Más como ${artist}`,
      icon: <Search size={15} />,
      onSelect: () => {
        ui.setView('explore');
        void useExplore.getState().run({ text: `música parecida a ${artist}`, countryCode: '', scene: '' });
      },
    },
    {
      label: country ? `Ver ${countryByCode(country)?.name ?? country} en el mapa` : 'País desconocido',
      icon: <Earth size={15} />,
      disabled: !country,
      onSelect: () => ui.openPlace(country!),
    },
    { label: 'Abrir en YouTube Music', icon: <ExternalLink size={15} />, onSelect: () => void bridge.system.openExternal(trackUrl(track)), divider: true },
    {
      label: track.spotifyUri ? 'Abrir en Spotify' : 'Buscar en Spotify',
      icon: <ExternalLink size={15} />,
      onSelect: () => void bridge.spotify.open(track.spotifyUri ? { uri: track.spotifyUri } : { query: `${track.artist} ${track.title}` }).catch((e) => ui.toast(errorMessage(e), 'error')),
    },
    {
      label: 'Copiar enlace',
      icon: <Copy size={15} />,
      onSelect: () =>
        void navigator.clipboard
          .writeText(trackUrl(track))
          .then(() => ui.toast('Enlace copiado', 'success'))
          .catch(() => ui.toast('No pude copiar el enlace', 'error')),
    },
    ...extra,
  ];
}

export function removeItem(label: string, onSelect: () => void): MenuItem {
  return { label, icon: <Trash2 size={15} />, onSelect, danger: true, divider: true };
}

/** Lo que pidió la búsqueda: solo de eso se muestran las dudas. */
export { byTrust, type Asked } from '@/lib/trust';

interface RowProps {
  track: Track;
  active: boolean;
  playing: boolean;
  /** Pedida y aún sin sonar. */
  waiting: boolean;
  /** Es la que viene después. */
  next: boolean;
  /** Puesto en la lista, para que las carpetas lleguen una a una. */
  position: number;
  favorite: boolean;
  country?: string;
  /** El país está comprobado (no es solo el de la búsqueda). */
  countrySure?: boolean;
  region?: Region;
  /** El lugar ya lo dice la búsqueda: no se repite en cada fila. */
  known?: boolean;
  trust?: Trust;
  /** Lo que falta por confirmar, si no lo dice ya el encabezado del grupo. */
  gap?: string;
  onPlay: (track: Track) => void;
  menuExtra?: (track: Track, index: number) => MenuItem[];
  index: number;
  meta?: ReactNode;
}

const TRUST_ICON: Record<TrustState, ReactNode> = {
  ok: <Check size={14} className="text-ok" aria-label="Comprobado" />,
  said: <CircleDashed size={14} className="text-warn" aria-label="Sin confirmar" />,
  missing: <CircleHelp size={14} className="text-warn" aria-label="Falta el dato" />,
};

/** De dónde sale cada dato de la canción, línea por línea. */
function Evidence({ track, trust }: { track: Track; trust: Trust }) {
  const why = track.origin === 'ai' && track.note && !track.note.startsWith('Búsqueda') ? track.note : undefined;
  return (
    <div className="pt-1 pb-3">
      <dl className="grid grid-cols-[18px_88px_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1 text-[13.5px]">
        {trust.checks.map((c) => (
          <Fragment key={c.what}>
            <span className="translate-y-0.5">{TRUST_ICON[c.state]}</span>
            <dt className="text-ink-3">{c.what}</dt>
            <dd className="text-ink">{c.detail}</dd>
          </Fragment>
        ))}
        {track.instruments?.length ? (
          <>
            <span className="translate-y-0.5">{TRUST_ICON[track.instrumentsSource === 'verified' ? 'ok' : 'said']}</span>
            <dt className="text-ink-3">Instrumentos</dt>
            <dd className="text-ink">{track.instruments.join(', ')} ({track.instrumentsSource === 'verified' ? 'créditos de MusicBrainz' : 'estimados por tu IA'})</dd>
          </>
        ) : null}
        {track.bpm ? (
          <>
            <span className="translate-y-0.5">{TRUST_ICON[track.bpmSource === 'verified' ? 'ok' : 'said']}</span>
            <dt className="text-ink-3">Tempo</dt>
            <dd className="text-ink">{track.bpm} BPM{track.bpmSource === 'verified' ? '' : ', estimado por tu IA'}</dd>
          </>
        ) : null}
      </dl>
      {why && <p className="prose-note mt-2 max-w-[60ch]">{why}</p>}
    </div>
  );
}

const TrackRow = memo(function TrackRow({ track, index, active, playing, waiting, next, position, favorite, country, countrySure = true, region, known, trust, gap, onPlay, menuExtra, meta }: RowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const resolvable = Boolean(track.videoId) || hasAccounts;
  const sleeve = useRef<HTMLButtonElement>(null);
  // La canción se pide primero; el viaje de la portada no la retrasa.
  const play = () => {
    onPlay(track);
    if (!active) flyCover(sleeve.current, 'bar');
  };
  // La carpeta sigue al puntero sin volver a dibujar la fila.
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = sleeve.current;
    if (!box || e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = box.getBoundingClientRect().left + box.offsetWidth / 2;
    box.style.setProperty('--tx', String(Math.max(-1, Math.min(1, (e.clientX - x) / 120))));
    box.style.setProperty('--ty', String(Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1))));
  };
  const doubt = trust?.level === 'partial' || trust?.level === 'open';
  const [name, rest] = splitTitle(track.title);
  const home = countryByCode(country);
  // En una búsqueda por región el lugar es la región: «Rapa Nui», y con duda «Rapa Nui?», no «Chile?».
  const place = region && home?.code === region.country ? region.label : home?.name;
  const open = () => home && useUi.getState().openPlace(home.code, place === region?.label ? region?.id : null);
  const year = track.year ? `${track.year}${track.estimatedYear ? '?' : ''}` : '';
  const yearTitle = track.estimatedYear ? 'Año según tu IA, sin confirmar' : undefined;
  const views = [track.views !== undefined && `${track.views.toLocaleString('es')} reproducciones en YouTube`, track.audience && `${track.artist.split(',')[0]}: ${formatAudience(track.audience)}`].filter(Boolean).join('\n') || (track.popularityUnchecked ? 'YouTube no da la cifra' : undefined);

  const why = trust && <button type="button" aria-expanded={details} className="max-w-full truncate text-left text-[13.5px] text-ink-3 hover:text-ink-2 hover:underline" onClick={() => setDetails(!details)}>{gap}</button>;
  const items = () => [
    ...trackMenuItems(track, menuExtra?.(track, index)),
    ...(trust ? [{ label: details ? 'Ocultar la comprobación' : 'De dónde sale cada dato', icon: <Check size={15} />, onSelect: () => setDetails(!details), divider: true }] : []),
  ];

  return (
    <div
      role="row"
      tabIndex={0}
      data-track-id={track.id}
      onPointerMove={point}
      onPointerEnter={() => {
        useUi.getState().setHoverTrack(track.id);
        if (home) useUi.getState().setHoverPlace(place === region?.label ? region!.id : home.code);
      }}
      onPointerLeave={() => {
        useUi.getState().setHoverTrack(null);
        useUi.getState().setHoverPlace(null);
      }}
      onDoubleClick={(event) => {
        if (resolvable && !(event.target as HTMLElement).closest('button')) play();
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === 'Enter' && resolvable) play();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      className={cx('group relative -mx-2 rounded-xl px-2', active ? 'bg-sunken' : 'hover:bg-sunken/80', doubt && 'doubt')}
      style={{ '--n': Math.min(position, 14) } as CSSProperties}
    >
      <div className="track-row grid grid-cols-[56px_minmax(0,1fr)_72px] items-center gap-3.5 py-[7px] @min-[640px]/list:grid-cols-[56px_minmax(0,1fr)_minmax(90px,150px)_44px_60px_72px]">
        <button ref={sleeve} type="button" onClick={play} disabled={!resolvable} aria-label={`Escuchar ${track.title}`} className="crate relative size-14 rounded-md">
          <span className="tilt block">
            <Record src={track.thumbnail} videoId={track.videoId} alt={`${track.artist} ${track.title}`} size={56} out={playing ? 0.34 : waiting || active ? 0.2 : next ? 0.14 : 0} spinning={playing}>
              <span className="glare" />
              <span className={cx('absolute inset-0 grid place-items-center text-white transition-opacity', waiting || (active && !playing) ? 'bg-black/50 opacity-100' : 'bg-black/35 opacity-0 group-hover:opacity-100')}>
                {waiting ? <Spinner size={16} /> : playing ? <Pause size={19} className="fill-current" /> : <Play size={19} className="ml-0.5 fill-current" />}
              </span>
            </Record>
          </span>
          {doubt && <span aria-hidden className="stamp">?</span>}
        </button>
        <div className="crate-text min-w-0 pl-2">
          <button type="button" className="block w-full min-w-0 text-left" title={track.title} onClick={play} disabled={!resolvable}>
            <span className={cx('block truncate text-[16.5px] leading-snug font-[560] tracking-[-0.01em]', active ? 'text-accent-text' : doubt ? 'text-ink-2' : 'text-ink')}>
              {name}
              {rest && <span className="font-normal text-ink-3"> {rest}</span>}
            </span>
            <span className="block truncate text-[14.5px] text-ink-3">
              {next && <span className="text-accent-text">Sigue · </span>}
              {track.artist}
              {track.audience && <span className="hidden @min-[640px]/list:inline">, {formatAudience(track.audience)}</span>}
              {place && (!known || (!countrySure && !gap)) && <span className="@min-[640px]/list:hidden">, {place}{countrySure ? '' : <b className="font-semibold text-warn">?</b>}</span>}
            </span>
          </button>
          {gap && why}
          {meta}
        </div>
        <div className="hidden min-w-0 text-[14.5px] text-ink-2 @min-[640px]/list:block">
          {place && home ? (
            <button type="button" onClick={open} title={countrySure ? `Ver ${place}` : `${place}: ningún catálogo lo confirma`} className="block max-w-full truncate hover:text-ink">{place}{countrySure ? '' : <b className="font-semibold text-warn">?</b>}</button>
          ) : <span className="text-ink-3">Sin origen</span>}
        </div>
        <span className="num hidden text-right text-[14.5px] text-ink-2 @min-[640px]/list:block" title={yearTitle}>{year || '–'}</span>
        <span className="num hidden text-right text-[14.5px] text-ink-3 @min-[640px]/list:block" title={views}>
          {track.views !== undefined ? formatViews(track.views) : formatDuration(track.durationSec)}
        </span>
        <div className="relative flex h-9 items-center justify-end">
          {/* En reposo, el año; al pasar por encima, qué hacer con la canción. */}
          <span className={cx('num absolute right-1.5 flex items-center gap-2 text-[14.5px] text-ink-3 transition-opacity group-focus-within:opacity-0 group-hover:opacity-0 pointer-coarse:hidden @min-[640px]/list:[&>b]:hidden', menuOpen && 'opacity-0')} title={yearTitle}>
            {favorite && <span role="img" aria-label="Favorita"><HeartIcon track={track} favorite size={14} /></span>}
            <b className="font-normal">{year}</b>
          </span>
          <span className={cx('flex transition-opacity', menuOpen ? 'opacity-100' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100')}>
            <HeartButton track={track} favorite={favorite} size={17} />
            <IconButton ref={moreRef} size="md" label="Más opciones" onClick={() => setMenuOpen((o) => !o)}>
              <Ellipsis size={18} />
            </IconButton>
          </span>
          <Menu anchor={moreRef.current} open={menuOpen} onClose={() => setMenuOpen(false)} items={menuOpen ? items() : []} />
        </div>
      </div>
      {trust && details && <div className="pl-[78px]"><Evidence track={track} trust={trust} /></div>}
    </div>
  );
});

export function TrackList({
  tracks,
  label,
  menuExtra,
  meta,
  className,
  asked,
}: {
  tracks: Track[];
  /** Nombre de la cola cuando se reproduce desde esta lista. */
  label: string;
  menuExtra?: (track: Track, index: number) => MenuItem[];
  meta?: (track: Track, index: number) => ReactNode;
  className?: string;
  /** Si la lista responde a una búsqueda: qué se pidió, para decir qué está comprobado y qué no. */
  asked?: Asked;
}) {
  const current = usePlayer((s) => s.queue[s.index]?.id);
  const phase = usePlayer(phaseOf);
  useSettings((s) => s.continueWithRadio);
  const radio = radioFollows();
  const next = usePlayer((s) => {
    const after = upNext(s, radio);
    return after.why === 'repeat-one' ? undefined : after.track?.id;
  });
  const favorites = useLibrary((s) => s.favorites);
  const cache = useLibrary((s) => s.artistCountry);
  const favIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const trusts = useMemo(() => (asked ? tracks.map((t) => trackTrust(t, asked)) : null), [tracks, asked]);
  const region = regionById(asked?.strictRegion);
  const groups = useMemo(() => byTrust(tracks, asked, trusts), [tracks, asked, trusts]);
  const order = useMemo(() => groups.flatMap((g) => g.items.map((i) => tracks[i])), [groups, tracks]);
  const onPlay = useCallback((track: Track) => usePlayer.getState().playTrack(track, order, label), [order, label]);

  // Las claves siguen a la canción: al llegar más, las que ya estaban no vuelven a salir del cajón.
  const seen = new Map<string, number>();
  const keyOf = (id: string) => {
    const times = seen.get(id) ?? 0;
    seen.set(id, times + 1);
    return times ? `${id}-${times}` : id;
  };
  let row = 0;

  return (
    <div role="table" aria-label={label} className={cx('@container/list flex flex-col', className)}>
      {groups.map((group) => {
        // Con las dos clases a la vista, también se nombra la comprobada.
        const title = group.title || (groups.length > 1 ? 'Comprobadas' : '');
        return (
          <Fragment key={group.title}>
            {title && (
              <div role="row" className={cx('divider mt-6 mb-1.5 first:mt-0', group.doubt && 'divider-doubt')}>
                <h3>{title}</h3>
                {group.gap && <span className="min-w-0 truncate pb-1 text-[13.5px] text-ink-3">{group.gap}</span>}
              </div>
            )}
            {group.items.map((i) => {
              const track = tracks[i];
              const active = current === track.id;
              return (
                <TrackRow
                  key={keyOf(track.id)}
                  track={track}
                  index={i}
                  position={row++}
                  active={active}
                  playing={active && phase === 'playing'}
                  waiting={active && (phase === 'finding' || phase === 'loading')}
                  next={next === track.id}
                  favorite={favIds.has(track.id)}
                  country={countryOfTrack(track, cache)}
                  countrySure={!track.countryUnchecked && !countryByAi(track) && Boolean(track.countryCode || cache[artistKey(track.artist)])}
                  region={region}
                  known={Boolean(region || asked?.strictCountries?.length === 1)}
                  trust={trusts?.[i]}
                  gap={group.gap ? '' : trusts?.[i].gap}
                  onPlay={onPlay}
                  menuExtra={menuExtra}
                  meta={meta?.(track, i)}
                />
              );
            })}
          </Fragment>
        );
      })}
    </div>
  );
}
