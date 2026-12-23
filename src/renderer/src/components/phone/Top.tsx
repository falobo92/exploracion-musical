import { useRef, useState } from 'react';
import { ArrowLeft, BookMarked, Check, Compass, Earth, Equal, Eraser, Map as FlatMap, Mountain, Settings, X } from 'lucide-react';
import { cx } from '@/lib/cx';
import { plural } from '@/lib/format';
import { goBack } from '@/lib/trail';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { useSettings } from '@/stores/settings';
import { isRoaming, useUi, type View } from '@/stores/ui';
import { PhoneMix } from '../atlas/Mix';
import { remix } from '../atlas/Roam';
import { Menu, type MenuItem } from '../ui';

/** Por donde se vino; sin recorrido (al abrir la app), un nivel hacia el mundo. */
function back() {
  const ui = useUi.getState();
  if (isRoaming(ui)) return ui.leaveRoam();
  if (ui.listing) return ui.setListing(false);
  if (goBack()) return;
  if (ui.view !== 'explore') ui.setView('explore');
  else if (ui.pane === 'results') ui.setPane('places');
  else ui.mapUp();
}

const SECTIONS: Array<{ id: View; label: string; icon: typeof Compass }> = [
  { id: 'explore', label: 'Atlas', icon: Compass },
  { id: 'library', label: 'Biblioteca', icon: BookMarked },
  { id: 'profile', label: 'Mi mapa', icon: Earth },
  { id: 'settings', label: 'Ajustes', icon: Settings },
];

function MenuButton({ onHome }: { onHome: () => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const view = useUi((s) => s.view);
  const roaming = useUi(isRoaming);
  const flat = useSettings((s) => s.globeStyle === 'flat');
  const items: MenuItem[] = SECTIONS.map(({ id, label, icon: Icon }) => ({
    label, icon: <Icon size={17} />, hint: view === id ? <Check size={15} aria-label="Estás aquí" /> : undefined,
    onSelect: () => (id === 'explore' ? onHome() : useUi.getState().setView(id)),
  }));
  if (view === 'explore' && !roaming) items.push({ label: 'Limpiar el mapa', icon: <Eraser size={17} />, divider: true, onSelect: () => useUi.getState().clearMap() });
  if (view === 'explore' || view === 'profile') {
    items.push({
      label: flat ? 'Globo con relieve' : 'Globo plano', icon: flat ? <Mountain size={17} /> : <FlatMap size={17} />, divider: view !== 'explore' || roaming,
      onSelect: () => useSettings.getState().set({ globeStyle: flat ? 'relief' : 'flat' }),
    });
  }
  return (
    <>
      <button ref={anchor} type="button" className="round-button" aria-label="Menú" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Equal size={21} aria-hidden /></button>
      <Menu anchor={anchor.current} open={open} onClose={() => setOpen(false)} items={items} />
    </>
  );
}

/** «8 canciones en 4 países». */
function useCount(): string {
  const results = useExplore((s) => s.results);
  const cache = useLibrary((s) => s.artistCountry);
  const progress = useExplore((s) => (s.status === 'running' ? s.progress || 'Buscando…' : ''));
  if (!results.length) return progress;
  const countries = new Set(results.map((t) => countryOfTrack(t, cache)).filter(Boolean)).size;
  return `${plural(results.length, 'canción', 'canciones')}${countries > 1 ? ` en ${countries} países` : ''}`;
}

/** Arriba solo va dónde estás y cómo volver: lo demás es del mundo. */
export function PhoneTop() {
  const view = useUi((s) => s.view);
  const roaming = useUi(isRoaming);
  const home = useUi((s) => !roaming && s.view === 'explore' && s.pane === 'places' && !s.mapContinent && !s.mapCountry);
  const showing = useUi((s) => s.view === 'explore' && s.pane === 'results' && !s.listing);
  const title = useExplore((s) => s.note?.title || s.criteria.text);
  const count = useCount();
  const goHome = () => {
    const ui = useUi.getState();
    ui.setView('explore');
    ui.setPane('places');
    ui.setMapContinent(null);
    useUi.setState({ listing: false, roam: null });
  };
  const page = view === 'explore' ? '' : SECTIONS.find((s) => s.id === view)!.label;
  return (
    <header className="phone-top">
      {home ? (
        <span className="flex min-w-0 flex-1 items-center gap-2 pl-1.5">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden><circle cx="10" cy="10" r="8" /><ellipse cx="10" cy="10" rx="8" ry="3" transform="rotate(-28 10 10)" /></svg>
          <h1 className="text-lead font-semibold tracking-[-0.02em]">Atlas Sónico</h1>
        </span>
      ) : <>
        <button type="button" className={cx('round-button', roaming && 'roam-close')} data-awake={roaming || undefined} aria-label={roaming ? 'Cerrar el mapa limpio' : 'Volver'} onClick={back}>{roaming ? <X size={20} aria-hidden /> : <ArrowLeft size={20} aria-hidden />}</button>
        <div className="min-w-0 flex-1 pl-0.5">
          {roaming && <><h1 className="sr-only">Mapa limpio</h1><PhoneMix onChange={remix} /></>}
          {page && <h1 className="truncate text-title font-semibold tracking-[-0.025em]">{page}</h1>}
          {showing && <>
            <h1 className="truncate text-lead leading-tight font-semibold tracking-[-0.02em]">{title ? title[0].toUpperCase() + title.slice(1) : 'Exploración'}</h1>
            <p className="num truncate text-note text-ink-2" aria-live="polite">{count}</p>
          </>}
        </div>
      </>}
      <MenuButton onHome={goHome} />
    </header>
  );
}
