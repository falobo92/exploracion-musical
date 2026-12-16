import { CircleUserRound, Compass, Earth, Library, Settings2 } from 'lucide-react';
import { cx } from '@/lib/cx';
import { isDesktop } from '@/platform/bridge';
import { useActiveAi } from '@/stores/accounts';
import { useUi, type View } from '@/stores/ui';

export const NAV: Array<{ id: View; label: string; icon: typeof Compass; key: string }> = [
  { id: 'explore', label: 'Explorar', icon: Compass, key: '1' },
  { id: 'map', label: 'Mapa', icon: Earth, key: '2' },
  { id: 'profile', label: 'Tú', icon: CircleUserRound, key: '3' },
  { id: 'library', label: 'Biblioteca', icon: Library, key: '4' },
  { id: 'settings', label: 'Ajustes', icon: Settings2, key: '5' },
];

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

/** Marca: un meridiano y una onda, en el azul de acento. */
export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0 text-accent">
      <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M3 16c4-6 7.5-6 10 0s6 6 10 0 4.5-4 6-2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function AiBadge() {
  const ai = useActiveAi();
  return (
    <button
      type="button"
      onClick={() => useUi.getState().setView('settings')}
      title={ai ? `Usando ${ai.label} con tu cuenta` : 'Sin IA conectada: toca para conectar Claude, ChatGPT o Gemini'}
      className="no-drag hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] text-ink-3 transition-colors hover:bg-sunken hover:text-ink sm:flex"
    >
      <span className={cx('size-1.5 rounded-full', ai ? 'bg-accent' : 'bg-line-2')} />
      {ai ? ai.label : 'Sin IA'}
    </button>
  );
}

export function TitleBar() {
  const view = useUi((s) => s.view);
  return (
    <header
      className="drag relative z-30 flex h-12 shrink-0 items-center gap-6 border-b border-line bg-paper px-5"
      style={{
        paddingLeft: isDesktop && isMac ? 88 : undefined,
        paddingRight: 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 16px)',
      }}
    >
      <button type="button" onClick={() => useUi.getState().setView('explore')} className="no-drag flex shrink-0 items-center gap-2" aria-label="Atlas Sónico, inicio">
        <Logo />
        <span className="font-display text-[21px] leading-none tracking-[-0.01em] text-ink">Atlas Sónico</span>
      </button>
      <nav className="no-drag hidden items-center gap-1 md:flex" aria-label="Secciones">
        {NAV.filter((n) => n.id !== 'settings').map((item) => {
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => useUi.getState().setView(item.id)}
              title={`${item.label} (${item.key})`}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'relative h-12 px-3 text-[13.5px] transition-colors',
                active ? 'font-medium text-ink' : 'text-ink-3 hover:text-ink',
              )}
            >
              {item.label}
              {active && <span className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-accent" />}
            </button>
          );
        })}
      </nav>
      <div className="flex-1" />
      <AiBadge />
      <button
        type="button"
        onClick={() => useUi.getState().setView('settings')}
        title="Ajustes y cuentas (5)"
        aria-label="Ajustes y cuentas"
        aria-current={view === 'settings' ? 'page' : undefined}
        className={cx('no-drag grid size-8 place-items-center rounded-full transition-colors', view === 'settings' ? 'bg-sunken text-ink' : 'text-ink-3 hover:bg-sunken hover:text-ink')}
      >
        <Settings2 size={17} strokeWidth={1.8} />
      </button>
    </header>
  );
}

export function MobileTabs() {
  const view = useUi((s) => s.view);
  return (
    <nav className="relative z-30 grid grid-cols-4 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]" aria-label="Secciones">
      {NAV.filter((n) => n.id !== 'settings').map((item) => {
        const Icon = item.icon;
        const active = view === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => useUi.getState().setView(item.id)}
            aria-current={active ? 'page' : undefined}
            className={cx('flex flex-col items-center gap-1 py-2.5 text-[11px]', active ? 'text-accent' : 'text-ink-3')}
          >
            <Icon size={20} strokeWidth={active ? 2 : 1.6} />
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}
