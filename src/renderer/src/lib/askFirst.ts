import { inferredPopularity } from '@shared/searchIntent';
import { EMPTY_CRITERIA, hasAnyFilter, mergeCriteria, type Criteria } from '@/lib/discovery';
import { interpret } from '@/lib/interpret';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';

export type AskField = 'count' | 'popularity' | 'place' | 'decade';

/** Una búsqueda lista para salir: en el teléfono se muestran antes sus filtros. */
export interface Asking {
  title: string;
  /** Lo que se escribió. Sin frase, hace falta algún filtro. */
  text?: string;
  /** Qué filtros le sirven. */
  fields: AskField[];
  go(): void;
  /** Deja los filtros como estaban. */
  undo(): void;
}

const onPhone = () => typeof document !== 'undefined' && Boolean(document.querySelector('[data-mobile]'));

/**
 * Toda búsqueda del teléfono pasa por aquí: con `patch` se adelanta lo que se va a pedir y se confirma antes de
 * salir. En el escritorio los filtros están a la vista y sale directo.
 */
export function askFirst(title: string, patch: Partial<Criteria>, options: { text?: string; fields?: AskField[]; go?: () => void } = {}): void {
  const store = useExplore.getState();
  const go = options.go ?? (() => void useExplore.getState().run());
  if (!onPhone()) {
    useUi.getState().setView('explore');
    return options.go ? go() : void store.run(patch);
  }
  const before = { criteria: store.criteria, popularityPinned: store.popularityPinned };
  store.setCriteria(patch);
  useUi.setState({
    asking: {
      title, text: options.text, fields: options.fields ?? ['count', 'popularity', 'place', 'decade'],
      go: () => {
        useUi.setState({ asking: null, panel: null });
        useUi.getState().setView('explore');
        go();
      },
      undo: () => {
        useExplore.setState(before);
        useUi.setState({ asking: null });
      },
    },
  });
}

/** Lo que cambia al escribir una frase: su popularidad y, si nombra otro país («rock chileno»), fuera el lugar y la escena de antes. */
export function phrasePatch(text: string): Partial<Criteria> {
  const store = useExplore.getState();
  const patch: Partial<Criteria> = { text };
  if (!store.popularityPinned) patch.popularity = inferredPopularity(text.trim());
  const places = text ? interpret(text).places : [];
  if (places.length && store.criteria.countryCode && !places.includes(store.criteria.countryCode)) Object.assign(patch, { countryCode: '', scene: '' });
  return patch;
}

/** Una búsqueda escrita. En el escritorio, sin frase ni filtros, sorprende. */
export function askPhrase(text: string): void {
  const patch = phrasePatch(text);
  if (!onPhone() && !hasAnyFilter(mergeCriteria(useExplore.getState().criteria, patch))) return askSurprise();
  askFirst(text, patch, { text });
}

/** Una búsqueda guardada, con sus propios filtros y ninguno más. */
export const askAgain = (title: string, criteria: Partial<Criteria>): void => askFirst(title, { ...EMPTY_CRITERIA, area: undefined, ...criteria }, { text: criteria.text ?? '' });

/** La música de un lugar. */
export const askPlace = (title: string, patch: Partial<Criteria>): void => askFirst(title, { text: '', scene: '', decade: '', ...loose(), ...patch }, { fields: ['count', 'popularity', 'place', 'decade'] });

/** Las que no llevan frase usan la popularidad solo si se eligió. */
function loose(): Partial<Criteria> {
  return useExplore.getState().popularityPinned ? {} : { popularity: 'any' };
}
export const askSurprise = (options?: { keepPlace?: boolean }): void => {
  const keepPlace = options?.keepPlace ?? false;
  const store = useExplore.getState();
  // Llamadas globales sorprenden por el mundo; solo se conserva el lugar si el usuario lo pidió explícitamente.
  if (!keepPlace && (store.criteria.countryCode || store.criteria.area || store.criteria.scene)) {
    store.setCriteria({ countryCode: '', scene: '', area: undefined });
  }
  useUi.setState({ asking: null, panel: null });
  useUi.getState().setView('explore');
  void useExplore.getState().surprise();
};
export const askMadness = (flavor?: 'balanced' | 'wild' | 'rarities'): void => {
  useUi.setState({ asking: null, panel: null });
  useUi.getState().setView('explore');
  void useExplore.getState().madness(flavor);
};
export const askNew = (countryCode?: string): void => askFirst('Un país nuevo', loose(), { fields: ['count', 'popularity'], go: () => void useExplore.getState().discoverNew(countryCode) });
export const askForYou = (): void => askFirst('Para mí', {}, { fields: ['count'], go: () => void useExplore.getState().forYou() });
