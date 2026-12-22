import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, BookMarked, ChevronDown, ChevronUp, Compass, Earth, Map, Moon, Settings, Sun } from 'lucide-react';
import { modelLabel, resolveChoice } from '@shared/aiModels';
import { cx } from '@/lib/cx';
import { bridge, isDesktop } from '@/platform/bridge';
import { goAhead, goBack, useTrail } from '@/lib/trail';
import { useActiveAi } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useUi, type View } from '@/stores/ui';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { SearchBox } from './Search';
import { IconButton } from './ui';

export const NAV: Array<{ id: View; label: string; icon: typeof Compass; key: string }> = [
  { id: 'explore', label: 'Atlas', icon: Compass, key: '1' },
  { id: 'library', label: 'Biblioteca', icon: BookMarked, key: '2' },
  { id: 'profile', label: 'Lo que escucho', icon: Earth, key: '3' },
  { id: 'settings', label: 'Ajustes', icon: Settings, key: '4' },
];

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

/** El globo y el centro de un disco. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <g transform="rotate(-28 16 16)">
        <circle cx="16" cy="16" r="14.5" fill="var(--accent)" />
        <g fill="none" stroke="var(--accent-ink)" strokeWidth="1.4">
          <ellipse cx="16" cy="16" rx="6" ry="14" />
          <ellipse cx="16" cy="16" rx="13.9" ry="6.2" />
          <path d="M2 16H30" />
        </g>
        <circle cx="16" cy="16" r="4.4" fill="var(--accent-ink)" />
        <circle cx="16" cy="16" r="1.45" fill="var(--accent)" />
      </g>
    </svg>
  );
}

/** Qué IA propone canciones ahora mismo; lleva a sus ajustes. */
function AiBadge() {
  const ai = useActiveAi();
  const saved = useSettings((s) => (ai ? s.aiChoices[ai.id] : undefined));
  const model = ai ? modelLabel(resolveChoice(ai, saved).model) : undefined;
  const label = ai ? (model && !model.startsWith(ai.label) ? `${ai.label} ${model}` : model || ai.label) : 'Sin IA';
  return (
    <button
      type="button"
      onClick={() => useUi.getState().showSettings('ai')}
      title={ai ? `${label} propone canciones con tu cuenta. Cambiar` : 'Conecta Claude, ChatGPT o Gemini para que proponga canciones'}
      className="no-drag hidden h-9 max-w-[180px] items-center truncate px-2 text-[14px] text-ink-3 transition-colors hover:text-ink min-[1240px]:flex"
    >
      <span className="truncate">{label}</span>
    </button>
  );
}

function ThemeToggle() {
  const theme = useSettings((s) => s.theme);
  const [sysDark, setSysDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSysDark(e.matches);
    mq?.addEventListener?.('change', onChange);
    return () => mq?.removeEventListener?.('change', onChange);
  }, []);
  const isDark = theme === 'dark' || (theme === 'system' && sysDark);
  return (
    <IconButton className="no-drag" label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'} onClick={() => useSettings.getState().set({ theme: isDark ? 'light' : 'dark' })}>
      {isDark ? <Sun size={17} /> : <Moon size={17} />}
    </IconButton>
  );
}

/** Volver por donde se vino: explorar es entrar y salir de muchos lugares. */
function TrailButtons() {
  const back = useTrail((s) => s.back.length > 0);
  const ahead = useTrail((s) => s.ahead.length > 0);
  if (!back && !ahead) return null;
  const alt = isMac ? '⌥' : 'Alt';
  return (
    <div className="no-drag ml-3 hidden animate-fade items-center lg:flex">
      <IconButton label={`Atrás (${alt} ←)`} disabled={!back} onClick={goBack}><ArrowLeft size={17} /></IconButton>
      <IconButton label={`Adelante (${alt} →)`} disabled={!ahead} onClick={goAhead}><ArrowRight size={17} /></IconButton>
    </div>
  );
}

