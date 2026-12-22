import { useEffect, useRef } from 'react';
import { ArrowLeft } from 'lucide-react';
import { cx } from '@/lib/cx';
import { useIsMobile, useWindowSize } from '@/hooks/useMediaQuery';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';
import { phoneGlobe } from '@/lib/atlasLayout';
import { Places } from '@/components/atlas/Places';
import { Results } from '@/components/atlas/Results';

/** Con una búsqueda hecha, siempre hay cómo volver a ella. */
function BackToResults() {
  const title = useExplore((s) => s.note?.title);
  const found = useExplore((s) => s.results.length);
  const running = useExplore((s) => s.status === 'running');
  if (!running && !found) return null;
  return (
    <button type="button" onClick={() => useUi.getState().setPane('results')} className="mb-5 flex max-w-full items-center gap-2 text-[14.5px] text-ink-2 hover:text-ink">
      <ArrowLeft size={16} aria-hidden className="shrink-0" />
      <span className="truncate">{title || 'Volver a la búsqueda'}</span>
      {found > 0 && <span className="num shrink-0 text-ink-3">{found}</span>}
    </button>
  );
}

/** El atlas: la columna que flota a la izquierda del globo (en el teléfono, debajo). */
export function AtlasView() {
  const pane = useUi((s) => s.pane);
  const place = useUi((s) => `${s.mapContinent}·${s.mapCountry}·${s.mapRegion}·${s.mapCity}`);
  const status = useExplore((s) => s.status);
  const found = useExplore((s) => s.results.length);
  const mobile = useIsMobile();
  const { height } = useWindowSize();
  const showing = (status !== 'idle' || found > 0) && pane === 'results';
  const scroller = useRef<HTMLElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    // Un segundo envío desde la cabecera también empieza arriba, sin saltos al llegar más pistas.
    return useExplore.subscribe((state, previous) => {
      if (state.status === 'running' && previous.status !== 'running') scroller.current?.scrollTo({ top: 0 });
    });
  }, [showing, place]);

  return (
    <div
      className={cx('atlas-column pointer-events-none flex h-full flex-col', !mobile && 'w-[calc(var(--column)+48px)]')}
      style={mobile ? { paddingTop: phoneGlobe(height, showing) - 72 } : undefined}
    >
      <section
        ref={scroller}
        aria-label="Buscar y explorar"
        tabIndex={0}
        data-scroll
        onScroll={(e) => e.currentTarget.setAttribute('data-scrolling', '')}
        onScrollEnd={(e) => e.currentTarget.removeAttribute('data-scrolling')}
        className={cx('fade-y pointer-events-auto min-h-0 flex-1 overflow-y-auto scroll-pt-6 scroll-pb-10 pb-10 focus-visible:outline-offset-[-3px]', mobile ? 'bg-paper px-5 pt-5' : 'w-full pt-6 pr-3 pl-9')}
      >
        {showing ? <Results /> : <><BackToResults /><Places /></>}
      </section>
    </div>
  );
}
