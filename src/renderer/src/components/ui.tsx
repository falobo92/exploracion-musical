import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ComponentPropsWithRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { normalize } from '@shared/text';
import { cx } from '@/lib/cx';
import { useUi } from '@/stores/ui';

/* ─────────────── Botones ─────────────── */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink font-medium hover:bg-accent-strong disabled:opacity-40',
  secondary: 'border border-line-2 bg-surface text-ink hover:border-ink-3 disabled:opacity-40',
  ghost: 'text-ink-2 hover:text-ink hover:bg-sunken disabled:opacity-40',
  danger: 'border border-danger/40 text-danger hover:bg-danger/5 disabled:opacity-40',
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
        'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl transition-colors duration-150',
        size === 'sm' && 'h-8 px-3.5 text-[12.5px]',
        size === 'md' && 'h-9 px-4 text-[13px]',
        size === 'lg' && 'h-11 px-6 text-[14px]',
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
      aria-label={label}
      aria-pressed={active}
      className={cx(
        'inline-grid shrink-0 place-items-center rounded-full transition-colors duration-150 disabled:opacity-30',
        size === 'xs' && 'size-7',
        size === 'sm' && 'size-8',
        size === 'md' && 'size-9',
        size === 'lg' && 'size-11',
        active ? 'bg-accent/10 text-accent' : 'text-ink-2 enabled:hover:bg-sunken enabled:hover:text-ink',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Chip({ children, className, onClick, title }: { children: ReactNode; className?: string; onClick?: () => void; title?: string }) {
  const Tag = onClick ? 'button' : 'span';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      title={title}
      onClick={onClick}
      className={cx(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-line-2 px-2.5 text-[12px] text-ink-2',
        onClick && 'transition-colors hover:border-ink-3 hover:text-ink',
        className,
      )}
    >
      {children}
    </Tag>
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
      className={cx('relative h-6 w-10 shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line-2')}
    >
      <span className={cx('absolute top-0.5 size-5 rounded-full bg-surface shadow transition-all duration-200', checked ? 'left-[18px]' : 'left-0.5')} />
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-grid h-5 min-w-5 place-items-center rounded border border-line-2 bg-surface px-1 text-[10.5px] text-ink-2">{children}</kbd>;
}

/* ─────────────── Indicadores ─────────────── */

export function Spinner({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx('inline-block shrink-0 animate-spin rounded-full border-[1.5px] border-line-2 border-t-accent', className)}
      style={{ width: size, height: size }}
    />
  );
}

export function Equalizer({ playing = true, className }: { playing?: boolean; className?: string }) {
  return (
    <span className={cx('inline-flex h-3 items-end gap-[2px]', className)} aria-hidden>
      {[0, 0.25, 0.5].map((delay, i) => (
        <span
          key={i}
          className={cx('w-[2.5px] rounded-sm bg-accent', playing ? 'eq-bar' : 'h-1')}
          style={{ height: playing ? '100%' : undefined, animationDelay: `${-delay}s`, animationDuration: `${0.8 + i * 0.13}s` }}
        />
      ))}
    </span>
  );
}

/* ─────────────── Imágenes ─────────────── */

export function Cover({ src, alt, size = 40, className, rounded = 'rounded-md' }: { src?: string; alt: string; size?: number; className?: string; rounded?: string }) {
  const [failed, setFailed] = useState<string>();
  const initials = alt
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return (
    <div className={cx('relative shrink-0 overflow-hidden bg-sunken', rounded, className)} style={{ width: size, height: size }}>
      {src && src !== failed ? (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(src)} className="size-full object-cover" />
      ) : (
        <div className="grid size-full place-items-center font-display text-[13px] text-ink-3">{initials}</div>
      )}
    </div>
  );
}

/* ─────────────── Estados vacíos y títulos ─────────────── */

