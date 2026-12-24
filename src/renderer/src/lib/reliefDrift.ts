import { RELIEF_CATEGORIES, type ReliefKind } from '@/data/relief';

/** Selección geográfica por tipo de relieve (islas, desiertos, puertos, montañas o selvas). */

/** Códigos ISO2 asociados a una categoría de relieve. */
export function countriesForRelief(kind: ReliefKind): string[] {
  return [...RELIEF_CATEGORIES[kind].countries];
}
