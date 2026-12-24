import { cityName } from '@shared/cities';
import { leadArtist, titleKey } from '@shared/trackMatch';
import { isCheckable, type Conditions } from '@shared/conditions';
import type { Evidence, EvidenceSource, Track } from '@shared/types';
import { regionById } from '@shared/regions';
import { countryByCode } from '@/data/countries';
import { formatAudience, formatViews } from './format';
import type { ExploreNote } from './exploreRun';

/**
 * Cuánto se puede confiar en que una canción cumple lo pedido, y por qué. Solo cuenta lo que se
 * pidió: si nadie habló de años, que falte el año no es una duda. La palabra de la IA nunca vale
 * como comprobación, aunque diga estar segura, ni que la canción exista en YouTube Music.
 */
export type TrustState = 'ok' | 'said' | 'missing' | /** Se sabe, pero no demuestra que cumpla nada. */ 'info';

export interface TrustCheck {
  what: 'Petición' | 'Nombre' | 'Origen' | 'Género' | 'Año' | 'Popularidad' | 'Sonido' | 'Apreciación' | 'Grabación';
  state: TrustState;
  /** «Edimburgo, Escocia, Wikidata». */
  detail: string;
}

export interface Trust {
  /** `checked`: todo lo pedido consta en un catálogo. `partial`: algo lo dice solo tu IA. `open`: falta un dato pedido. `plain`: no se pidió nada que una fuente pueda comprobar. `yours`: la agregaste tú. `strong`: ninguna fuente lo afirma entero, pero varias señales coinciden. `maybe`: una sola señal. */
  level: 'checked' | 'partial' | 'open' | 'plain' | 'yours' | 'strong' | 'maybe';
  checks: TrustCheck[];
  /** Lo que falta, en una línea («Falta confirmar el origen»). Vacío si no falta nada. */
  gap: string;
  /** Qué la une a una búsqueda por tema, en una línea. */
  reason?: string;
  /** Falta un dato pedido, o solo lo dice tu IA: no entra en la lista por sí sola. */
  short?: boolean;
}

const CATALOG = { musicbrainz: 'MusicBrainz', wikidata: 'Wikidata', wikipedia: 'Wikipedia', bandcamp: 'según su página de Bandcamp', discogs: 'según sus primeros discos en Discogs', youtube: 'según su ficha de YouTube Music' } as const;

export type Asked = Partial<Pick<ExploreNote, 'strictCountries' | 'strictRegion' | 'strictGenres' | 'strictPeriod' | 'styleFrom' | 'strictPremise' | 'strictName' | 'subjective'>> & { popularity?: string; conditions?: Conditions };

