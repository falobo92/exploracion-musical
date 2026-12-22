import { REGIONS, regionById } from '@shared/regions';
import { normalize } from '@shared/text';
import { COUNTRIES, continentInfo, countryByCode } from '@/data/countries';
import { REGION_SCENES, SCENES } from '@/data/scenes';

/** Algo del mapa que coincide con lo escrito: un lugar que se abre o un estilo que se escucha. */
export interface FoundPlace {
  id: string;
  name: string;
  detail: string;
  style?: string;
}

const LANDS = COUNTRIES.filter((c) => c.continent !== 'AN');
const byName = (a: FoundPlace, b: FoundPlace) => a.name.localeCompare(b.name, 'es');

/** Países, regiones y estilos que empiezan por lo escrito. */
export function findPlaces(query: string, most = 6): FoundPlace[] {
  const q = normalize(query.trim());
  if (q.length < 2) return [];
  const starts = (text: string) => normalize(text).startsWith(q) || normalize(text).split(/[\s-]+/).some((word) => word.startsWith(q));
  const countries = LANDS.filter((c) => starts(c.name) || starts(c.nameEn)).map((c): FoundPlace => ({ id: c.code, name: c.name, detail: continentInfo(c.continent)!.label }));
  const regions = REGIONS.filter((r) => starts(r.label) || starts(r.en) || r.places.some((p) => normalize(p) === q) || (r.id === 'rapa-nui' && starts('Isla de Pascua'))).map((r): FoundPlace => ({ id: r.id, name: r.label, detail: countryByCode(r.country)!.name }));
  const styles = Object.entries(SCENES).flatMap(([code, list]) => list.filter((s) => starts(s.label)).map((s): FoundPlace => ({ id: code, name: s.label, style: s.label, detail: countryByCode(code)!.name })));
  const local = REGIONS.flatMap((r) => (REGION_SCENES[r.id] ?? []).filter(starts).map((style): FoundPlace => ({ id: r.id, name: style, style, detail: r.label })));
  // El taarab es de Zanzíbar antes que de Tanzania: si una región lo tiene, no se repite con su país.
  const owned = new Set(local.map((s) => `${regionById(s.id)!.country}|${s.name}`));
  return [...countries.sort(byName), ...regions.sort(byName), ...[...local, ...styles.filter((s) => !owned.has(`${s.id}|${s.name}`))].sort(byName)].slice(0, most);
}
