import { useEffect, useRef, useState } from 'react';
import { CircleUserRound, Compass, Earth, History, Library, Search } from 'lucide-react';
import { cx } from '@/lib/cx';
import { bridge, isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { useUi, type View } from '@/stores/ui';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { Floating, Kbd } from './ui';

export const NAV: Array<{ id: View; label: string; icon: typeof Compass; key: string }> = [
  { id: 'explore', label: 'Explorar', icon: Compass, key: '1' },
  { id: 'map', label: 'Mapa', icon: Earth, key: '2' },
  { id: 'library', label: 'Biblioteca', icon: Library, key: '3' },
  { id: 'history', label: 'Pasaporte', icon: History, key: '4' },
  { id: 'accounts', label: 'Cuentas', icon: CircleUserRound, key: '5' },
];

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="shrink-0">
      <circle cx="32" cy="32" r="28" fill="none" stroke="#0ddff2" strokeOpacity=".9" strokeWidth="3" />
      <circle cx="32" cy="32" r="17" fill="none" stroke="#0ddff2" strokeOpacity=".5" strokeWidth="2.5" />
      <path d="M32 32 L54 14" stroke="#0ddff2" strokeWidth="3" strokeLinecap="round" />
      <circle cx="32" cy="32" r="5" fill="#0ddff2" />
      <circle cx="46" cy="40" r="3.5" fill="#ffb547" />
    </svg>
  );
}

function ServiceDots() {
  const accounts = useAccounts((s) => s.accounts);
  const ai = useAccounts((s) => s.ai);
  const items = [
    { label: 'YTM', on: accounts.youtube.connected, title: accounts.youtube.connected ? `YouTube Music: ${accounts.youtube.name ?? 'conectado'}` : 'YouTube Music sin conectar' },
    { label: 'SPOT', on: accounts.spotify.connected, title: accounts.spotify.connected ? `Spotify: ${accounts.spotify.name ?? 'conectado'}` : 'Spotify sin conectar' },
    { label: 'IA', on: ai.available, title: ai.available ? `IA local: ${ai.models.length} modelos` : 'IA local no detectada (opcional)' },
  ];
  return (
    <button type="button" onClick={() => useUi.getState().setView('accounts')} className="no-drag hidden items-center gap-3 rounded-full px-2 py-1 hover:bg-reef/60 lg:flex">
      {items.map((i) => (
        <span key={i.label} title={i.title} className="flex items-center gap-1.5 font-mono text-[10px] tracking-[0.14em] text-fog">
          <span className={cx('size-1.5 rounded-full', i.on ? 'bg-sonar shadow-[0_0_8px_rgb(13_223_242)]' : 'bg-kelp')} />
          {i.label}
        </span>
      ))}
    </button>
  );
}

/** Búsqueda rápida: va directo a YouTube Music con tu sesión. */
function QuickSearch() {
  const [value, setValue] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isDesktop || value.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const id = setTimeout(() => {
      bridge.ytm
        .suggestions(value.trim())
        .then((s) => setSuggestions(s.slice(0, 7)))
        .catch(() => setSuggestions([]));
    }, 180);
    return () => clearTimeout(id);
  }, [value]);

  const submit = (q: string) => {
    const query = q.trim();
    if (!query) return;
    setOpen(false);
    setValue(query);
    inputRef.current?.blur();
    useUi.getState().setView('explore');
    void useExplore.getState().run({ ...EMPTY_CRITERIA, count: useExplore.getState().criteria.count, prompt: query, engine: 'youtube' });
  };

  return (
    <div ref={wrapRef} className="no-drag relative w-full max-w-[460px]">
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fog" />
      <input
        id="quick-search"
        ref={inputRef}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setOpen(true);
          setCursor(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setCursor((c) => Math.min(suggestions.length - 1, c + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setCursor((c) => Math.max(-1, c - 1));
          } else if (e.key === 'Enter') {
            submit(cursor >= 0 ? suggestions[cursor] : value);
          } else if (e.key === 'Escape') {
            setOpen(false);
            inputRef.current?.blur();
          }
        }}
        placeholder="Canción, artista o escena…"
        spellCheck={false}
        className="h-7 w-full rounded-full border border-kelp/80 bg-hull/70 pl-8 pr-16 text-[12.5px] text-foam outline-none transition-colors placeholder:text-fog focus:border-sonar/60 focus:bg-deep"
      />
      <span className="pointer-events-none absolute right-2 top-1/2 flex -translate-y-1/2 gap-1">
        <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd>
        <Kbd>K</Kbd>
      </span>
      <Floating anchor={wrapRef.current} open={open && suggestions.length > 0} onClose={() => setOpen(false)} width={wrapRef.current?.offsetWidth ?? 420}>
        {suggestions.map((s, i) => (
          <button
            key={s}
            type="button"
            onMouseEnter={() => setCursor(i)}
            onClick={() => submit(s)}
            className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px]', i === cursor ? 'bg-reef text-foam' : 'text-foam/85')}
          >
            <Search size={13} className="text-fog" />
            {s}
          </button>
        ))}
      </Floating>
    </div>
  );
}

export function TitleBar() {
  return (
    <header
      className="drag relative z-30 flex h-10 shrink-0 items-center gap-4 border-b border-kelp/40 bg-abyss/80 pl-3 backdrop-blur"
      style={{
        paddingLeft: isDesktop && isMac ? 84 : undefined,
        paddingRight: 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 12px)',
      }}
    >
      <div className="flex shrink-0 items-center gap-2.5">
        <Logo size={20} />
        <span className="hidden font-display text-[11px] font-semibold uppercase tracking-[0.28em] text-foam sm:inline">
          Atlas <span className="text-sonar">Sónico</span>
        </span>
      </div>
      <div className="flex flex-1 justify-center">
        <QuickSearch />
      </div>
      <ServiceDots />
    </header>
  );
}

export function NavRail() {
  const view = useUi((s) => s.view);
  return (
    <nav className="relative z-20 flex w-[76px] shrink-0 flex-col items-center gap-1 border-r border-kelp/40 bg-abyss/50 py-3" aria-label="Secciones">
      {NAV.map((item, i) => {
        const Icon = item.icon;
        const active = view === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => useUi.getState().setView(item.id)}
            title={`${item.label} (${item.key})`}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'group relative flex w-[62px] flex-col items-center gap-1 rounded-xl py-2.5 transition-colors',
              i === NAV.length - 1 && 'mt-auto',
              active ? 'bg-reef text-sonar' : 'text-fog hover:bg-hull hover:text-foam',
            )}
          >
            {active && <span className="absolute -left-[7px] top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-full bg-sonar shadow-[0_0_12px_rgb(13_223_242)]" />}
            <Icon size={20} strokeWidth={active ? 2.1 : 1.7} />
            <span className="font-mono text-[9px] uppercase tracking-[0.1em]">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

export function MobileTabs() {
  const view = useUi((s) => s.view);
  return (
    <nav className="relative z-30 grid grid-cols-5 border-t border-kelp/50 bg-abyss/95 pb-[env(safe-area-inset-bottom)] backdrop-blur" aria-label="Secciones">
      {NAV.map((item) => {
        const Icon = item.icon;
        const active = view === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => useUi.getState().setView(item.id)}
            className={cx('flex flex-col items-center gap-1 py-2.5', active ? 'text-sonar' : 'text-fog')}
          >
            <Icon size={20} strokeWidth={active ? 2.1 : 1.7} />
            <span className="font-mono text-[9px] uppercase tracking-[0.08em]">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