export function trackTrust(t: Track, asked: Asked = {}): Trust {
  const checks: TrustCheck[] = [];
  const wanted = new Set<TrustCheck['what']>();
  const byAi = t.origin === 'ai' || t.aboutSource === 'ai';

  if (asked.strictCountries?.length || asked.strictRegion) wanted.add('Origen');
  if (asked.strictGenres?.length) wanted.add('Género');
  if (asked.strictPeriod) wanted.add('Año');
  if (asked.popularity && asked.popularity !== 'any') wanted.add('Popularidad');

  if (asked.strictPremise) {
    wanted.add('Petición');
    const e = t.evidence;
    checks.push(e?.status === 'verified' && !e.auto
      ? { what: 'Petición', state: 'ok', detail: e.claim }
      : t.match ? { what: 'Petición', state: 'said', detail: t.match.why.join('; ') }
      : { what: 'Petición', state: 'missing', detail: `ninguna fuente demuestra que cumpla «${asked.strictPremise}»` });
  }
  if (asked.strictName) {
    wanted.add('Nombre');
    checks.push(isNamed(t, asked.strictName)
      ? { what: 'Nombre', state: 'ok', detail: asked.strictName.artist ? `es de ${t.artist}, a quien buscaste` : 'se llama como lo que buscaste' }
      : { what: 'Nombre', state: 'missing', detail: `no es de ${asked.strictName.artist ?? 'ese título'}` });
  }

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

  // Cómo suena: lo que consta de su formación, sus créditos, su duración o su tempo.
  if (isCheckable(asked.conditions)) {
    wanted.add('Sonido');
    const s = t.sound;
    checks.push({ what: 'Sonido', state: s?.state === 'ok' ? 'ok' : s?.state === 'said' ? 'said' : 'missing', detail: s?.says ?? 'no consta cómo suena' });
  }

  // El ánimo o el momento son una opinión: se dicen, pero no se dan por comprobados.
  if (asked.subjective?.length) checks.push({ what: 'Apreciación', state: 'info', detail: `${asked.subjective.join(' y ')}: es una apreciación, ninguna fuente lo comprueba` });
  checks.push(t.kind === 'video'
    ? { what: 'Grabación', state: 'info', detail: 'vídeo de YouTube, fuera del catálogo de canciones' }
    : { what: 'Grabación', state: 'info', detail: t.album ? `en el disco «${t.album}», en YouTube Music` : 'en el catálogo de YouTube Music' });

  const relevant = checks.filter((c) => wanted.has(c.what));
  // Sin nada que comprobar, lo único dudoso es una propuesta de la IA de la que ni ella está segura.
  const unsure = t.origin === 'ai' && t.certainty === 'media' && !t.countrySource && !t.genreSource;
  const missing = relevant.filter((c) => c.state === 'missing');
  const level = missing.length ? 'open' : relevant.some((c) => c.state === 'said') || unsure ? 'partial' : wanted.size && !asked.subjective?.length ? 'checked' : 'plain';
  const names = { Origen: 'el origen', Género: asked.styleFrom ? `que el estilo sea de ${asked.styleFrom}` : 'el género', Año: 'el año', Popularidad: 'las reproducciones', Petición: 'que cumpla lo pedido', Nombre: 'que sea lo que buscaste', Sonido: 'cómo suena', Apreciación: '', Grabación: '' } as const;
  const list = (items: TrustCheck[]) => new Intl.ListFormat('es').format(items.map((c) => names[c.what]));
  const said = relevant.filter((c) => c.state === 'said');
  if (t.kept) return { level: 'yours', checks, gap: '' };
  // Un parecido o una fuente sobre el tema no dicen cómo suena: si eso falta, se avisa igual.
  const sound = relevant.find((c) => c.what === 'Sonido' && c.state !== 'ok');
  if (sound && (t.match || asked.strictPremise)) return { level: sound.state === 'said' ? 'partial' : 'open', checks, gap: SOUND_GAP, reason: t.match?.why[0] ?? t.evidence?.claim, short: true };
  if (t.match?.near) return { level: t.match.tier, checks, gap: '', reason: t.match.why[0], short: true };
  if (asked.strictPremise && t.evidence?.status === 'verified') return { level: missing.length ? 'open' : 'checked', checks, gap: missing.length ? `Falta confirmar ${list(missing)}` : '', reason: t.evidence.claim, ...(missing.length ? { short: true } : {}) };
  if (asked.strictPremise && t.match) return { level: t.match.tier, checks, gap: '', reason: t.match.why[0], short: true };
  const gap = sound && relevant.every((c) => c === sound || c.state === 'ok') ? SOUND_GAP : missing.length ? `Falta confirmar ${list(missing)}` : said.length ? `Solo tu IA indica ${list(said)}` : unsure ? 'Tu IA no está segura de esta' : '';
  return { level, checks, gap, ...(relevant.some((c) => c.state !== 'ok') ? { short: true } : {}) };
}

const SOUND_GAP = 'Falta una fuente que confirme cómo suenan';

/** Lo que pidió la búsqueda de esta nota. */
export const askedOf = (note: ExploreNote | null, popularity: string): Asked => ({ ...note, popularity: note?.list ? 'any' : popularity });

