import { hasAnyFilter } from '@/lib/discovery';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';
import { FilterFields, clearFilters, useFiltersOn } from '../Search';
import { Button, Modal } from '../ui';

/** Antes de salir a buscar: lo que se va a pedir y con qué filtros. Cerrarla deja todo como estaba. */
export function AskSheet() {
  const asking = useUi((s) => s.asking);
  const ready = useExplore((s) => asking?.text === undefined || hasAnyFilter(s.criteria));
  const active = useFiltersOn();
  const change = useExplore((s) => s.setCriteria);
  const title = asking?.title.trim();
  return (
    <Modal open={Boolean(asking)} onClose={() => asking?.undo()} title={title ? title[0].toUpperCase() + title.slice(1) : 'Buscar con filtros'}>
      {asking && (
        <div className="phone-sheet">
          <FilterFields text={asking.text ?? ''} only={asking.fields} change={change} />
          <div className="phone-sheet-end">
            {active > 0 && <button type="button" onClick={() => clearFilters(asking.text ?? '', change)}>Quitar filtros</button>}
            <Button variant="primary" size="lg" className="flex-1" disabled={!ready} onClick={() => asking.go()}>{asking.text === undefined && asking.fields.length < 4 ? 'Empezar' : 'Buscar'}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
