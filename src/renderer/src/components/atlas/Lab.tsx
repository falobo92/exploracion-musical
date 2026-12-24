import type { ReactNode } from 'react';
import { ArrowLeft, Pause, Play, X } from '@/components/icons';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { cx } from '@/lib/cx';
import { nameWidth } from '@/lib/nameWidth';
import { phaseOf } from '@/lib/playback';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { SheetHead, useInSheet } from '../MobileSheet';
import { Artwork, Button, IconButton, SleevePrint, Spinner } from '../ui';
import './lab.css';

/** Cómo empieza un modo: por dónde se vuelve, su nombre y una frase. La misma cabecera que una lista de resultados. */
export function LabHead({ title, lead, big = 'text-page' }: { title: string; lead?: ReactNode; big?: string }) {
  const mobile = useIsMobile();
  const inSheet = useInSheet();
  const inPlace = useUi((s) => Boolean(s.mapCountry || s.mapContinent));
  const close = () => useUi.getState().closeLab();
  if (mobile) {
    const head = (
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 style={nameWidth(title)} className={cx('sheet-name headline text-ink', title.length > 24 && 'sheet-name-long')}>{title}</h1>
          {lead && <p className="mt-1 text-label text-ink-2">{lead}</p>}
        </div>
        <IconButton size="lg" label={inPlace ? 'Volver al lugar' : 'Volver al atlas'} onClick={close}><X size={20} aria-hidden /></IconButton>
      </div>
    );
    return inSheet ? <SheetHead>{head}</SheetHead> : head;
  }
  return (
    <>
      <button type="button" className="mb-3 flex min-h-8 items-center gap-2 text-label text-ink-2 hover:text-ink [@media(max-height:800px)]:mb-1.5" onClick={close}>
        <ArrowLeft size={16} aria-hidden />{inPlace ? 'Volver al lugar' : 'Volver al atlas'}
      </button>
      <h1 style={nameWidth(title)} className={cx('headline text-ink', big)}>{title}</h1>
      {lead && <p className="mt-3 max-w-[46ch] text-body text-ink-2">{lead}</p>}
    </>
  );
}

export function LabTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mt-9 mb-2 flex min-h-9 items-center justify-between gap-3">
      <h2 className="text-lead font-semibold tracking-[-0.02em] text-ink">{children}</h2>
      {aside}
    </div>
  );
}

export type Going = 'playing' | 'loading' | undefined;

/** Qué canción de la cola suena, para marcarla en la lista de un modo. */
export function useTrackGoing(): (id: string | undefined) => Going {
  const current = usePlayer((s) => s.queue[s.index]?.id);
  const phase = usePlayer(phaseOf);
  return (id) => (!id || id !== current ? undefined : phase === 'playing' ? 'playing' : phase === 'finding' || phase === 'loading' ? 'loading' : undefined);
}

export function Mark({ going, on, label, disabled, large, filled = large, onClick }: { /** Lleno aunque sea pequeño: el único mando de la pieza. */ filled?: boolean; going?: Going; on?: boolean; label: string; disabled?: boolean; /** Sobre una pieza grande: un botón lleno, como el del inicio. */ large?: boolean; onClick: () => void }) {
  const size = large ? 20 : 16;
  return (
    <button type="button" className="play-mark" data-size={large ? 'lg' : undefined} data-filled={filled || undefined} data-on={on || undefined} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {going === 'loading' ? <Spinner size={size} /> : going === 'playing' ? <Pause size={size} aria-hidden className="fill-current" /> : <Play size={size} aria-hidden className="translate-x-px fill-current" />}
    </button>
  );
}

/** Una fila: lo que se mira, su detalle y, al final, con qué se escucha. */
export function LabRow({ art, name, detail, aside, open, onOpen, openLabel, children, ...rest }: {
  art?: ReactNode;
  name: ReactNode;
  detail?: ReactNode;
  aside?: ReactNode;
  open?: boolean;
  onOpen?: () => void;
  openLabel?: string;
  children?: ReactNode;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}) {
  const body = (
    <>
      {art}
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-ink">{name}</span>
        {detail && <span className="block text-label text-ink-2">{detail}</span>}
      </span>
      {aside && <span className="num shrink-0 text-label text-ink-3">{aside}</span>}
    </>
  );
  return (
    <li className="showcase-row" data-open={open || undefined} {...rest}>
      {onOpen ? <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-3.5 text-left" title={openLabel} aria-pressed={open} onClick={onOpen}>{body}</button>
        : <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3.5">{body}</div>}
      {children}
    </li>
  );
}

export function RowArt({ src, videoId, name, round, logo }: { src?: string; videoId?: string; name: string; round?: boolean; /** El logotipo de una emisora no se recorta. */ logo?: boolean }) {
  return (
    <span className={cx('size-[52px] shrink-0 overflow-hidden bg-sunken', round ? 'rounded-full' : 'rounded-sm')}>
      <Artwork src={src} videoId={videoId} className={cx('size-full', logo ? 'object-contain' : 'object-cover')} fallback={<SleevePrint name={name} />} />
    </span>
  );
}

/** Mientras llega: la forma de lo que viene, no un vacío. */
export function LabWait({ rows = 4, label }: { rows?: number; label: string }) {
  return (
    <div role="status" className="mt-4 flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="lab-ghost flex items-center gap-3.5" style={{ opacity: 1 - i * 0.18 }}>
          <span className="size-[52px] rounded-sm bg-sunken" />
          <span className="flex-1"><span className="block h-3.5 rounded-sm bg-sunken" style={{ width: `${62 - i * 7}%` }} /><span className="mt-2.5 block h-3 w-1/4 rounded-sm bg-sunken" /></span>
        </div>
      ))}
    </div>
  );
}

/** Algo no salió: qué pasó y qué se puede hacer. */
export function LabNote({ children, action, onAction, alert }: { children: ReactNode; action?: string; onAction?: () => void; alert?: boolean }) {
  return (
    <div role={alert ? 'alert' : 'status'} className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-body text-ink-2">
      <span className="min-w-0 flex-1">{children}</span>
      {action && <Button size="sm" onClick={onAction}>{action}</Button>}
    </div>
  );
}