/** ¿Es del artista buscado, o la canción que se llama así? */
export function isNamed(t: Pick<Track, 'artist' | 'title'>, name: { artist?: string; title?: string }): boolean {
  return Boolean((name.artist && t.artist.split(/,| & | y | feat\.? | ft\.? /i).some((a) => leadArtist(name.artist!, a.trim()))) || (name.title && titleKey(t.title) === titleKey(name.title)));
}

/** Le falta un dato, pero otro sí consta (o lo dice tu IA): se ofrece por confirmar. Sin ninguno, es solo una coincidencia de palabras. */
export function plausible(t: Track, asked: Asked): boolean {
  const wanted: Array<TrustCheck['what']> = [...(asked.strictCountries?.length || asked.strictRegion ? ['Origen' as const] : []), ...(asked.strictGenres?.length ? ['Género' as const] : []), ...(asked.strictPeriod ? ['Año' as const] : [])];
  const facts = trackTrust(t, asked).checks.filter((c) => wanted.includes(c.what));
  return !facts.length || facts.some((c) => c.state === 'ok' || c.state === 'said');
}

/** Separa lo que demuestra cumplir lo pedido de lo que aún no. Lo que agregó la persona se queda. */
export function proven(tracks: Track[], asked: Asked): { kept: Track[]; short: Track[] } {
  const kept: Track[] = [];
  const short: Track[] = [];
  for (const t of tracks) (trackTrust(t, asked).short ? short : kept).push(t);
  return { kept, short };
}

const FIND = { musicbrainz: 'https://musicbrainz.org/search?type=artist&query=', wikidata: 'https://www.wikidata.org/w/index.php?search=', wikipedia: 'https://es.wikipedia.org/w/index.php?search=', discogs: 'https://www.discogs.com/search/?type=artist&q=', bandcamp: 'https://bandcamp.com/search?item_type=b&q=', youtube: 'https://music.youtube.com/search?q=' } as const;
const SITE = { musicbrainz: 'MusicBrainz', wikidata: 'Wikidata', wikipedia: 'Wikipedia', discogs: 'Discogs', bandcamp: 'Bandcamp', youtube: 'YouTube Music' } as const;
const list = (items: string[]) => new Intl.ListFormat('es').format(items);

/** La razón de una canción cuando lo pedido lo comprueban los catálogos (origen, estilo, época). */
export function catalogEvidence(t: Track, asked: Asked, request: string, now = Date.now()): Evidence {
  const trust = trackTrust(t, asked);
  const wanted: Partial<Record<TrustCheck['what'], boolean>> = {
    Nombre: Boolean(asked.strictName), Origen: Boolean(asked.strictCountries?.length || asked.strictRegion), Género: Boolean(asked.strictGenres?.length),
    Año: Boolean(asked.strictPeriod), Popularidad: Boolean(asked.popularity && asked.popularity !== 'any'), Petición: Boolean(asked.strictPremise), Sonido: isCheckable(asked.conditions),
  };
  const sure = trust.checks.filter((c) => wanted[c.what] && c.state === 'ok');
  const artist = t.artist.split(',')[0].trim();
  const sources: EvidenceSource[] = [];
  const cite = (from: keyof typeof SITE | 'ai' | undefined, says: string) => {
    if (!from || from === 'ai') return;
    const exact = t.aboutSource === from && t.aboutUrl;
    const url = exact || (from === 'youtube' && t.artistId ? `https://music.youtube.com/channel/${t.artistId}` : `${FIND[from]}${encodeURIComponent(artist)}`);
    const same = sources.find((s) => s.url === url);
    if (same) same.says += `; ${says}`;
    else sources.push({ label: `${artist}, en ${SITE[from]}`, url, says, ...(exact && t.about ? { quote: t.about } : {}) });
  };
  if (t.countryCode && !t.countryUnchecked) cite(t.countrySource, `Es de ${[cityName(t.city), countryByCode(t.countryCode)?.name].filter(Boolean).join(', ')}`);
  if (asked.strictGenres?.length) cite(t.genreSource, `Hace ${asked.strictGenres[0]}`);
  if ((wanted.Año || wanted.Popularidad) && t.videoId) sources.push({ label: 'La grabación, en YouTube Music', url: `https://music.youtube.com/watch?v=${t.videoId}`, says: [wanted.Año && t.year && !t.estimatedYear && `Año ${t.year}`, wanted.Popularidad && t.views !== undefined && `${formatViews(t.views)} reproducciones`].filter(Boolean).join('; ') || 'Es la grabación encontrada' });
  if (wanted.Sonido && t.sound?.url) sources.push({ label: t.sound.source === 'wikipedia' ? `${artist}, en Wikipedia` : t.sound.source === 'deezer' ? `«${t.title}», en Deezer` : `${artist}, en MusicBrainz`, url: t.sound.url, says: t.sound.says, ...(t.sound.quote ? { quote: t.sound.quote } : {}) });
  const names: Partial<Record<TrustCheck['what'], string>> = { Sonido: 'cómo suena', Nombre: 'el nombre buscado', Origen: 'el origen', Género: 'el estilo', Año: 'el año', Popularidad: 'la popularidad' };
  const how = t.note && !t.note.startsWith('Búsqueda') ? t.note : undefined;
  return {
    premise: request,
    claim: t.kept ? 'La agregaste tú'
      : sure.length ? `Consta ${list(sure.map((c) => names[c.what]!).filter(Boolean))}`
      : trust.short ? trust.gap
      : t.origin === 'ai' ? 'La propuso tu IA; no pediste nada que un catálogo pueda comprobar' : 'No pediste nada que un catálogo pueda comprobar',
    context: how,
    sources,
    match: { asked: { artist: t.artist, title: t.title }, found: { artist: t.artist, title: t.title, album: t.album }, kind: t.origin === 'ai' ? 'exact' : 'artist' },
    status: trust.level === 'checked' ? 'verified' : sure.length ? 'partial' : 'insufficient',
    auto: true,
    checkedAt: now,
  };
}

