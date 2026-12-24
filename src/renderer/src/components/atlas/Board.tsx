import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { useUi } from '@/stores/ui';
import { LabHead } from './Lab';
import './board.css';

/**
 * El mundo es el tablero: el nombre arriba, la partida en una franja abajo y todo lo demás libre para tocar el globo.
 * En el teléfono las mismas piezas van una tras otra en la hoja.
 */
export function Board({ title, lead, children, aside }: { title: string; lead: string; children: ReactNode; /** Junto al nombre, lo que se lleva jugado. */ aside?: ReactNode }) {
  const mobile = useIsMobile();
  const strip = useRef<HTMLElement>(null);
  // Los mandos del globo se apoyan en la franja, mida lo que mida.
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const measure = () => useUi.getState().setSheetRoom(el.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mobile]);
  if (mobile) return <div className="pb-4"><LabHead title={title} lead={lead} />{children}{aside}</div>;
  return (
    <>
      <div aria-hidden className="board-shade" />
      <div className="board-head"><LabHead title={title} lead={lead} big="text-heading" />{aside}</div>
      <section ref={strip} aria-label={`${title}: partida`} className="board-strip">{children}</section>
    </>
  );
}
