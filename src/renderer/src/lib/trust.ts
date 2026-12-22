import { cityName } from '@shared/cities';
import type { Track } from '@shared/types';
import { regionById } from '@shared/regions';
import { countryByCode } from '@/data/countries';
import { formatAudience, formatViews } from './format';
import type { ExploreNote } from './exploreRun';

/**
 * Cuánto se puede confiar en que una canción cumple lo pedido, y por qué. Solo cuenta lo que se
 * pidió: si nadie habló de años, que falte el año no es una duda. La palabra de la IA nunca vale
 * como comprobación, aunque diga estar segura.
 */
export type TrustState = 'ok' | 'said' | 'missing';

export interface TrustCheck {
  what: 'Origen' | 'Género' | 'Año' | 'Popularidad' | 'Canción';
  state: TrustState;
  /** «Edimburgo, Escocia, Wikidata». */
  detail: string;
}

export interface Trust {
  /** `checked`: todo lo pedido consta en un catálogo. `partial`: algo lo dice solo tu IA. `open`: falta un dato pedido. `yours`: la agregaste tú. */
  level: 'checked' | 'partial' | 'open' | 'yours';
  checks: TrustCheck[];
  /** Lo que falta, en una línea («Falta confirmar el origen»). Vacío si no falta nada. */
  gap: string;
}

const CATALOG = { musicbrainz: 'MusicBrainz', wikidata: 'Wikidata', wikipedia: 'Wikipedia', bandcamp: 'según su página de Bandcamp', discogs: 'según sus primeros discos en Discogs', youtube: 'según su ficha de YouTube Music' } as const;

export type Asked = Pick<ExploreNote, 'strictCountries' | 'strictRegion' | 'strictGenres' | 'strictPeriod' | 'styleFrom'> & { popularity?: string };

