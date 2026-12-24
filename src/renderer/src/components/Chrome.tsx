import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Search, Settings } from '@/components/icons';
import { cx } from '@/lib/cx';
import { bridge, isDesktop } from '@/platform/bridge';
import { goAhead, goBack, useTrail } from '@/lib/trail';
import { useUi, type View } from '@/stores/ui';
import { IconButton } from './ui';

export const NAV: Array<{ id: View; label: string; key: string }> = [
  { id: 'explore', label: 'Atlas', key: '1' },
  { id: 'library', label: 'Biblioteca', key: '2' },
  { id: 'profile', label: 'Mi mapa', key: '3' },
  { id: 'settings', label: 'Ajustes', key: '4' },
];

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

/** El globo y el centro de un disco. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <g transform="rotate(-28 16 16)">
        <circle cx="16" cy="16" r="14.5" fill="currentColor" />
        <g fill="none" stroke="var(--paper)" strokeWidth="1.4">
          <ellipse cx="16" cy="16" rx="6" ry="14" />
          <ellipse cx="16" cy="16" rx="13.9" ry="6.2" />
          <path d="M2 16H30" />
        </g>
        <circle cx="16" cy="16" r="4.4" fill="var(--paper)" />
        <circle cx="16" cy="16" r="1.45" fill="currentColor" />
      </g>
    </svg>
  );
}

/** Volver por donde se vino: explorar es entrar y salir de muchos lugares. */
function TrailButtons() {
  const back = useTrail((s) => s.back.length > 0);
  const ahead = useTrail((s) => s.ahead.length > 0);
  // Un modo ya trae su propia vuelta: dos flechas de volver confunden.
  const lab = useUi((s) => s.view === 'explore' && s.lab !== null);
  if (lab || (!back && !ahead)) return null;
  return (
    <div className="no-drag ml-2 flex animate-fade items-center max-lg:hidden">
      <IconButton label="Atrás" disabled={!back} onClick={goBack}><ArrowLeft size={17} /></IconButton>
      <IconButton label="Adelante" disabled={!ahead} onClick={goAhead}><ArrowRight size={17} /></IconButton>
    </div>
  );
}

export function TitleBar() {
  const view = useUi((s) => s.view);
  const [version, setVersion] = useState('');
  useEffect(() => {
    void bridge.system.version?.().then((v) => v && setVersion(v)).catch(() => undefined);
  }, []);
  // En el inicio el buscador va grande en la columna: aquí arriba sobraría.
  const home = useUi((s) => s.view === 'explore' && s.pane === 'places' && !s.mapContinent && !s.mapCountry && !s.roam);
  const goHome = () => {
    const ui = useUi.getState();
    ui.setView('explore');
    ui.setPane('places');
    ui.setMapContinent(null);
    useUi.setState({ roam: null });
    document.querySelector('main [data-scroll]')?.scrollTo({ top: 0 });
  };
  return (
    <header
      className={cx('chrome-top drag absolute inset-x-0 top-0 z-30 flex h-16 items-center gap-2 pl-9', view === 'explore' || view === 'profile' ? 'veil-top' : 'bg-paper')}
      style={{
        paddingLeft: isDesktop && isMac ? 92 : undefined,
        paddingRight: `calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 20px)`,
      }}
    >
      <button type="button" onClick={goHome} className="no-drag flex shrink-0 items-center gap-2.5 text-ink" aria-label="Atlas Sónico, ir al inicio" title={version ? `Versión ${version}` : undefined}>
        <Logo size={26} />
        <span className="text-lead font-[660] tracking-[-0.035em]">Atlas Sónico</span>
      </button>
      <TrailButtons />
      <div className="min-w-2 flex-1" />
      {/* En el inicio el campo está en la columna: aquí arriba sería el segundo. */}
      {!home && (
        <button type="button" onClick={() => useUi.getState().setCommandOpen(true)} className="no-drag mr-3 flex h-9 items-center gap-2.5 rounded-full bg-sunken px-4 text-label text-ink-2 transition-colors hover:text-ink">
          <Search size={15} aria-hidden />Buscar
        </button>
      )}
      <nav className="no-drag flex items-center" aria-label="Secciones">
        {NAV.filter((n) => n.id !== 'settings').map((item) => (
          <button key={item.id} type="button" onClick={() => useUi.getState().setView(item.id)} aria-current={view === item.id ? 'page' : undefined}
            className="nav-link">{item.label}</button>
        ))}
      </nav>
      <IconButton className="no-drag ml-1" label="Ajustes" active={view === 'settings'} onClick={() => useUi.getState().setView('settings')}>
        <Settings size={18} />
      </IconButton>
    </header>
  );
}
