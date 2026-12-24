import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ComponentPropsWithRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from '@/components/icons';
import { normalize } from '@shared/text';
import type { Wanted } from '@shared/previews';
import { coverPx, coverSources, isMissingFrame, needsDiscArt, type CoverSize } from '@/lib/cover';
import { discArt } from '@/lib/discArt';
import { cx } from '@/lib/cx';
import { flagOf } from '@/lib/placeFacts';
import { nameWidth } from '@/lib/nameWidth';
import { PHONE_QUERY, useMediaQuery } from '@/hooks/useMediaQuery';
import { useUi } from '@/stores/ui';

/* ─────────────── Botones ─────────────── */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  ghost: 'btn-ghost',
  danger: 'btn-danger',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
}

export function Button({ variant = 'secondary', size = 'md', icon, className, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'btn inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium',
        size === 'sm' && 'h-8 px-3 text-note max-md:h-10',
        size === 'md' && 'h-9 px-4 text-label max-md:h-11',
        size === 'lg' && 'h-11 px-5 text-body max-[361px]:px-2',
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

interface IconButtonProps extends ComponentPropsWithRef<'button'> {
  label: string;
  active?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function IconButton({ label, active, size = 'md', className, children, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      title={label}
      aria-label={rest['aria-label'] ?? label}
      aria-pressed={active}
      className={cx(
        'btn btn-icon inline-grid shrink-0 place-items-center rounded-full',
        // Los chicos se ven de 28/32 px, pero responden en 36 px, y en 44 en el teléfono (pseudo-elemento).
        size === 'xs' && "relative size-7 after:absolute after:-inset-1 max-md:after:-inset-2 after:content-['']",
        size === 'sm' && "relative size-8 after:absolute after:-inset-0.5 max-md:after:-inset-1.5 after:content-['']",
        size === 'md' && 'size-9 max-md:size-11',
        size === 'lg' && 'size-11',
        active ? 'btn-active' : 'btn-ghost',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative h-6 w-10 shrink-0 rounded-full border transition-colors before:absolute before:-inset-2',
        checked ? 'border-ink bg-ink' : 'border-ink-3 bg-sunken',
      )}
    >
      <span
        className={cx(
          'absolute top-1/2 size-4 -translate-y-1/2 rounded-full shadow transition-all duration-200',
          checked ? 'left-[19px] bg-surface' : 'left-[3px] bg-ink-2',
        )}
      />
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-grid h-5 min-w-5 place-items-center rounded border border-line-2 bg-surface px-1 text-micro text-ink-2">{children}</kbd>;
}

/* ─────────────── Indicadores ─────────────── */

export function Spinner({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx('inline-block shrink-0 animate-spin rounded-full border-[1.5px] border-current/25 border-t-current', className)}
      style={{ width: size, height: size }}
    />
  );
}

/* ─────────────── Imágenes ─────────────── */

/** La bandera entera, con su proporción: recortada a una caja fija perdía las esquinas. */
export function Flag({ code, height = 14, className }: { code?: string; height?: number; className?: string }) {
  const src = code ? flagOf(code) : undefined;
  return src ? <img src={src} alt="" height={height} style={{ height }} draggable={false} className={cx('flag', className)} /> : null;
}

type ArtworkProps = {
  src?: string;
  videoId?: string;
  className?: string;
  fallback?: ReactNode;
  size?: CoverSize;
  /** Solo donde se mira una canción en grande: permite buscar la carátula de su disco. */
  song?: Wanted;
};

export function Artwork(props: ArtworkProps) {
  // Al cambiar de canción se vuelve a probar su portada original.
  return <ArtworkImage key={JSON.stringify([props.src, props.videoId, props.size, props.song?.artist, props.song?.title])} {...props} />;
}

function ArtworkImage({ src, videoId, className, fallback, size = 'row', song }: ArtworkProps) {
  const large = size === 'card' || size === 'full';
  const density = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
  // En grande se empieza por la de las filas, que suele estar ya en el caché.
  const sources = coverSources(src, videoId, coverPx(large ? 'row' : size, density));
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState<string>();
  const [sharp, setSharp] = useState<string>();
  const url = sharp ?? sources[index];
  const upgrade = useEffectEvent(async (alive: () => boolean) => {
    const px = coverPx(size, density);
    const art = song && needsDiscArt(src) ? await discArt(song) : null;
    for (const next of [...(art ? coverSources(art, undefined, px) : []), ...coverSources(src, videoId, px)]) {
      // Ya es la que se ve: lo que sigue en la lista sería peor.
      if (!alive() || next === shown) return;
      const image = new Image();
      image.referrerPolicy = 'no-referrer';
      image.decoding = 'async';
      image.src = next;
      try {
        await image.decode();
      } catch {
        continue;
      }
      if (isMissingFrame(next, image.naturalWidth, image.naturalHeight)) continue;
      if (alive()) setSharp(next);
      return;
    }
  });
  // Espera a que cargue la pequeña: así la grande tampoco se pide fuera de la vista.
  const ready = large && shown !== undefined;
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void upgrade(() => alive);
    return () => {
      alive = false;
    };
  }, [ready]);
  if (!url) return fallback ?? null;
  return (
    // La llave no cambia al afinar: el navegador mantiene la anterior hasta tener la nueva.
    <img key={index} src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} className={className}
      onLoad={(e) => {
        if (sharp) return;
        if (isMissingFrame(url, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)) setIndex(index + 1);
        else setShown(url);
      }}
      onError={() => (sharp ? setSharp(undefined) : setIndex(index + 1))} />
  );
}

