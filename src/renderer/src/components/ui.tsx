import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ComponentPropsWithRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { normalize } from '@shared/text';
import { cx } from '@/lib/cx';
import { useUi } from '@/stores/ui';

/* ─────────────── Botones ─────────────── */

type ButtonVariant = 'primary' | 'ghost' | 'outline' | 'danger' | 'ember';

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-sonar text-abyss font-semibold hover:bg-[#5ff0ff] shadow-[0_0_0_1px_rgb(13_223_242/0.6),0_8px_28px_-8px_rgb(13_223_242/0.7)] disabled:bg-kelp disabled:text-fog disabled:shadow-none',
  ghost: 'text-mist hover:text-foam hover:bg-reef disabled:opacity-40',
  outline: 'border border-kelp text-foam hover:border-sonar/60 hover:text-sonar bg-hull/40 disabled:opacity-40',
  danger: 'border border-coral/40 text-coral hover:bg-coral/10 disabled:opacity-40',
  ember: 'bg-ember text-abyss font-semibold hover:bg-[#ffc770] disabled:opacity-40',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
}

export function Button({ variant = 'outline', size = 'md', icon, className, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded-full transition-colors duration-150 whitespace-nowrap',
        size === 'sm' && 'h-8 px-3 text-[12.5px]',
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
        active ? 'text-sonar bg-sonar/10' : 'text-mist hover:text-foam hover:bg-reef',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Chip({
  active,
  onClick,
  children,
  color,
  className,
  title,
}: {
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
  color?: string;
  className?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      aria-pressed={active}
      style={active && color ? { borderColor: color, color, boxShadow: `0 0 16px -6px ${color}` } : undefined}
      className={cx(
        'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] transition-colors duration-150',
        active ? 'border-sonar bg-sonar/10 text-sonar' : 'border-kelp/80 text-mist hover:border-mist/40 hover:text-foam',
        className,
      )}
    >
      {color && <span className="size-1.5 rounded-full" style={{ background: color }} />}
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
      className={cx('relative h-6 w-11 shrink-0 rounded-full border transition-colors', checked ? 'border-sonar bg-sonar/25' : 'border-kelp bg-hull')}
    >
      <span
        className={cx(
          'absolute top-0.5 size-[18px] rounded-full transition-all duration-200',
          checked ? 'left-[22px] bg-sonar shadow-[0_0_12px_rgb(13_223_242/0.8)]' : 'left-0.5 bg-fog',
        )}
      />
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-grid h-5 min-w-5 place-items-center rounded border border-kelp bg-hull px-1 font-mono text-[10.5px] text-mist">{children}</kbd>
  );
}

/* ─────────────── Indicadores ─────────────── */

/** Indicador de carga: barrido de sonar. */
export function Sonar({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <span className={cx('relative inline-block shrink-0', className)} style={{ width: size, height: size }} aria-hidden>
      <span className="absolute inset-0 rounded-full border border-sonar/40" />
      <span className="absolute inset-[30%] rounded-full border border-sonar/30" />
      <span
        className="absolute inset-0 animate-sweep rounded-full"
        style={{ background: 'conic-gradient(from 0deg, transparent 0deg, transparent 270deg, rgb(13 223 242 / 0.75) 360deg)' }}
      />
    </span>
  );
}

export function Equalizer({ playing = true, className }: { playing?: boolean; className?: string }) {
  return (
    <span className={cx('inline-flex h-3.5 items-end gap-[2px]', className)} aria-hidden>
      {[0, 0.25, 0.5, 0.15].map((delay, i) => (
        <span
          key={i}
          className={cx('w-[3px] rounded-sm bg-sonar', playing ? 'eq-bar' : 'h-1')}
          style={{ height: playing ? '100%' : undefined, animationDelay: `${-delay}s`, animationDuration: `${0.8 + i * 0.13}s` }}
        />
      ))}
    </span>
  );
}

/* ─────────────── Imágenes ─────────────── */

const HUES = [186, 160, 28, 205, 340, 265];

export function Cover({ src, alt, size = 44, className, rounded = 'rounded-lg' }: { src?: string; alt: string; size?: number; className?: string; rounded?: string }) {
  const [failed, setFailed] = useState(false);
  const hue = HUES[Math.abs([...alt].reduce((a, c) => a + c.charCodeAt(0), 0)) % HUES.length];
  const initials = alt
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return (
    <div
      className={cx('relative shrink-0 overflow-hidden bg-reef', rounded, className)}
      style={{ width: size, height: size }}
    >
      {src && !failed ? (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} className="size-full object-cover" />
      ) : (
        <div
          className="grid size-full place-items-center font-display text-[11px] text-foam/80"
          style={{ background: `radial-gradient(circle at 30% 25%, hsl(${hue} 70% 40% / 0.55), hsl(${hue} 40% 12%))` }}
        >
          {initials}
        </div>
      )}
    </div>
  );
}

/* ─────────────── Estados vacíos ─────────────── */

export function EmptyState({ icon, title, children, action, className }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center justify-center gap-3 px-6 py-14 text-center', className)}>
      {icon && <div className="grid size-14 place-items-center rounded-full border border-kelp text-sonar/80">{icon}</div>}
      <h3 className="font-display text-[15px] font-medium tracking-tight text-foam">{title}</h3>
      {children && <div className="max-w-md text-[13px] leading-relaxed text-mist">{children}</div>}
      {action}
    </div>
  );
}

