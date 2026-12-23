import { placeScope } from './placeFilter';
import { emergingYears, searchIntent, type Years } from '@shared/searchIntent';
import { normalize } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import type { Criteria } from './discovery';
import { interpret, type Interpretation } from './interpret';

/**
 * Palabras de período abierto que pueden quedar en `interp.rest` porque no son géneros, países ni
 * verbos generales. Se limpian aquí (y en `interpret.ts`) para no confundir una escena con un nombre.
 */
const TEMPORAL_NOISE = new Set([
  'adelante', 'partir', 'despues', 'posterior', 'posteriores', 'antes', 'ultimos', 'ultimas',
  'reciente', 'recientes', 'post', 'pre', 'from', 'on', 'onwards', 'onward', 'after', 'before',
  'until', 'last', 'few', 'recent',
]);

export function cleanTemporalRest(rest: string[]): string[] {
  return rest.filter((w) => !TEMPORAL_NOISE.has(normalize(w)));
}

export interface ScenePlan {
  /** País explícito en la frase o seleccionado en el mapa (nunca inferido por idioma o instrumento). */
  countryCode?: string;
  placeName?: string;
  /** Género principal reconocido. */
  genre?: string;
  /** Etiquetas de género del intérprete para verificar en MusicBrainz. */
  genres: string[];
  released?: Years;
  /** El período es una década, no años escritos: vale una canción sin año si su artista estaba activo. */
  undatedOk?: boolean;
  formed?: Years;
  emerging: boolean;
  bands: boolean;
  formation: boolean;
  /** Wikipedia W2-2 requiere país y género. */
  canUseWiki: boolean;
  /** Investigación web W2-4 requiere al menos país o género. */
  canUseAiWeb: boolean;
  /** El lugar son varios países: no hay una escena que recorrer artista por artista. */
  several?: boolean;
  /** Clave normalizada para la caché de escena. */
  key: string;
}

/**
 * Decide si una exploración corresponde a una «escena» (artistas primero) según las reglas de Astra:
 * - País explícito o seleccionado + género reconocido, o escena del mapa con género identificable.
 * - O intención `emerging`, `bands` o `formation` con al menos país o género.
 * Excluye nombres propios, semejanzas, regiones sin categoría propia, actividades/ánimos sueltos y
 * consultas libres con residuos no temporales.
 */
export function sceneIntent(
  criteria: Criteria,
  interp: Interpretation | null,
  options: { novelty?: boolean; surprise?: boolean } = {},
): ScenePlan | null {
  if (options.novelty || options.surprise) return null;
  if (interp?.free || interp?.region) return null;
  if (interp && cleanTemporalRest(interp.rest).length > 0) return null;

  const text = criteria.text.trim();
  const intent = interp?.intent ?? (text ? searchIntent(text) : { emerging: false, bands: false, formation: false, released: undefined, formed: undefined });

  // Nunca usar países inferidos por idioma o instrumento: solo selección explícita o `interp.places`.
  const scope = placeScope(criteria, interp);
  const placeCode = !scope.several && scope.strict.length === 1 ? scope.strict[0] : '';
  const countryCode = placeCode ? placeCode.toUpperCase() : undefined;
  const placeName = countryCode ? countryByCode(countryCode)?.name : undefined;

  // Elegir una escena del atlas equivale a pedir su género, aunque no se haya escrito nada.
  const selectedScene = countryCode
    ? SCENES[countryCode]?.find((s) => normalize(s.label) === normalize(criteria.scene))
    : undefined;
  const textGenres = interp?.genres ?? [];
  const genres = textGenres.length
    ? textGenres
    : selectedScene ? (selectedScene.tags.length ? selectedScene.tags : [selectedScene.label]) : [];
  const genre = textGenres.length ? textGenres[0] : selectedScene?.label ?? genres[0];

  const hasSceneAnchor = Boolean(intent.emerging || intent.bands || intent.formation);
  const countryAndGenre = Boolean(countryCode && genre);
  // «Cumbia» a secas: el estilo se exige igual, aunque no haya un lugar que recorrer.
  const genreOnly = Boolean(genre && !countryCode && !scope.several && textGenres.length && !hasSceneAnchor);
  const hasLifestyleOnly = Boolean(interp?.activity || interp?.mood) && !hasSceneAnchor && !countryAndGenre && !genreOnly;
  if (hasLifestyleOnly) return null;

  // «Cueca de países que no son Chile»: el estilo se exige igual, aunque el lugar sean muchos países.
  if (!(genreOnly || countryAndGenre || (scope.several && genre) || (hasSceneAnchor && (countryCode || genre || scope.several)))) return null;

  const sceneDecade = !text && selectedScene ? interpret(selectedScene.label).decade ?? interpret(selectedScene.query).decade : undefined;
  const selected = Number(criteria.decade || interp?.decade || sceneDecade);
  const decadeYears = selected ? { from: selected, to: selected + 9 } : undefined;
  const formation = Boolean(intent.formation || intent.formed);
  const released = intent.released ?? (formation ? undefined : decadeYears);
  const formed = intent.formed ?? (formation ? decadeYears : undefined) ?? (intent.emerging ? emergingYears(released ?? intent.formed) : undefined);

  const key = JSON.stringify([
    countryCode ?? (scope.several ? scope.label : ''),
    normalize(genre ?? ''),
    genres.map(normalize),
    released ? `${released.from}-${released.to}` : '',
    formed ? `${formed.from}-${formed.to}` : '',
    intent.emerging ? 1 : 0,
    intent.bands ? 1 : 0,
    formation ? 1 : 0,
  ]);

  return {
    countryCode,
    placeName,
    genre,
    genres,
    released,
    undatedOk: Boolean(released) && !intent.released,
    formed,
    emerging: Boolean(intent.emerging),
    bands: Boolean(intent.bands),
    formation,
    canUseWiki: Boolean(countryCode && genre),
    canUseAiWeb: !scope.several && Boolean(countryCode || genre),
    several: scope.several || genreOnly || undefined,
    key,
  };
}