const PRINTS = [
  ['#15334c', '#64e2cb'], ['#591e33', '#ffa255'], ['#33224c', '#d5afff'],
  ['#173e36', '#e6e064'], ['#26345c', '#ff8473'], ['#4a273a', '#ff9fbe'],
];

/** Funda local cuando el servicio no proporciona una imagen o no hay conexión. */
export function SleevePrint({ name, id }: { name: string; id?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase();
  const seed = [...(id || name)].reduce((total, c) => (total * 31 + c.charCodeAt(0)) >>> 0, 0);
  const [ink, accent] = PRINTS[seed % PRINTS.length];
  return (
    <svg viewBox="0 0 80 80" className="size-full" aria-hidden>
      <rect width="80" height="80" fill={ink} />
      <g fill="none" stroke={accent} transform={`translate(${50 + seed % 29} ${47 + seed % 23})`}>
        {[10, 16, 22, 28, 34, 40, 46].map((r) => <circle key={r} r={r} strokeWidth={r === 28 ? 4 : 1.5} />)}
        <circle r="5" fill={accent} />
      </g>
      <text x="8" y="24" fill="#fffbef" stroke={ink} strokeWidth="3" paintOrder="stroke" fontSize="21" fontWeight="650">{initials}</text>
    </svg>
  );
}

export function Cover({ src, videoId, alt, size = 40, className, rounded = 'rounded-md' }: { src?: string; videoId?: string; alt: string; size?: number; className?: string; rounded?: string }) {
  return (
    <div className={cx('relative shrink-0 overflow-hidden bg-sunken', rounded, className)} style={{ width: size, height: size }}>
      <Artwork src={src} videoId={videoId} className="size-full object-cover"
        size={size <= 44 ? 'pin' : size <= 96 ? 'row' : size <= 260 ? 'card' : 'full'}
        fallback={<SleevePrint name={alt} id={videoId} />} />
    </div>
  );
}

/* ─────────────── Estados vacíos y títulos ─────────────── */

export function EmptyState({ title, children, action, art, className, as: Heading = 'h3' }: { title: string; children?: ReactNode; action?: ReactNode; art?: ReactNode; className?: string; as?: 'h2' | 'h3' }) {
  return (
    <div className={cx('empty-state group flex flex-col items-start gap-2 py-10', className)}>
      {art && <div className="mb-5">{art}</div>}
      <Heading className="headline text-[clamp(29px,3vw,38px)] text-ink">{title}</Heading>
      {children && <div className="max-w-md text-body leading-relaxed text-ink-2">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function PageTitle({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pb-6">
      <div className="min-w-0">
        <h1 style={typeof title === 'string' ? nameWidth(title) : undefined} className="headline text-page text-ink">{title}</h1>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

/* ─────────────── Capas flotantes ─────────────── */

/** Registra una capa abierta para ocultar el vídeo nativo mientras exista. */
export function useOverlay(open: boolean) {
  useEffect(() => {
    if (!open) return;
    useUi.getState().pushOverlay();
    return () => useUi.getState().popOverlay();
  }, [open]);
}

interface FloatingProps {
  focusInside?: boolean;
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: 'start' | 'end';
  width?: number;
  className?: string;
  /** En el teléfono, una hoja que sube desde abajo, al alcance del pulgar, en vez de un globo junto al botón. */
  sheet?: boolean;
}

/** Lo que ocupa la muesca o la barra de inicio del teléfono, en píxeles. */
const safeInset = (side: 'top' | 'bottom' | 'left' | 'right') => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--safe-${side}`)) || 0;

/** Los paneles abiertos, del primero al último: un selector dentro de otro panel no lo cierra. */
const layers: HTMLElement[] = [];

/** Panel anclado a un elemento, en un portal, que se cierra con clic fuera o Escape. */
export function Floating({ focusInside = false, anchor, open, onClose, children, align = 'start', width, className, sheet = false }: FloatingProps) {
  const mobile = useMediaQuery(PHONE_QUERY);
  const risen = sheet && mobile;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number; up: boolean } | null>(null);
  useOverlay(open);

  useLayoutEffect(() => {
    if (!open || !anchor || risen) return;
    const viewport = window.visualViewport;
    const place = () => {
      const mobile = window.matchMedia(PHONE_QUERY).matches;
      const offset = mobile ? viewport?.offsetTop ?? 0 : 0;
      const topEdge = offset + Math.max(8, safeInset('top'));
      const bottomEdge = offset + (mobile && viewport ? viewport.height : window.innerHeight) - Math.max(8, safeInset('bottom'));
      // En el teléfono los filtros necesitan toda la altura, incluso si el buscador está en el centro.
      if (focusInside && mobile) {
        const left = Math.max(8, (window.innerWidth - (width ?? 416)) / 2);
        setPos({ top: bottomEdge, left, maxHeight: Math.max(0, bottomEdge - topEdge), up: true });
        return;
      }
      const r = anchor.getBoundingClientRect();
      const w = width ?? ref.current?.offsetWidth ?? 220;
      const h = ref.current?.offsetHeight ?? 260;
      const below = bottomEdge - r.bottom - 6;
      const above = r.top - topEdge - 6;
      const up = below < Math.min(h, 320) && above > below;
      let left = align === 'end' ? r.right - w : r.left;
      left = Math.max(8 + safeInset('left'), Math.min(left, window.innerWidth - w - 8 - safeInset('right')));
      setPos({ top: up ? r.top - 6 : r.bottom + 6, left, maxHeight: Math.max(160, up ? above : below), up });
    };
    place();
    window.addEventListener('resize', place);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    const scroller = anchor.closest('[data-scroll]');
    scroller?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('resize', place);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
      scroller?.removeEventListener('scroll', place);
    };
  }, [open, anchor, align, width, focusInside, risen]);

  // Cambiar una opción no debe reordenar la pila de paneles ni robar el foco.
  const closeLayer = useEffectEvent(onClose);
  useEffect(() => {
    const self = ref.current;
    if (!open || !self) return;
    layers.push(self);
    if (focusInside) self.querySelector<HTMLElement>('button[aria-pressed="true"]')?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      // La hoja la cierra su velo, al soltar: cerrarla al apoyar el dedo dejaría caer el toque en lo de detrás.
      if (risen) return;
      if (self.contains(t) || anchor?.contains(t)) return;
      if (layers.slice(layers.indexOf(self) + 1).some((above) => above.contains(t))) return;
      closeLayer();
    };
    const onKey = (e: KeyboardEvent) => {
      if (layers.at(-1) !== self) return;
      if (focusInside && e.key === 'Tab') {
        const options = self.querySelectorAll<HTMLElement>('button:enabled:not([tabindex="-1"]), input:enabled, [href]');
        const first = options[0], last = options[options.length - 1];
        if (document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        closeLayer();
        anchor?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      layers.splice(layers.indexOf(self), 1);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchor, focusInside, risen]);

  if (!open) return null;
  const name = anchor?.getAttribute('aria-label') || anchor?.getAttribute('title') || 'Opciones';
  if (risen) return createPortal(
    <div className="modal-layer fixed inset-0 z-50 flex animate-fade items-end justify-center bg-black/45" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal aria-label={name} className={cx('float-sheet animate-rise', className)}>{children}</div>
    </div>,
    document.body,
  );
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={name}
      className={cx('fixed z-50 animate-fade overflow-auto rounded-xl border border-line-2 bg-surface p-1 shadow-card', className)}
      style={{
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        width, maxWidth: 'calc(100vw - 16px)',
        maxHeight: pos?.maxHeight,
        transform: pos?.up ? 'translateY(-100%)' : undefined,
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

export interface MenuItem {
  label: string;
  /** Una línea de explicación bajo el nombre. */
  detail?: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  hint?: ReactNode;
  danger?: boolean;
  divider?: boolean;
  /** Rótulo del grupo que empieza aquí. */
  heading?: string;
  /** En un grupo del que se elige uno: si es el elegido. */
  checked?: boolean;
}

/** Menú contextual (botón «más» o clic derecho). */
export function Menu({ anchor, open, onClose, items, align = 'end', width = 240 }: { width?: number; anchor: HTMLElement | null; open: boolean; onClose: () => void; items: MenuItem[]; align?: 'start' | 'end' }) {
  const list = useRef<HTMLUListElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const enabled = () => [...(list.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
  // Al abrir, el foco entra en el menú (teclado y lectores de pantalla).
  useEffect(() => {
    if (!open) return;
    previous.current = document.activeElement as HTMLElement | null;
    enabled()[0]?.focus({ preventScroll: true });
  }, [open]);
  const restore = () => (anchor?.matches('button, a, [tabindex]') ? anchor : previous.current)?.focus({ preventScroll: true });
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      restore();
      onClose();
      return;
    }
    const all = enabled();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? -1 : null;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    all.at(next % all.length)?.focus({ preventScroll: true });
  };
  return (
    <Floating sheet anchor={anchor} open={open} onClose={onClose} align={align} width={width}>
      <ul ref={list} role="menu" onKeyDown={onKey} className="flex flex-col">
        {items.map((item, i) => (
          <li key={`${item.label}-${i}`} role="none">
            {item.divider && <div className="mx-2 my-1 h-px bg-line" />}
            {item.heading && <div className="px-2.5 pt-1.5 pb-1 text-note text-ink-3">{item.heading}</div>}
            <button
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              disabled={item.disabled}
              onClick={() => {
                // Antes de actuar: si la opción abre un diálogo, al cerrarlo el foco vuelve aquí.
                restore();
                onClose();
                item.onSelect();
              }}
              className={cx(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-label transition-colors disabled:opacity-35',
                item.danger ? 'text-danger hover:bg-danger/5' : 'text-ink hover:bg-sunken',
              )}
            >
              <span className="grid w-4 place-items-center text-ink-3">{item.icon}</span>
              {item.detail
                ? <span className="min-w-0 flex-1"><span className="block font-medium">{item.label}</span><span className="block text-note text-ink-2">{item.detail}</span></span>
                : <span className="flex-1 truncate">{item.label}</span>}
              {item.hint && <span className="text-micro text-ink-3">{item.hint}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Floating>
  );
}

/* ─────────────── Selector con búsqueda ─────────────── */

export interface ComboOption {
  value: string;
  label: string;
  hint?: string;
  prefix?: ReactNode;
  group?: string;
}

export function Combobox({
  value,
  options,
  onChange,
  placeholder,
  label = placeholder,
  icon,
  emptyLabel = 'Cualquiera',
  searchPlaceholder = 'Buscar…',
  className,
  width = 280,
  searchable = true,
  active,
  inline,
  display,
}: {
  value: string;
  options: ComboOption[];
  onChange: (value: string) => void;
  placeholder: string;
  label?: string;
  icon?: ReactNode;
  emptyLabel?: string | null;
  searchPlaceholder?: string;
  className?: string;
  width?: number;
  searchable?: boolean;
  /** Si se indica, controla cuándo el filtro se resalta como activo (por defecto, cuando `value` no está vacío). */
  active?: boolean;
  /** Como palabra subrayada dentro de una frase, en vez de botón. */
  inline?: boolean;
  /** Lo que se lee en el botón, si no es la etiqueta de la opción. */
  display?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const anchor = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const q = normalize(query);
    const list = q ? options.filter((o) => normalize(`${o.label} ${o.hint ?? ''} ${o.value}`).includes(q)) : options;
    return emptyLabel && !q ? [{ value: '', label: emptyLabel } as ComboOption, ...list] : list;
  }, [options, query, emptyLabel]);

  const close = () => {
    setOpen(false);
    setQuery('');
  };
  useLayoutEffect(() => {
    if (!open) return;
    if (!searchable) listRef.current?.focus({ preventScroll: true });
    setCursor(Math.max(0, filtered.findIndex((o) => o.value === value)));
  }, [open, searchable, filtered, value]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor, open]);

  const choose = (v: string) => {
    close();
    anchor.current?.focus({ preventScroll: true });
    onChange(v);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      if (filtered.length) setCursor((c) => (c + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (filtered.length) setCursor((c) => c === 0 ? filtered.length - 1 : c - 1);
    } else if (e.key === 'Enter' || (!searchable && e.key === ' ')) {
      e.preventDefault();
      e.stopPropagation();
      const option = filtered[cursor];
      if (option) choose(option.value);
    } else if (e.key === 'Tab') {
      close();
      anchor.current?.focus({ preventScroll: true });
    }
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={selected ? `${label}: ${selected.label}` : placeholder}
        aria-controls={open ? listId : undefined}
        onClick={() => open ? close() : setOpen(true)}
        className={cx(
          inline
            ? cx('relative border-b pb-px transition-colors after:absolute after:-inset-y-1.5 after:inset-x-0 hover:border-ink hover:text-ink', (active ?? Boolean(value)) ? 'border-ink font-semibold text-ink' : 'border-line-2 text-ink-2')
            : cx('inline-flex h-9 max-w-[240px] items-center gap-2 rounded-lg border px-3 text-label transition-colors hover:border-ink-3 hover:text-ink', (active ?? Boolean(value)) ? 'border-ink-3 font-medium text-ink' : 'border-line-2 text-ink-2'),
          className,
        )}
      >
        {inline ? display ?? selected?.label ?? placeholder : (
          <>
            {icon ?? selected?.prefix}
            <span className="truncate">{display ?? selected?.label ?? placeholder}</span>
            <ChevronDown size={13} className="shrink-0 opacity-60" />
          </>
        )}
      </button>
      <Floating anchor={anchor.current} open={open} onClose={close} width={width} className="!p-0">
        {searchable && (
          <div className="flex items-center gap-2 border-b border-line px-3">
            <Search size={14} className="text-ink-3" />
            <input
              autoFocus
              role="combobox"
              aria-label={searchPlaceholder}
              aria-controls={listId}
              aria-expanded
              aria-activedescendant={filtered[cursor] ? `${listId}-${cursor}` : undefined}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKey}
              placeholder={searchPlaceholder}
              className="h-10 w-full bg-transparent text-label text-ink outline-none placeholder:text-ink-3"
            />
          </div>
        )}
        <div ref={listRef} id={listId} role="listbox" aria-label={label} aria-activedescendant={!searchable && filtered[cursor] ? `${listId}-${cursor}` : undefined} tabIndex={searchable ? -1 : 0} onKeyDown={searchable ? undefined : onKey} className="max-h-[min(320px,48dvh)] overflow-auto p-1 outline-none">
          {filtered.map((o, i) => {
            const showGroup = o.group && o.group !== filtered[i - 1]?.group;
            return (
              <div key={`${o.value}-${i}`}>
                {showGroup && <div className="kicker px-2.5 pb-1 pt-3">{o.group}</div>}
                <button
                  type="button"
                  role="option"
                  id={`${listId}-${i}`}
                  tabIndex={-1}
                  aria-selected={o.value === value}
                  data-index={i}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => choose(o.value)}
                  className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-label', i === cursor ? 'bg-sunken text-ink' : 'text-ink-2')}
                >
                  {o.prefix && <span className="grid w-5 place-items-center">{o.prefix}</span>}
                  <span className="flex-1 truncate">{o.label}</span>
                  {o.hint && <span className="max-w-[58%] text-right text-note text-ink-3">{o.hint}</span>}
                  {o.value === value && <Check size={14} />}
                </button>
              </div>
            );
          })}
          {!filtered.length && <div className="px-3 py-4 text-center text-note text-ink-3">Sin coincidencias</div>}
        </div>
      </Floating>
    </>
  );
}

/* ─────────────── Diálogo modal ─────────────── */

let openModals = 0;

export function Modal({ open, onClose, title, children, width = 480 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  useOverlay(open);
  const dialog = useRef<HTMLDivElement>(null);
  // Se anota al renderizar: después, el `autoFocus` del contenido ya se habría llevado el foco.
  const previous = useRef<HTMLElement | null>(null);
  if (!open) previous.current = null;
  else if (!previous.current && typeof document !== 'undefined') previous.current = document.activeElement as HTMLElement | null;
  useEffect(() => {
    if (!open) return;
    // El fondo queda inerte mientras haya un modal abierto (teclado y lector de pantalla).
    const root = document.getElementById('root');
    openModals++;
    if (root) root.setAttribute('inert', '');
    const back = previous.current;
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus({ preventScroll: true });
    return () => {
      openModals = Math.max(0, openModals - 1);
      if (openModals === 0 && root) root.removeAttribute('inert');
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
      // El tabulador da la vuelta dentro del diálogo.
      if (e.key === 'Tab' && dialog.current) {
        const all = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]), [href], input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])')]
          .filter((element) => element.getClientRects().length > 0);
        const edge = e.shiftKey ? all[0] : all[all.length - 1];
        const at = document.activeElement;
        if (!all.length || at === edge || at === dialog.current || !dialog.current.contains(at)) {
          e.preventDefault();
          (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div
      className="modal-layer fixed inset-x-0 top-0 z-50 grid h-[var(--app-height,100dvh)] animate-fade place-items-end bg-black/45 sm:inset-0 sm:h-auto sm:place-items-center max-sm:pl-[var(--safe-left,0px)] max-sm:pr-[var(--safe-right,0px)]"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal
        aria-label={title}
        className="outline-none w-full animate-rise overflow-y-auto rounded-t-2xl border border-line bg-surface p-5 shadow-card sm:max-h-[calc(95dvh-var(--safe-top))] sm:rounded-2xl sm:p-7 max-sm:flex max-sm:max-h-[min(95dvh,calc(var(--app-height,100dvh)-var(--safe-top,0px)))] max-sm:min-h-0 max-sm:flex-col max-sm:overflow-hidden max-sm:pt-3 max-sm:pb-[max(16px,var(--safe-bottom,0px))]"
        style={{ maxWidth: width }}
      >
        <div className="mb-4 max-sm:mb-2 max-sm:flex max-sm:shrink-0 max-sm:items-center max-sm:justify-between max-sm:gap-2">
          <h2 className="headline text-heading text-ink">{title}</h2>
          <IconButton label="Cerrar" size="lg" className="sm:hidden" onClick={onClose}><X size={20} /></IconButton>
        </div>
        <div className="max-sm:min-h-0 max-sm:overflow-y-auto max-sm:overscroll-contain max-sm:[&_input]:text-base! max-sm:[&_textarea]:text-base! max-sm:[&_select]:text-base! max-sm:[&_button]:min-h-11">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
