import { normalize } from './text';
import type { Years } from './searchIntent';

/**
 * El catálogo de discos de Discogs (volcado público, CC0) guardado en este equipo. Sirve para escarbar:
 * por estilo, país y época, con las canciones cuyo vídeo de YouTube figura en la ficha del disco.
 * Lo genera scripts/build-discogs.mjs. Solo existe en el escritorio, y solo si se ha creado.
 */
export interface CrateQuery {
  countryCode?: string;
  /** Con varios países permitidos; si no hay ninguno, vale todo el mundo. */
  countries?: string[];
  /** El primero que Discogs conozca. Si no conoce ninguno, no hay resultados. */
  tags?: string[];
  years?: Years;
  /** Admite también los discos cuyo país del artista es solo probable. */
  guesses?: boolean;
  limit?: number;
}

export interface CrateSong {
  videoId: string;
  seconds: number;
  title: string;
}

export interface CrateDisc {
  id: number;
  artist: string;
  title: string;
  /** Año de la edición original. Falta si solo consta una reedición. */
  year?: number;
  label?: string;
  countryCode?: string;
  /** Discogs dice dónde se editó, no de dónde es el artista: aquí la deducción falla a menudo. */
  countryGuessed?: boolean;
  tags: string[];
  songs: CrateSong[];
}

/** Lo que consta de un artista: para saber desde cuándo publica y qué canciones ya existían. */
export interface CratePast {
  year: number;
  countryCode?: string;
  /** El disco y las canciones que se conocen de él. */
  titles: string[];
}

export interface CrateInfo {
  discs: number;
  /** Fecha del volcado (AAAA-MM-DD). */
  date: string;
}

export const crateTag = (name: string): string => normalize(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Estilos que Discogs escribe de otra manera. */
const OTHER_NAMES: Record<string, string> = {
  rap: 'hip hop', 'hip hop music': 'hip hop', 'r b': 'rhythm blues', rnb: 'rhythm blues', 'rhythm and blues': 'rhythm blues', electronica: 'electronic', 'electronic music': 'electronic',
  metal: 'heavy metal', psychedelic: 'psychedelic rock', psychedelia: 'psychedelic rock', 'rock and roll': 'rock roll', 'rock n roll': 'rock roll', 'surf rock': 'surf', 'surf music': 'surf',
  'progressive rock': 'prog rock', 'synthpop': 'synth pop', 'punk rock': 'punk', 'hardcore punk': 'hardcore', 'jazz fusion': 'fusion',
  'soul music': 'soul', 'funk music': 'funk', 'folk music': 'folk', andean: 'andean music',
  'experimental music': 'experimental', 'ambient music': 'ambient', 'dancehall music': 'dancehall', 'industrial music': 'industrial', 'classical music': 'classical', 'latin music': 'latin',
  'alternative': 'alternative rock', 'indie': 'indie rock', 'garage punk': 'garage rock', 'drum and bass': 'drum n bass', 'bossa nova': 'bossanova', bossa: 'bossanova',
};
export const crateTagNames = (name: string): string[] => {
  const key = crateTag(name);
  // Primero el nombre de Discogs: allí hay un «Bossa Nova» casi vacío junto al «Bossanova» de siempre.
  return [OTHER_NAMES[key], key].filter((v): v is string => Boolean(v));
};

const CODE = /^[A-Z]{2}$/;
const code = (v: unknown) => (typeof v === 'string' && CODE.test(v.toUpperCase()) ? v.toUpperCase() : undefined);

export function cleanCrateQuery(raw: unknown): CrateQuery {
  const q = (raw ?? {}) as Record<string, unknown>;
  const y = (q.years ?? {}) as Record<string, unknown>;
  const year = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 1850 && v <= 2100 ? v : undefined);
  const from = year(y.from);
  const to = year(y.to);
  return {
    countryCode: code(q.countryCode),
    countries: Array.isArray(q.countries) ? q.countries.slice(0, 260).map(code).filter((c): c is string => Boolean(c)) : undefined,
    tags: Array.isArray(q.tags) ? q.tags.filter((t): t is string => typeof t === 'string').slice(0, 6).map((t) => t.slice(0, 60)) : undefined,
    years: from && to ? { from, to } : undefined,
    guesses: q.guesses === true,
    limit: typeof q.limit === 'number' ? Math.min(200, Math.max(1, Math.floor(q.limit) || 1)) : 60,
  };
}