export function EmptyState({ title, children, action, icon, className }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div className={cx('empty-state flex flex-col items-center gap-2 py-12 text-center', className)}>
      {icon && <div aria-hidden className="empty-state-icon mb-3 grid size-16 place-items-center rounded-full bg-accent/10 text-accent">{icon}</div>}
      <h3 className="font-display text-[32px] leading-tight text-ink">{title}</h3>
      {children && <div className="max-w-sm text-[14px] leading-relaxed text-ink-2">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function PageTitle({ kicker, title, children }: { kicker?: string; title: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
      <div className="min-w-0">
        {kicker && <div className="kicker mb-2">{kicker}</div>}
        <h1 className="font-display text-[40px] leading-none tracking-[-0.01em] text-ink">{title}</h1>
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
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: 'start' | 'end';
  width?: number;
  className?: string;
}

/** Panel anclado a un elemento, en un portal, que se cierra con clic fuera o Escape. */
export function Floating({ anchor, open, onClose, children, align = 'start', width, className }: FloatingProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number; up: boolean } | null>(null);
  useOverlay(open);

  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const w = width ?? ref.current?.offsetWidth ?? 220;
      const h = ref.current?.offsetHeight ?? 260;
      const below = window.innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const up = below < Math.min(h, 320) && above > below;
      let left = align === 'end' ? r.right - w : r.left;
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      setPos({ top: up ? r.top - 6 : r.bottom + 6, left, maxHeight: Math.max(160, up ? above : below), up });
    };
    place();
    window.addEventListener('resize', place);
    const scroller = anchor.closest('[data-scroll]');
    scroller?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('resize', place);
      scroller?.removeEventListener('scroll', place);
    };
  }, [open, anchor, align, width]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        anchor?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchor, onClose]);

  if (!open) return null;
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      className={cx('fixed z-50 animate-fade overflow-auto rounded-xl border border-line bg-surface p-1 shadow-card', className)}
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
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  hint?: string;
  danger?: boolean;
  divider?: boolean;
}

/** Menú contextual (botón «más» o clic derecho). */
export function Menu({ anchor, open, onClose, items, align = 'end' }: { anchor: HTMLElement | null; open: boolean; onClose: () => void; items: MenuItem[]; align?: 'start' | 'end' }) {
  return (
    <Floating anchor={anchor} open={open} onClose={onClose} align={align} width={240}>
      <ul role="menu" className="flex flex-col">
        {items.map((item, i) => (
          <li key={`${item.label}-${i}`} role="none">
            {item.divider && <div className="mx-2 my-1 h-px bg-line" />}
            <button
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
              className={cx(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] transition-colors disabled:opacity-35',
                item.danger ? 'text-danger hover:bg-danger/5' : 'text-ink hover:bg-sunken',
              )}
            >
              <span className="grid w-4 place-items-center text-ink-3">{item.icon}</span>
              <span className="flex-1 truncate">{item.label}</span>
              {item.hint && <span className="text-[11px] text-ink-3">{item.hint}</span>}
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
        aria-label={selected ? `${label} · ${selected.label}` : placeholder}
        aria-controls={open ? listId : undefined}
        onClick={() => open ? close() : setOpen(true)}
        className={cx(
          'inline-flex h-9 max-w-[220px] items-center gap-2 rounded-full border px-3.5 text-[13px] font-medium transition-colors',
          value ? 'border-accent/35 bg-accent/10 text-accent hover:border-accent/70' : 'border-line-2 bg-surface text-ink-2 hover:border-ink-3 hover:text-ink',
          className,
        )}
      >
        {icon ?? selected?.prefix}
        <span className="truncate">{selected ? selected.label : placeholder}</span>
        <ChevronDown size={13} className="shrink-0 opacity-60" />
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
              className="h-10 w-full bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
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
                  className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13px]', i === cursor ? 'bg-sunken text-ink' : 'text-ink-2')}
                >
                  {o.prefix && <span className="grid w-5 place-items-center">{o.prefix}</span>}
                  <span className="flex-1 truncate">{o.label}</span>
                  {o.hint && <span className="max-w-[58%] text-right text-[11.5px] text-ink-3">{o.hint}</span>}
                  {o.value === value && <Check size={14} className="text-accent" />}
                </button>
              </div>
            );
          })}
          {!filtered.length && <div className="px-3 py-4 text-center text-[12.5px] text-ink-3">Sin coincidencias</div>}
        </div>
      </Floating>
    </>
  );
}

/* ─────────────── Diálogo modal ─────────────── */

export function Modal({ open, onClose, title, children, width = 480 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  useOverlay(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 grid animate-fade place-items-end bg-black/50 backdrop-blur-sm sm:place-items-center"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal
        aria-label={title}
        className="max-h-[95dvh] w-full animate-rise overflow-y-auto rounded-t-2xl border border-line bg-surface p-5 shadow-card sm:rounded-2xl sm:p-7"
        style={{ maxWidth: width }}
      >
        <h2 className="mb-4 font-display text-[28px] leading-tight text-ink">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}
