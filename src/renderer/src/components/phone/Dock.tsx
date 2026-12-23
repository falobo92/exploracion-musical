import { Moon, Search, Shuffle } from 'lucide-react';
import { askSurprise } from '@/lib/askFirst';
import { cx } from '@/lib/cx';
import { useKeepListening, useSilencedNotice } from '@/lib/keepListening';
import { openSearch } from '@/lib/openSearch';
import { splitTitle } from '@/lib/title';
import { useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { pocketable, usePocket } from '@/stores/pocket';
import { useUi } from '@/stores/ui';
import { PlayButton, usePhase } from '../PlayerBar';
import { PocketSheet } from './Pocket';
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
        <span data-flight="bar" className="size-11 shrink-0 overflow-hidden rounded-sm"><Artwork src={current.thumbnail} videoId={current.videoId} className="size-full object-cover" fallback={<SleevePrint name={current.artist} id={current.id} />} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body leading-tight font-semibold">{splitTitle(current.title)[0]}</span>
          <span className="block truncate text-note text-ink-2">{current.artist}</span>
        </span>
      </button>
      {pocketable && (
        <button type="button" aria-label="Seguir con la pantalla apagada" aria-haspopup="dialog" className="grid shrink-0 place-items-center rounded-full text-ink-2" onClick={() => usePocket.getState().choose()}><Moon size={19} aria-hidden /></button>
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
          <button type="button" className="flex min-h-12 min-w-0 flex-1 items-center gap-3 pl-3 text-left text-lead text-ink-2" onClick={() => openSearch()}><Search size={19} aria-hidden className="shrink-0" /><span className="truncate">Sonido, país o época</span></button>
          <IconButton label="Al azar" disabled={busy} onClick={() => askSurprise()}><Shuffle size={19} /></IconButton>
        </div>
      )}
      {pocketable && <PocketSheet />}
    </div>
  );
}
