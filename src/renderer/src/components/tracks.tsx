import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Copy,
  Earth,
  ExternalLink,
  Heart,
  ListEnd,
  ListStart,
  Ellipsis,
  Play,
  Radio,
  Search,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import type { Track } from '@shared/types';
import { formatDuration } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { cx } from '@/lib/cx';
import { trackUrl } from '@/lib/export';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { Cover, Equalizer, IconButton, Menu, type MenuItem } from './ui';

const ORIGIN_LABEL: Record<NonNullable<Track['origin']>, string> = {
  'ytm-search': 'YouTube Music',
  'ytm-playlist': 'Lista de la comunidad',
  'ytm-radio': 'Radio',
  'ytm-library': 'Tu biblioteca',
  musicbrainz: 'Atlas de artistas',
  spotify: 'Spotify',
  ai: 'IA local',
  manual: 'Manual',
};

export function trackMenuItems(track: Track, extra: MenuItem[] = []): MenuItem[] {
  const player = usePlayer.getState();
  const ui = useUi.getState();
  const library = useLibrary.getState();
  const yt = useAccounts.getState().accounts.youtube;
  const fav = library.isFavorite(track.id);
  const country = countryOfTrack(track, library.artistCountry);
  return [
    { label: 'Reproducir ahora', icon: <Play size={15} />, onSelect: () => player.playTrack(track) },
    { label: 'Reproducir a continuación', icon: <ListStart size={15} />, onSelect: () => player.enqueue([track], 'next') },
    { label: 'Añadir a la cola', icon: <ListEnd size={15} />, onSelect: () => player.enqueue([track], 'end'), hint: 'Q' },
    { label: 'Radio a partir de esta', icon: <Radio size={15} />, onSelect: () => void player.startRadio(track), disabled: !isDesktop, hint: 'R' },
    {
      label: fav ? 'Quitar de favoritas' : 'Guardar en favoritas',
      icon: <Heart size={15} className={fav ? 'fill-ember text-ember' : ''} />,
      onSelect: () => {
        const added = useLibrary.getState().toggleFavorite(track);
        ui.toast(added ? 'Guardada en favoritas' : 'Quitada de favoritas', 'success');
      },
      divider: true,
    },
    {
      label: 'Me gusta en YouTube Music',
      icon: <ThumbsUp size={15} />,
      disabled: !isDesktop || !yt.connected || !track.videoId,
      onSelect: () =>
        void bridge.ytm
          .rate(track.videoId!, 'like')
          .then(() => ui.toast('Marcada como «Me gusta» en tu YouTube Music', 'success'))
          .catch((e) => ui.toast(errorMessage(e), 'error')),
    },
    {
      label: `Más de ${track.artist.split(',')[0]}`,
      icon: <Search size={15} />,
      onSelect: () => {
        ui.setView('explore');
        void useExplore.getState().run({ prompt: track.artist.split(',')[0], continent: '', countryCode: '', scene: '', style: '', decade: '', mood: '', engine: 'youtube' });
      },
    },
    {
      label: country ? `Ver ${countryByCode(country)?.name ?? country} en el mapa` : 'País desconocido',
      icon: <Earth size={15} />,
      disabled: !country,
      onSelect: () => {
        ui.setMapCountry(country!);
        ui.setView('map');
      },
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

export function CountryTag({ code, compact }: { code?: string; compact?: boolean }) {
  const country = countryByCode(code);
  if (!country) return <span className="text-fog">—</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" title={country.name}>
      <span className="text-[15px] leading-none">{country.flag}</span>
      {!compact && <span className="truncate">{country.name}</span>}
    </span>
  );
}

interface RowProps {
  track: Track;
  index: number;
  active: boolean;
  playing: boolean;
  favorite: boolean;
  country?: string;
  focused: boolean;
  onPlay: (track: Track) => void;
  menuExtra?: (track: Track, index: number) => MenuItem[];
  meta?: ReactNode;
}

const TrackRow = memo(function TrackRow({ track, index, active, playing, favorite, country, focused, onPlay, menuExtra, meta }: RowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const resolvable = Boolean(track.videoId) || isDesktop;

  return (
    <div
      role="row"
      tabIndex={0}
      data-track-id={track.id}
      onDoubleClick={() => onPlay(track)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onPlay(track);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      onMouseEnter={() => country && useUi.getState().setFocusTrack(track.id)}
      className={cx(
        'row-visibility group relative grid items-center gap-3 rounded-xl px-2 py-1.5 outline-none transition-colors',
        'grid-cols-[28px_44px_minmax(0,1fr)_auto] md:grid-cols-[32px_44px_minmax(0,1.6fr)_minmax(0,0.9fr)_52px_auto] 2xl:grid-cols-[32px_44px_minmax(0,1.5fr)_minmax(0,0.8fr)_minmax(0,1.1fr)_52px_auto]',
        active ? 'bg-sonar/[0.07]' : 'hover:bg-reef/70 focus-visible:bg-reef/70',
        focused && !active && 'bg-reef/50',
      )}
    >
      {active && <span className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-sonar shadow-[0_0_10px_rgb(13_223_242/0.9)]" />}
      <button
        type="button"
        onClick={() => onPlay(track)}
        disabled={!resolvable}
        aria-label={`Reproducir ${track.title}`}
        className="grid h-8 place-items-center font-mono text-[11.5px] text-fog"
      >
        <span className={cx(active ? 'hidden' : 'group-hover:hidden')}>{String(index + 1).padStart(2, '0')}</span>
        {active ? (
          playing ? (
            <Equalizer />
          ) : (
            <Play size={15} className="fill-sonar text-sonar" />
          )
        ) : (
          <Play size={15} className="hidden fill-foam text-foam group-hover:block" />
        )}
      </button>
      <Cover src={track.thumbnail} alt={`${track.artist} ${track.title}`} size={44} />
      <div className="min-w-0">
        <div className={cx('truncate text-[13.5px] font-medium', active ? 'text-sonar' : 'text-foam')}>{track.title}</div>
        <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-mist">
          {track.kind === 'video' && <span className="shrink-0 rounded border border-kelp px-1 font-mono text-[9.5px] uppercase tracking-wider text-fog">vídeo</span>}
          <span className="truncate">{track.artist}</span>
          <span className="shrink-0 md:hidden">
            <CountryTag code={country} compact />
          </span>
        </div>
      </div>
      <div className="hidden min-w-0 text-[12.5px] text-mist md:block">
        <CountryTag code={country} />
        {track.style && <div className="truncate font-mono text-[10.5px] uppercase tracking-wider text-fog">{track.style}</div>}
      </div>
      <div className="hidden min-w-0 text-[12px] leading-snug text-fog 2xl:block">
        {meta ?? (
          <>
            <div className="line-clamp-2">{track.note ?? (track.album ? `${track.album}${track.year ? ` · ${track.year}` : ''}` : '')}</div>
            {track.origin && <div className="mt-0.5 font-mono text-[10px] uppercase tracking-wider text-fog/70">{ORIGIN_LABEL[track.origin]}</div>}
          </>
        )}
      </div>
      <div className="hidden text-right font-mono text-[11.5px] text-fog md:block">{formatDuration(track.durationSec)}</div>
      <div className="flex items-center">
        <IconButton
          size="sm"
          label={favorite ? 'Quitar de favoritas' : 'Guardar en favoritas'}
          onClick={() => useLibrary.getState().toggleFavorite(track)}
          className={cx(!favorite && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:hidden')}
        >
          <Heart size={15} className={favorite ? 'fill-ember text-ember' : ''} />
        </IconButton>
        <IconButton ref={moreRef} size="sm" label="Más opciones" onClick={() => setMenuOpen((o) => !o)} active={menuOpen}>
          <Ellipsis size={16} />
        </IconButton>
        <Menu anchor={moreRef.current} open={menuOpen} onClose={() => setMenuOpen(false)} items={menuOpen ? trackMenuItems(track, menuExtra?.(track, index)) : []} />
      </div>
    </div>
  );
});

export function TrackList({
  tracks,
  label,
  menuExtra,
  meta,
  className,
}: {
  tracks: Track[];
  /** Nombre de la cola cuando se reproduce desde esta lista. */
  label: string;
  menuExtra?: (track: Track, index: number) => MenuItem[];
  meta?: (track: Track, index: number) => ReactNode;
  className?: string;
}) {
  const current = usePlayer((s) => s.queue[s.index]?.id);
  const status = usePlayer((s) => s.state.status);
  const favorites = useLibrary((s) => s.favorites);
  const cache = useLibrary((s) => s.artistCountry);
  const focusTrackId = useUi((s) => s.focusTrackId);
  const favIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const onPlay = useCallback((track: Track) => usePlayer.getState().playTrack(track, tracks, label), [tracks, label]);

  return (
    <div role="table" className={cx('flex flex-col', className)}>
      {tracks.map((track, i) => (
        <TrackRow
          key={`${track.id}-${i}`}
          track={track}
          index={i}
          active={current === track.id}
          playing={current === track.id && (status === 'playing' || status === 'buffering')}
          favorite={favIds.has(track.id)}
          country={countryOfTrack(track, cache)}
          focused={focusTrackId === track.id}
          onPlay={onPlay}
          menuExtra={menuExtra}
          meta={meta?.(track, i)}
        />
      ))}
    </div>
  );
}
