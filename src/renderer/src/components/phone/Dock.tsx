import { Moon, Search, Shuffle } from 'lucide-react';
import { cx } from '@/lib/cx';
import { pauseHere, useKeepListening, useSilencedNotice } from '@/lib/keepListening';
import { openSearch } from '@/lib/openSearch';
import { splitTitle } from '@/lib/title';
import { useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { PlayButton, usePhase } from '../PlayerBar';
import { FilterButton } from '../Search';
import { Artwork, IconButton, SleevePrint } from '../ui';

function Playing() {
  const current = usePlayer((s) => s.queue[s.index])!;
  const phase = usePhase();
  const position = usePlayer((s) => s.state.position);
  const duration = usePlayer((s) => s.state.duration);
  const outside = useKeepListening();
  useSilencedNotice(outside);
  const waiting = phase === 'finding' || phase === 'loading';
  const pct = duration > 0 && !waiting ? Math.min(100, (position / duration) * 100) : 0;
  return (
    <div className="phone-pill mini-controls !pl-2">
      <button type="button" aria-label={`Abrir reproductor, ${current.title} de ${current.artist}`} onClick={() => useUi.getState().setPanel('now')} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 text-left">
        <span data-flight="bar" className="size-11 shrink-0 overflow-hidden rounded-full"><Artwork src={current.thumbnail} videoId={current.videoId} className="size-full object-cover" fallback={<SleevePrint name={current.artist} id={current.id} />} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] leading-tight font-semibold">{splitTitle(current.title)[0]}</span>
          <span className="block truncate text-[13.5px] text-ink-2">{current.artist}</span>
        </span>
      </button>
      {outside && (
        <a href={outside.url()} target="_blank" rel="noopener noreferrer" aria-label="Seguir con la pantalla apagada, en YouTube Music"
          className="grid shrink-0 place-items-center rounded-full text-ink-2"
          onClick={(e) => { e.currentTarget.href = outside.url(); pauseHere(); }}><Moon size={19} aria-hidden /></a>
      )}
      <PlayButton size="md" />
      <IconButton label="Buscar" onClick={() => openSearch()}><Search size={20} /></IconButton>
      <span aria-hidden className={cx('pill-progress', waiting && 'loading-line')}><i style={{ width: `${pct}%` }} /></span>
    </div>
  );
}

/** La única barra: con silencio busca; con música, es el reproductor. */
export function PhoneDock() {
  const playing = usePlayer((s) => Boolean(s.queue[s.index]));
  const busy = useExplore((s) => s.status === 'running');
  return (
    <div className="phone-dock">
      {playing ? <Playing /> : (
        <div className="phone-pill" role="group" aria-label="Buscar música">
          <button type="button" className="flex min-h-12 min-w-0 flex-1 items-center gap-3 pl-3 text-left text-[16px] text-ink-2" onClick={() => openSearch()}><Search size={19} aria-hidden className="shrink-0" /><span className="truncate">Sonido, país o época</span></button>
          <IconButton label="Al azar" disabled={busy} onClick={() => void useExplore.getState().surprise()}><Shuffle size={19} /></IconButton>
          <FilterButton hero={false} text="" />
        </div>
      )}
    </div>
  );
}