/** Cada canción de la lista se guarda con su razón y sus fuentes. No toca las que ya traen la suya. */
export function withEvidence(tracks: Track[], asked: Asked, request: string): Track[] {
  return tracks.map((t) => {
    if (t.evidence && !t.evidence.auto) return t;
    const next = catalogEvidence(t, asked, request);
    const same = t.evidence && JSON.stringify({ ...t.evidence, checkedAt: 0 }) === JSON.stringify({ ...next, checkedAt: 0 });
    return same ? t : { ...t, evidence: next };
  });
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
  // «Cueca» y «con toques de cueca» no son lo mismo: van en su propio grupo.
  const near = trusts ? all.filter((i) => trusts[i].level !== 'yours' && tracks[i].match?.near) : [];
  const strong = trusts ? all.filter((i) => trusts[i].level === 'strong' && !tracks[i].match?.near) : [];
  const maybe = trusts ? all.filter((i) => trusts[i].level === 'maybe' && !tracks[i].match?.near) : [];
  if (near.length && !strong.length && !maybe.length) return [
    { title: '', gap: '', items: sure },
    { ...doubtful, doubt: true },
    { title: `Con toques de ${tracks[near[0]].match!.near}`, gap: 'Cercanas al estilo', items: near },
    { title: 'Agregadas por ti', gap: '', items: yours },
  ].filter((g) => g.items.length);
  if (strong.length || maybe.length) return [
    { title: 'Con fuentes', gap: '', items: sure },
    { title: 'Muy afines', gap: 'Coinciden por varios caminos', items: strong },
    { title: 'Para explorar', gap: 'Una sola señal las une a lo que pediste', items: maybe },
    { ...doubtful, doubt: true },
    { title: 'Agregadas por ti', gap: '', items: yours },
  ].filter((g) => g.items.length);
  if (!open.length && !yours.length) return [{ title: '', gap: '', items: all }];
  return [
    ...(sure.length ? [{ title: '', gap: '', items: sure }] : []),
    ...(open.length ? [{ ...doubtful, doubt: true }] : []),
    ...(yours.length ? [{ title: 'Agregadas por ti', gap: '', items: yours }] : []),
  ];
}