export function TitleBar({ mapVisible, onToggleMap }: { mapVisible: boolean; onToggleMap?: () => void }) {
  const view = useUi((s) => s.view);
  const [version, setVersion] = useState('');
  useEffect(() => {
    void bridge.system.version?.().then((v) => v && setVersion(v)).catch(() => undefined);
  }, []);
  const mobile = useIsMobile();
  // En el inicio el buscador va grande en la columna: aquí arriba sobraría.
  const home = useUi((s) => s.view === 'explore' && s.pane === 'places' && !s.mapContinent && !s.mapCountry);
  const results = useUi((s) => s.view === 'explore' && s.pane === 'results');
  const place = useUi((s) => Boolean(s.mapCountry || s.mapContinent));
  const goHome = () => {
    const ui = useUi.getState();
    ui.setView('explore');
    ui.setPane('places');
    ui.setMapContinent(null);
    document.querySelector('main [data-scroll]')?.scrollTo({ top: 0 });
  };
  if (mobile) {
    const action = mapVisible ? 'Ocultar mapa' : 'Mostrar mapa';
    const Fold = mapVisible ? ChevronUp : ChevronDown;
    return (
      <header className="phone-header absolute inset-x-0 top-0 z-30 flex items-center gap-2 bg-paper">
        {results ? (
          <button type="button" onClick={() => useUi.getState().setPane('places')} aria-label={place ? 'Volver al lugar' : 'Volver al atlas'}
            className="grid size-11 shrink-0 place-items-center"><ArrowLeft size={21} /></button>
        ) : <button type="button" onClick={goHome} aria-label="Atlas Sónico, ir al inicio"
          className={cx('flex h-11 shrink-0 items-center gap-2', home ? 'mr-auto pl-2' : 'w-11 justify-center')}>
          <Logo size={27} />
          {home && <span className="text-[17px] font-[660] tracking-[-0.04em]">Atlas Sónico</span>}
        </button>}
        {!home && <SearchBox />}
        {onToggleMap && <button type="button" className="map-switch flex h-11 shrink-0 items-center gap-1.5 px-2 text-sm font-medium text-ink-2"
          onClick={onToggleMap} aria-label={action} aria-expanded={mapVisible}>
          <Map size={17} aria-hidden />
          {home && <span>Mapa</span>}
          <Fold size={15} aria-hidden />
        </button>}
      </header>
    );
  }
  return (
    <header
      className={cx('drag absolute inset-x-0 top-0 z-30 flex h-16 items-center gap-1.5 pl-5 md:pl-9', view === 'explore' || view === 'profile' ? 'veil-top' : 'bg-paper')}
      style={{
        paddingLeft: isDesktop && isMac ? 92 : undefined,
        paddingRight: `calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 28px)`,
      }}
    >
      <button
        type="button"
        onClick={goHome}
        className={cx('no-drag flex shrink-0 items-center gap-2.5 text-ink', !home && 'max-[530px]:[&>span]:hidden md:max-lg:[&>span]:hidden')}
        aria-label="Atlas Sónico, ir al inicio"
        title={version ? `Versión ${version}` : undefined}
      >
        <Logo size={30} />
        <span className="text-[18px] font-[660] tracking-[-0.035em]">Atlas Sónico</span>
      </button>
      <nav className="no-drag ml-4 hidden items-center gap-4 md:flex lg:ml-10 lg:gap-7" aria-label="Secciones">
        {NAV.filter((n) => n.id !== 'settings').map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => useUi.getState().setView(item.id)}
            title={`${item.label} (${item.key})`}
            aria-label={item.label}
            aria-current={view === item.id ? 'page' : undefined}
            className={cx('relative flex h-10 items-center gap-2 text-[14.5px] font-medium whitespace-nowrap transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-accent after:transition-transform', view === item.id ? 'text-ink' : 'text-ink-3 after:scale-x-0 hover:text-ink')}
          >
            <item.icon size={16} aria-hidden className={cx('hidden xl:block', isDesktop && !home && 'md:max-[900px]:block', view === item.id && 'text-accent-text')} />
            <span className={isDesktop && !home ? 'md:max-[900px]:hidden' : undefined}>{item.label}</span>
          </button>
        ))}
      </nav>
      <TrailButtons />
      <div className={cx('min-w-3 flex-1', isDesktop && !home && 'max-[480px]:hidden')} />
      {!home && <div className="no-drag w-full max-w-[380px] min-w-0 shrink animate-fade md:mr-2"><SearchBox /></div>}
      <AiBadge />
      <ThemeToggle />
      <IconButton className="no-drag" label="Ajustes (4)" active={view === 'settings'} onClick={() => useUi.getState().setView('settings')}>
        <Settings size={18} />
      </IconButton>
    </header>
  );
}

export function MobileTabs() {
  const view = useUi((s) => s.view);
  return (
    <nav className="phone-tabs relative z-30 grid shrink-0 grid-cols-4 border-t border-line bg-paper pb-[var(--safe-bottom)]" aria-label="Secciones">
      {NAV.map((item) => {
        const Icon = item.icon;
        const active = view === item.id;
        const label = item.id === 'profile' ? 'Mi mapa' : item.label;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              const ui = useUi.getState();
              if (ui.panel) ui.setPanel(null);
              if (active) document.querySelector('main [data-scroll]')?.scrollTo({ top: 0 });
              else ui.setView(item.id);
            }}
            aria-current={active ? 'page' : undefined}
            aria-label={label} className={cx('flex min-w-0 flex-col items-center justify-center gap-0.5 text-[11.5px]', active ? 'font-semibold text-accent-text' : 'text-ink-3')}
          >
            <Icon size={20} strokeWidth={active ? 2.2 : 1.7} aria-hidden />
            {label}
          </button>
        );
      })}
    </nav>
  );
}
