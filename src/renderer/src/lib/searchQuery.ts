import type { Conditions } from '@shared/conditions';
import { placeScope } from './placeFilter';
import type { Popularity } from '@shared/types';
import { normalize } from '@shared/text';
import type { Criteria } from './discovery';
import type { Interpretation } from './interpret';
import { cleanTemporalRest } from './sceneIntent';

/**
 * Una búsqueda en forma canónica (JSON): lo que se pidió, no cómo se escribió.
 * «rock chileno», «Rock de Chile» y «rock chileno » dan la misma consulta y comparten resultado.
 * La cantidad de canciones no forma parte de la consulta: una selección guardada de 20 sirve para pedir 10.
 */
export interface SearchQuery {
  /** Cambia cuando el motor busca de otra forma: lo guardado con la anterior se vuelve a armar. */
  v: 4;
  /** Frase normalizada, solo si lleva algo que los campos no recogen (un nombre, una región, una idea abierta). */
  text?: string;
  /** Lo elegido en el mapa. */
  map?: { country?: string; scene?: string; decade?: string };
  /** De dónde pueden ser los artistas, si son varios países: «+BO,PE» o «-CL». */
  area?: string;
  /** Países nombrados en la frase: la búsqueda es estricta con ellos. */
  places?: string[];
  /** Países que sugiere la frase sin exigirlos (idioma, instrumento, estilo). */
  countries?: string[];
  /** Región concreta de un país («scotland»). */
  region?: string;
  genres?: string[];
  tags?: string[];
  /** Todo lo demás que se entendió, como etiquetas (idioma, ánimo, actividad, «instrumental»…). */
  labels?: string[];
  decade?: string;
  /** Grabaciones publicadas en este intervalo («2024-2026»). */
  released?: string;
  /** Artistas formados en este intervalo. */
  formed?: string;
  emerging?: true;
  bands?: true;
  formation?: true;
  mood?: string;
  activity?: string;
  instruments?: string[];
  avoid?: string[];
  conditions?: Conditions;
  excludeArtists?: string[];
  popularity: Popularity;
}

const sorted = (values: Array<string | undefined> | undefined): string[] | undefined => {
  const list = [...new Set((values ?? []).map((v) => normalize(v ?? '')).filter(Boolean))].sort();
  return list.length ? list : undefined;
};
const codes = (values: string[] | undefined): string[] | undefined => {
  const list = [...new Set((values ?? []).map((v) => v.trim().toUpperCase()).filter(Boolean))].sort();
  return list.length ? list : undefined;
};
const span = (years?: { from: number; to: number }) => (years ? `${years.from}-${years.to}` : undefined);

/** ¿La frase tiene partes que solo el texto conserva? Entonces el texto forma parte de la consulta. */
export function needsLiteralText(interp: Interpretation): boolean {
  return Boolean(interp.free || interp.semantic || interp.open.length || (interp.region && !interp.regionId) || cleanTemporalRest(interp.rest).length > 0);
}

/** Convierte lo pedido (mapa + frase interpretada) en la consulta canónica. */
export function canonicalQuery(criteria: Criteria, interp: Interpretation | null): SearchQuery {
  const map = {
    country: criteria.countryCode.trim().toUpperCase() || undefined,
    scene: normalize(criteria.scene) || undefined,
    decade: criteria.decade || undefined,
  };
  const scope = placeScope(criteria, interp);
  const query: SearchQuery = {
    v: 4,
    text: interp && needsLiteralText(interp) ? normalize(interp.text) || undefined : undefined,
    map: map.country || map.scene || map.decade ? map : undefined,
    area: scope.filter && `${scope.filter.mode === 'only' ? '+' : '-'}${scope.filter.codes.join(',')}`,
    places: codes(interp?.places),
    countries: codes(interp?.countries),
    region: interp?.regionId,
    genres: sorted(interp?.genres),
    tags: sorted(interp?.tags),
    labels: sorted(interp?.chips),
    decade: interp?.decade,
    released: span(interp?.intent?.released),
    formed: span(interp?.intent?.formed),
    emerging: interp?.intent?.emerging || undefined,
    bands: interp?.intent?.bands || undefined,
    formation: interp?.intent?.formation || undefined,
    mood: interp?.mood,
    activity: interp?.activity,
    instruments: sorted(interp?.instruments),
    avoid: sorted(interp?.avoid),
    // Lo guardado antes de comprobar cómo suena cada canción no sirve: otra clave, otra búsqueda.
    conditions: interp?.conditions,
    excludeArtists: sorted(interp?.excludeArtists),
    popularity: criteria.popularity,
  };
  // Sin campos vacíos: la misma búsqueda da siempre el mismo JSON.
  return Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined)) as unknown as SearchQuery;
}

/** Clave estable de la consulta (el JSON mismo: legible y sin colisiones). */
export function searchKey(query: SearchQuery): string {
  return JSON.stringify(query);
}
