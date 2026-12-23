import { useContext, useEffect, useRef } from 'react';
import { useIsMobile, useWindowSize } from '@/hooks/useMediaQuery';
import { ROOMY } from '@/lib/atlasLayout';
import { useExplore } from '@/stores/explore';
import { isRoaming, useUi } from '@/stores/ui';
import { Places } from '@/components/atlas/Places';
import { Results } from '@/components/atlas/Results';
import { PhoneCards } from '@/components/phone/Cards';
import { LastSearch } from '@/components/atlas/Home';
import { PhoneHome, PhoneRoam } from '@/components/phone/Home';
import { MobileSheet, PhoneArea } from '@/components/MobileSheet';

/** El atlas: la columna que flota a la izquierda del globo (en el teléfono, una hoja sobre él). */
export function AtlasView() {
  const pane = useUi((s) => s.pane);
  const place = useUi((s) => `${s.mapContinent}·${s.mapCountry}·${s.mapRegion}·${s.mapCity}`);
  const status = useExplore((s) => s.status);
  const found = useExplore((s) => s.results.length);
  const mobile = useIsMobile();
  const revision = useUi((s) => s.resultRevision);
  const { width } = useWindowSize();
  const covered = useUi((s) => Boolean(s.record)) && !mobile && width < ROOMY;
  const showing = (status !== 'idle' || found > 0) && pane === 'results';
  const scroller = useRef<HTMLElement>(null);
  const { floats } = useContext(PhoneArea);
  const home = useUi((s) => !s.mapCountry && !s.mapContinent);
  const roaming = useUi(isRoaming);
  const listing = useUi((s) => s.listing);
  // Bajar la lista del todo es volver a las tarjetas.
  const lowered = useUi((s) => s.listing && s.sheet === 'peek');
  useEffect(() => {
    if (lowered && showing) useUi.getState().setListing(false);
  }, [lowered, showing]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    // Un segundo envío desde la cabecera también empieza arriba, sin saltos al llegar más pistas.
    return useExplore.subscribe((state, previous) => {
      if (state.status === 'running' && previous.status !== 'running') scroller.current?.scrollTo({ top: 0 });
    });
  }, [showing, place]);

  // Sin esto, «Sorpréndeme» seguía encerrado en el país de la búsqueda anterior.
  useEffect(() => {
    if (showing) useExplore.getState().returnToResults();
    else useExplore.getState().leaveResults();
  }, [showing]);

  // El mundo es la pantalla: en el inicio se sintoniza y los resultados pasan en tarjetas. Lo demás va en una hoja.
  if (mobile && floats && !showing && home) return roaming ? <PhoneRoam /> : <PhoneHome />;
  if (mobile && floats && showing && !listing && (found > 0 || status === 'running')) return <PhoneCards />;
  if (mobile) return (
    <MobileSheet label="Buscar y explorar" resetKey={showing ? `resultados ${revision}` : place}>
      {showing ? <Results /> : <>{home && !roaming && <LastSearch />}<Places /></>}
    </MobileSheet>
  );
  return (
    <div
      // En una ventana angosta el disco abierto se pone encima: lo que tapa no recibe el foco.
      inert={covered}
      className="atlas-column pointer-events-none flex h-full w-[calc(var(--column)+48px)] flex-col"
    >
      <section
        ref={scroller}
        aria-label="Buscar y explorar"
        tabIndex={0}
        data-scroll
        className="fade-y pointer-events-auto min-h-0 w-full flex-1 scroll-pt-6 scroll-pb-10 overflow-y-auto pt-6 pr-3 pb-10 pl-9 focus-visible:outline-offset-[-3px]"
      >
        {showing ? <Results /> : <>{!home && <LastSearch />}<Places /></>}
      </section>
    </div>
  );
}
