import { useMemo, useState } from 'react';
import { SlidersHorizontal } from '@/components/icons';
import { plural } from '@/lib/format';
import { NO_SIFT, UNPLACED, options, sift, siftCount, type Option } from '@/lib/sift';
import { useAsked, useHeard, useOrder } from '@/hooks/useShown';
import { placesOf, tracksIn, useCityOf } from '@/hooks/useSpots';
import { useExplore } from '@/stores/explore';
import { useLibrary } from '@/stores/library';
import { useUi } from '@/stores/ui';
import { Choice, Field } from '../Search';
import { Button, Modal } from '../ui';

/** «Filtrar»: con cuántos hay puestos. */
export function SiftButton({ className, bare }: { className?: string; /** Solo el icono, donde no cabe la palabra. */ bare?: boolean }) {
  const [open, setOpen] = useState(false);
  const on = useUi((s) => siftCount(s.sift) + (s.resultPlace ? 1 : 0));
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" aria-label={on ? `Filtrar lo encontrado, ${on} en uso` : 'Filtrar lo encontrado'} onClick={() => setOpen(true)}>
        <SlidersHorizontal size={16} aria-hidden className={on ? 'text-place' : undefined} />{!bare && 'Filtrar'}{on > 0 && <span className="num text-place">{on}</span>}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Filtrar lo encontrado">{open && <Sheet onDone={() => setOpen(false)} />}</Modal>
    </>
  );
}

const MOST = 9;
function Options({ label, items, value, onPick }: { label: string; items: Option[]; value: string; onPick: (value: string) => void }) {
  const [all, setAll] = useState(false);
  if (items.length < 2 && !value) return null;
  const shown = all ? items : items.filter((o, i) => i < MOST || o.value === value);
  return (
    <Field label={label}>
      {shown.map((o) => <Choice key={o.value} on={o.value === value} onClick={() => onPick(o.value === value ? '' : o.value)}>{o.label}<span className="ml-1.5 opacity-65">{o.count}</span></Choice>)}
      {items.length > shown.length && <button type="button" className="px-2 text-label text-ink-2" onClick={() => setAll(true)}>{items.length - shown.length} más</button>}
    </Field>
  );
}

/** Elige entre lo que ya llegó: no vuelve a buscar. Cada opción dice cuántas quedarían. */
function Sheet({ onDone }: { onDone: () => void }) {
  const results = useExplore((s) => s.results);
  const by = useUi((s) => s.sift);
  const place = useUi((s) => s.resultPlace);
  const cache = useLibrary((s) => s.artistCountry);
  const asked = useAsked();
  const heard = useHeard();
  const cityOf = useCityOf(results);
  const left = useOrder().length;
  const { styles, decades, sure, fresh, places } = useMemo(() => {
    const context = { asked, heard };
    const kept = sift(results, by, context);
    const rows = placesOf(results, cityOf, cache).map((p) => ({ value: p.id, label: p.name, count: tracksIn(kept, p.id, cityOf, cache, true).length }));
    const loose = tracksIn(kept, UNPLACED, cityOf, cache, true).length;
    const places: Option[] = [...rows, { value: UNPLACED, label: 'Sin lugar', count: loose }].filter((o) => o.count || o.value === place);
    return { ...options(tracksIn(results, place, cityOf, cache), by, context), places };
  }, [results, by, place, cache, asked, heard, cityOf]);
  const set = useUi.getState().setSift;
  const total = tracksIn(results, place, cityOf, cache).length;
  return (
    <div className="phone-sheet">
      <Options label="De dónde" items={places} value={place ?? ''} onPick={(id) => useUi.getState().setResultPlace(id || null)} />
      <Options label="Estilo" items={styles} value={by.style} onPick={(style) => set({ style })} />
      <Options label="Década" items={decades} value={by.decade} onPick={(decade) => set({ decade })} />
      {(by.sure || by.fresh || (sure > 0 && sure < total) || (fresh > 0 && fresh < total)) && (
        <Field label="Solo">
          {(by.sure || (sure > 0 && sure < total)) && <Choice on={by.sure} onClick={() => set({ sure: !by.sure })}>Con fuente que lo confirma<span className="ml-1.5 opacity-65">{sure}</span></Choice>}
          {(by.fresh || (fresh > 0 && fresh < total)) && <Choice on={by.fresh} onClick={() => set({ fresh: !by.fresh })}>Las que no he escuchado<span className="ml-1.5 opacity-65">{fresh}</span></Choice>}
        </Field>
      )}
      <div className="phone-sheet-end">
        {(siftCount(by) > 0 || place) && <button type="button" onClick={() => { set(NO_SIFT); useUi.getState().setResultPlace(null); }}>Quitar filtros</button>}
        <Button variant="primary" size="lg" className="flex-1" onClick={onDone}>Ver {plural(left, 'canción', 'canciones')}</Button>
      </div>
    </div>
  );
}
