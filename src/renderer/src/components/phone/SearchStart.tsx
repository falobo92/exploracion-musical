import { useMemo, useState } from 'react';
import { ChevronRight, Earth, Eraser, Heart, Shuffle } from '@/components/icons';
import { CONTINENTS, COUNTRIES } from '@/data/countries';
import { askForYou, askNew, askSurprise } from '@/lib/askFirst';
import { MODES, openMode } from '@/lib/modes';
import { coverage } from '@/lib/listening';
import { useListening } from '@/hooks/useAtlas';
import { canTaste } from '@/stores/taste';
import { useExplore } from '@/stores/explore';
import { useLibrary } from '@/stores/library';
import { useUi } from '@/stores/ui';
import { PlacesMenu } from '../atlas/Places';

/** Con el campo vacío: por dónde empezar sin escribir. */
export function SearchStart({ examples, onPick, onLeave }: { examples: string[]; onPick: (idea: string) => void; onLeave: () => void }) {
  const [from] = useState(() => Math.floor(Math.random() * examples.length));
  const ideas = Array.from({ length: 5 }, (_, i) => examples[(from + i) % examples.length]);
  const busy = useExplore((s) => s.status === 'running');
  const known = useLibrary((s) => s.favorites.length + s.history.length);
  const { stats } = useListening();
  const left = useMemo(() => {
    const { heard, total } = coverage(stats);
    return total - heard;
  }, [stats]);
  const clear = () => {
    onLeave();
    useUi.getState().clearMap();
  };
  const starts = [
    { icon: Shuffle, title: 'Al azar', detail: 'Una escena sorpresa', go: () => askSurprise() },
    { icon: Earth, title: 'Un país nuevo', detail: left ? `Quedan ${left} por escuchar` : 'Ya los escuchaste todos', go: () => askNew() },
    { icon: Eraser, title: 'Limpiar el mapa', detail: 'Desde cero, un lugar a la vez', go: clear },
    { icon: Heart, title: 'Para mí', detail: known ? 'Desde tus favoritas y escuchas' : 'Guarda favoritas y aprenderá de ti', go: askForYou },
  ];
  const visit = (go: () => void) => () => {
    onLeave();
    useUi.getState().setView('explore');
    go();
  };
  return (
    <div className="search-start">
      <h2>Déjate llevar</h2>
      <div className="rows">
        {starts.map(({ icon: Icon, title, detail, go }) => (
          <button key={title} type="button" disabled={busy} className="!gap-4" onClick={go}>
            <Icon size={21} aria-hidden className="shrink-0 text-ink-2" />
            <span className="min-w-0 flex-1"><b>{title}</b><span className="num">{detail}</span></span>
            <ChevronRight size={17} aria-hidden className="shrink-0 text-ink-3" />
          </button>
        ))}
      </div>
      <h2>Modos</h2>
      <div className="rows">
        {/* Donde no puede sonar un fragmento sin nombre, adivinar a ciegas no tiene gracia. */}
        {MODES.filter((m) => m.kind !== 'blindMap' || canTaste).map(({ kind, name, hint, icon: Icon }) => (
          <button key={kind} type="button" className="!gap-4" onClick={visit(() => openMode(kind))}>
            <Icon size={21} aria-hidden className="shrink-0 text-ink-2" />
            <span className="min-w-0 flex-1"><b>{name}</b><span>{hint}</span></span>
            <ChevronRight size={17} aria-hidden className="shrink-0 text-ink-3" />
          </button>
        ))}
      </div>
      <h2>Prueba con una idea</h2>
      <div className="rows">
        {ideas.map((idea) => <button key={idea} type="button" onClick={() => onPick(idea)}><span className="flex-1 truncate text-lead first-letter:uppercase">{idea}</span></button>)}
      </div>
      <div className="flex items-center justify-between"><h2>Ir a una región</h2><PlacesMenu onLeave={onLeave} /></div>
      <div className="rows grid grid-cols-2 gap-x-6">
        {CONTINENTS.filter((c) => c.code !== 'AN').map((c) => (
          <button key={c.code} type="button" onClick={visit(() => {
            useUi.getState().setPane('places');
            useUi.getState().setMapContinent(c.code);
          })}><span className="flex-1 truncate text-lead">{c.label}</span><span className="num text-ink-3">{COUNTRIES.filter((x) => x.continent === c.code).length}</span></button>
        ))}
      </div>
    </div>
  );
}