export function SectionTitle({ kicker, title, children }: { kicker?: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {kicker && <div className="label-mono mb-1">{kicker}</div>}
        <h2 className="truncate font-display text-[19px] font-medium tracking-tight text-foam">{title}</h2>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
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
    return () => window.removeEventListener('resize', place);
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
      className={cx('panel fixed z-50 overflow-auto rounded-xl p-1.5 animate-rise', className)}
      style={{
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        width,
        maxHeight: pos?.maxHeight,
        transform: pos?.up ? 'translateY(-100%)' : undefined,
        background: 'rgb(8 19 21 / 0.97)',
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
    <Floating anchor={anchor} open={open} onClose={onClose} align={align} width={248}>
      <ul role="menu" className="flex flex-col">
        {items.map((item, i) => (
          <li key={`${item.label}-${i}`} role="none">
            {item.divider && <div className="mx-2 my-1 h-px bg-kelp/70" />}
            <button
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
              className={cx(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors disabled:opacity-35',
                item.danger ? 'text-coral hover:bg-coral/10' : 'text-foam/90 hover:bg-reef hover:text-foam',
              )}
            >
              <span className="grid w-4 place-items-center text-mist">{item.icon}</span>
              <span className="flex-1 truncate">{item.label}</span>
              {item.hint && <span className="font-mono text-[10.5px] text-fog">{item.hint}</span>}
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
  icon,
  emptyLabel = 'Cualquiera',
  searchPlaceholder = 'Buscar…',
  className,
  width = 280,
}: {
  value: string;
  options: ComboOption[];
  onChange: (value: string) => void;
  placeholder: string;
  icon?: ReactNode;
  emptyLabel?: string;
  searchPlaceholder?: string;
  className?: string;
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const anchor = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const q = normalize(query);
    const list = q ? options.filter((o) => normalize(`${o.label} ${o.hint ?? ''} ${o.value}`).includes(q)) : options;
    return [{ value: '', label: emptyLabel } as ComboOption, ...list];
  }, [options, query, emptyLabel]);

  useEffect(() => setCursor(0), [query, open]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const choose = (v: string) => {
    onChange(v);
    setOpen(false);
    setQuery('');
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'inline-flex h-8 max-w-[220px] shrink-0 items-center gap-2 rounded-full border pl-3 pr-2 text-[12.5px] transition-colors',
          value ? 'border-sonar/70 bg-sonar/10 text-sonar' : 'border-kelp text-mist hover:border-mist/40 hover:text-foam',
          className,
        )}
      >
        {selected?.prefix ?? icon}
        <span className="truncate">{selected ? selected.label : placeholder}</span>
        <ChevronDown size={14} className="shrink-0 opacity-70" />
      </button>
      <Floating anchor={anchor.current} open={open} onClose={() => setOpen(false)} width={width} className="!p-0">
        <div className="flex items-center gap-2 border-b border-kelp/70 px-3">
          <Search size={14} className="text-fog" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) => Math.min(filtered.length - 1, c + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const option = filtered[cursor];
                if (option) choose(option.value);
              }
            }}
            placeholder={searchPlaceholder}
            className="h-10 w-full bg-transparent text-[13px] text-foam outline-none placeholder:text-fog"
          />
        </div>
        <div ref={listRef} className="max-h-[300px] overflow-auto p-1.5">
          {filtered.map((o, i) => {
            const showGroup = o.group && o.group !== filtered[i - 1]?.group;
            return (
              <div key={`${o.value}-${i}`}>
                {showGroup && <div className="label-mono px-2.5 pb-1 pt-2.5">{o.group}</div>}
                <button
                  type="button"
                  data-index={i}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => choose(o.value)}
                  className={cx(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px]',
                    i === cursor ? 'bg-reef text-foam' : 'text-foam/85',
                  )}
                >
                  <span className="grid w-5 place-items-center">{o.prefix}</span>
                  <span className="flex-1 truncate">{o.label}</span>
                  {o.hint && <span className="font-mono text-[10.5px] text-fog">{o.hint}</span>}
                  {o.value === value && <Check size={14} className="text-sonar" />}
                </button>
              </div>
            );
          })}
          {filtered.length === 1 && <div className="px-3 py-4 text-center text-[12.5px] text-fog">Sin coincidencias</div>}
        </div>
      </Floating>
    </>
  );
}

/* ─────────────── Diálogo modal ─────────────── */

export function Modal({ open, onClose, title, kicker, children, width = 520 }: { open: boolean; onClose: () => void; title: string; kicker?: string; children: ReactNode; width?: number }) {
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
    <div className="fixed inset-0 z-50 grid place-items-end bg-abyss/70 backdrop-blur-sm sm:place-items-center" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal
        aria-label={title}
        className="panel ticks w-full animate-rise rounded-t-2xl p-5 sm:rounded-2xl sm:p-6"
        style={{ maxWidth: width, background: 'rgb(8 19 21 / 0.98)' }}
      >
        {kicker && <div className="label-mono mb-1.5 text-sonar/80">{kicker}</div>}
        <h2 className="mb-4 font-display text-[18px] font-medium tracking-tight">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}