export function trackTrust(t: Track, asked: Asked = {}): Trust {
  const checks: TrustCheck[] = [];
  const wanted = new Set<TrustCheck['what']>();
  const byAi = t.origin === 'ai' || t.aboutSource === 'ai';

  if (asked.strictCountries?.length || asked.strictRegion) wanted.add('Origen');
  if (asked.strictGenres?.length) wanted.add('Género');
  if (asked.strictPeriod) wanted.add('Año');
  if (asked.popularity && asked.popularity !== 'any') wanted.add('Popularidad');

  const code = t.countryCode ?? t.countryHint;
  const region = regionById(asked.strictRegion);
  const place = [cityName(t.city), (!t.countryUnchecked && region?.label) || countryByCode(code)?.name].filter((p, i, all) => p && all.indexOf(p) === i).join(', ');
  if (t.countryCode && !t.countryUnchecked) {
    checks.push({ what: 'Origen', state: t.countrySource ? 'ok' : 'said', detail: [place, t.countrySource ? CATALOG[t.countrySource] : byAi ? 'según tu IA' : 'sin catálogo que lo confirme'].join(', ') });
  } else if (wanted.has('Origen')) {
    checks.push(byAi && place
      ? { what: 'Origen', state: 'said', detail: `${place}, según tu IA` }
      : { what: 'Origen', state: 'missing', detail: t.nameShared ? 'hay varios artistas con ese nombre y no consta cuál es' : 'sin confirmar en los catálogos' });
  }

  const genre = t.about?.match(/ de ([^·]+)/)?.[1]?.trim() ?? t.style;
  // «Cueca chilena» de un boliviano: que haga cuecas no dice que esta sea la chilena. Lo dice el título, si acaso.
  if (t.titleSays && (!asked.styleFrom || t.titleSays === 'origin')) checks.push({ what: 'Género', state: 'ok', detail: t.titleSays === 'origin' ? 'el título o el disco dicen el estilo y de dónde es' : 'lo dicen el título o el disco' });
  else if (asked.styleFrom && !(byAi && t.style)) checks.push({ what: 'Género', state: 'missing', detail: [genre, `no consta que sea la variante de ${asked.styleFrom}`].filter(Boolean).join(', ') });
  else if (t.genreSource && t.genreSource !== 'ai' && !asked.styleFrom) checks.push({ what: 'Género', state: 'ok', detail: [genre, CATALOG[t.genreSource]].filter(Boolean).join(', ') });
  else if (wanted.has('Género')) {
    checks.push(byAi && t.style
      ? { what: 'Género', state: 'said', detail: `${t.style}, según tu IA` }
      : { what: 'Género', state: 'missing', detail: 'los catálogos no dicen qué estilo hace' });
  }

  if (t.year) checks.push({ what: 'Año', state: t.estimatedYear ? 'said' : 'ok', detail: t.estimatedYear ? `${t.year}, según tu IA` : t.year });
  else if (wanted.has('Año')) checks.push({ what: 'Año', state: 'missing', detail: 'no consta cuándo se publicó' });

  const crowd = t.audience && `el artista tiene ${formatAudience(t.audience)} en YouTube Music`;
  if (t.views !== undefined || crowd) checks.push({ what: 'Popularidad', state: 'ok', detail: [t.views !== undefined && `${formatViews(t.views)} reproducciones en YouTube`, crowd].filter(Boolean).join('; ') });
  else if (wanted.has('Popularidad') || t.popularityUnchecked) checks.push({ what: 'Popularidad', state: 'missing', detail: 'YouTube no da la cifra' });

  checks.push(t.kind === 'video'
    ? { what: 'Canción', state: 'said', detail: 'vídeo de YouTube, fuera del catálogo de canciones' }
    : { what: 'Canción', state: 'ok', detail: t.album ? `en el disco «${t.album}», en YouTube Music` : 'en el catálogo de YouTube Music' });

  const relevant = checks.filter((c) => wanted.has(c.what));
  // Sin nada que comprobar, lo único dudoso es una propuesta de la IA de la que ni ella está segura.
  const unsure = t.origin === 'ai' && t.certainty === 'media' && !t.countrySource && !t.genreSource;
  const missing = relevant.filter((c) => c.state === 'missing');
  const level = missing.length ? 'open' : relevant.some((c) => c.state === 'said') || unsure ? 'partial' : 'checked';
  const names = { Origen: 'el origen', Género: asked.styleFrom ? `que el estilo sea de ${asked.styleFrom}` : 'el género', Año: 'el año', Popularidad: 'las reproducciones', Canción: 'la canción' } as const;
  const list = (items: TrustCheck[]) => new Intl.ListFormat('es').format(items.map((c) => names[c.what]));
  const said = relevant.filter((c) => c.state === 'said');
  if (t.kept) return { level: 'yours', checks, gap: '' };
  const gap = missing.length ? `Falta confirmar ${list(missing)}` : said.length ? `Solo tu IA indica ${list(said)}` : unsure ? 'Tu IA no está segura de esta' : '';
  return { level, checks, gap };
}

export interface TrustGroup {
  title: string;
  gap: string;
  items: number[];
  doubt?: boolean;
}

/** Primero lo comprobado, luego lo que falta por confirmar y lo que agregaste tú; dentro de cada grupo manda el orden de la lista. */
export function byTrust(tracks: Track[], asked: Asked | undefined, trusts = asked ? tracks.map((t) => trackTrust(t, asked)) : null): TrustGroup[] {
  const all = tracks.map((_, i) => i);
  const yours = trusts ? all.filter((i) => trusts[i].level === 'yours') : [];
  const open = trusts ? all.filter((i) => trusts[i].level === 'partial' || trusts[i].level === 'open') : [];
  const sure = trusts ? all.filter((i) => trusts[i].level === 'checked') : all;
  // Si a todas les falta lo mismo, se dice una vez en el encabezado y no fila por fila.
  const gaps = new Set(open.map((i) => trusts![i].gap));
  const doubtful = { title: 'Por confirmar', gap: gaps.size === 1 ? [...gaps][0] : '', items: open };
  if (!open.length && !yours.length) return [{ title: '', gap: '', items: all }];
  return [
    ...(sure.length ? [{ title: '', gap: '', items: sure }] : []),
    ...(open.length ? [{ ...doubtful, doubt: true }] : []),
    ...(yours.length ? [{ title: 'Agregadas por ti', gap: '', items: yours }] : []),
  ];
}
