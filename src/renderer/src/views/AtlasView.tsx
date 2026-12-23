import { useEffect, useRef } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';
import { Places } from '@/components/atlas/Places';
import { Results } from '@/components/atlas/Results';
import { Artwork, SleevePrint } from '@/components/ui';
import { MobileSheet } from '@/components/MobileSheet';

/** Con una búsqueda hecha, siempre hay cómo volver a ella. */
function BackToResults() {
  const title = useExplore((s) => s.note?.title);
  const found = useExplore((s) => s.results.length);
  const running = useExplore((s) => s.status === 'running');
  const first = useExplore((s) => s.results[0]);
  const mobile = useIsMobile();
  const home = useUi((s) => !s.mapCountry && !s.mapContinent);
  if (!running && !found) return null;
  // Dentro de un lugar, en el teléfono se vuelve con la flecha del buscador.
  if (mobile) return home && (
    <button type="button" data-back-results onClick={() => useUi.getState().setPane('results')} className="mt-1 mb-4 flex w-full items-center gap-3 rounded-2xl bg-sunken p-2 pr-3 text-left active:opacity-80">
      <span className="size-11 shrink-0 overflow-hidden rounded-lg">{first && <Artwork src={first.thumbnail} videoId={first.videoId} className="size-full object-cover" fallback={<SleevePrint name={first.artist} id={first.id} />} />}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15.5px] font-semibold">{title || 'Tu búsqueda'}</span>
        <span className="num block text-[13.5px] text-ink-2">{running ? 'Buscando…' : `${found === 1 ? '1 canción' : `${found} canciones`} de tu última búsqueda`}</span>
      </span>
      <ChevronRight size={18} aria-hidden className="shrink-0 text-ink-3" />
    </button>
  );
  return (
    <button type="button" data-back-results onClick={() => useUi.getState().setPane('results')} className="mb-5 flex max-w-full items-center gap-2 text-[14.5px] text-ink-2 hover:text-ink">
      <ArrowLeft size={16} aria-hidden className="shrink-0" />
      <span className="truncate">{title || 'Volver a la búsqueda'}</span>
      {found > 0 && <span className="num shrink-0 text-ink-3">{found}</span>}
    </button>
  );
}

/** El atlas: la columna que flota a la izquierda del globo (en el teléfono, una hoja sobre él). */
export function AtlasView() {
  const pane = useUi((s) => s.pane);
  const place = useUi((s) => `${s.mapContinent}·${s.mapCountry}·${s.mapRegion}·${s.mapCity}`);
  const status = useExplore((s) => s.status);
  const found = useExplore((s) => s.results.length);
  const mobile = useIsMobile();
  const revision = useUi((s) => s.resultRevision);
  const showing = (status !== 'idle' || found > 0) && pane === 'results';
  const scroller = useRef<HTMLElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    // Un segundo envío desde la cabecera también empieza arriba, sin saltos al llegar más pistas.
    return useExplore.subscribe((state, previous) => {
      if (state.status === 'running' && previous.status !== 'running') scroller.current?.scrollTo({ top: 0 });
    });
  }, [showing, place]);

  if (mobile) return (
    <MobileSheet label="Buscar y explorar" resetKey={showing ? `resultados ${revision}` : place}>
      {showing ? <Results /> : <><BackToResults /><Places /></>}
    </MobileSheet>
  );
  return (
    <div
      className="atlas-column pointer-events-none flex h-full w-[calc(var(--column)+48px)] flex-col"
    >
      <section
        ref={scroller}
        aria-label="Buscar y explorar"
        tabIndex={0}
        data-scroll
        className="fade-y pointer-events-auto min-h-0 w-full flex-1 scroll-pt-6 scroll-pb-10 overflow-y-auto pt-6 pr-3 pb-10 pl-9 focus-visible:outline-offset-[-3px]"
      >
        {showing ? <Results /> : <><BackToResults /><Places /></>}
      </section>
    </div>
  );
}
