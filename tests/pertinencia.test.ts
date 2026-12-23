import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { Lead } from '@shared/aiTasks';
import { buildPrompt, parseDoubts, readLeads, sanitizeJob } from '@shared/aiTasks';
import type { Track } from '@shared/types';
import { cleanWikiQuery, type WikiDoc, type WikiLang } from '@shared/wikiPages';
import { readDoc, songsIn } from '@shared/wikiSongs';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { findByEvidence, forgetPages, foundIn, namedBy, type EvidenceOptions } from '@/lib/evidence';
import { interpret } from '@/lib/interpret';
import { categoryFits, premiseOf } from '@/lib/premise';
import { catalogEvidence, proven, trackTrust } from '@/lib/trust';

/**
 * Pertinencia: cada resultado debe cumplir la petición ENTERA. El buscador de estas pruebas devuelve siempre
 * todo lo que hay, bueno y malo: lo único que separa una cosa de otra es la comprobación.
 */
const doc = (title: string, text: string, lang: WikiLang = 'es'): WikiDoc => ({ title, lang, text, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` });
const cat = (...names: string[]) => names.map((n) => `[[Categoría:${n}]]`).join('\n');

const FILM = doc('Barrio austral', `'''''Barrio austral''''' es una [[película]] [[Chile|chilena]] de 2005 dirigida por Ana Soto.
== Banda sonora ==
* «Lluvia en el puerto» - [[Los Faroles]]
* «Volver al sur» - Marta Ríos
* «Nadie la grabó» - Grupo Perdido
${cat('Películas de Chile de 2005')}`);
/** Otro país. */
const FOREIGN = doc('Noche porteña', `'''''Noche porteña''''' es una película argentina de 1999.
== Banda sonora ==
* «Tango del andén» - Orquesta Río
${cat('Películas de Argentina de 1999')}`);
/** Transcurre en Chile, pero no es chilena. */
const SET_THERE = doc('Desert run', `'''''Desert run''''' es una película estadounidense de 2010.
== Banda sonora ==
* «Dust road» - The Riders
${cat('Películas de Estados Unidos', 'Películas ambientadas en Chile')}`);
/** Chilena, con «película» en el título, y sin película. */
const DECOY_SONG = doc('Mi vida es una película', `«'''Mi vida es una película'''» es una canción del grupo chileno [[Los Andenes]], publicada en 2001.
${cat('Canciones de Chile', 'Sencillos de 2001')}`);
const BANNED = doc('Canto del alba', `«'''Canto del alba'''» es una canción de la cantautora Marta Ríos, publicada en 1974. La canción fue prohibida por la dictadura militar ese mismo año.
${cat('Canciones de 1974')}`);
const NOT_BANNED = doc('Canto del día', `«'''Canto del día'''» es una canción de la cantautora Marta Ríos, publicada en 1975. La canción nunca fue prohibida por la dictadura militar.
${cat('Canciones de 1975')}`);
const WRITTEN_THEN = doc('Tarde gris', `«'''Tarde gris'''» es una canción de [[Los Faroles]]. Su disco siguiente fue grabado en Londres. El grupo volvió al país después de la dictadura.
${cat('Canciones de 1983')}`);
const ABOUT_RAIN = doc('Lluvia en el puerto', `«'''Lluvia en el puerto'''» es una canción de Los Faroles.
${cat('Canciones sobre la lluvia')}`);
/** La canta alguien que se llama así; no trata de eso. */
const BY_RAIN = doc('Corazones', `«'''Corazones'''» es una canción de la cantante [[Lluvia (cantante)|Lluvia]].
${cat('Canciones de Lluvia')}`);
const SOAP = doc('La casa del cerro', `'''''La casa del cerro''''' es una [[telenovela]] [[Chile|chilena]] de 1994.
== Música ==
* «Amor de verano» - Marta Ríos
${cat('Telenovelas de Chile')}`);
const BROTHERS = doc('Los Andenes', `'''Los Andenes''' es una banda chilena de rock formada en 1995 por los hermanos Pedro y Juan Vera en Talca.
${cat('Grupos de rock de Chile')}`);
const FRIENDS = doc('Los Faroles', `'''Los Faroles''' es una banda chilena de rock formada en 1980 por compañeros de colegio.
${cat('Grupos de rock de Chile')}`);
const CORPUS = [FILM, FOREIGN, SET_THERE, DECOY_SONG, BANNED, NOT_BANNED, WRITTEN_THEN, ABOUT_RAIN, BY_RAIN, SOAP, BROTHERS, FRIENDS];

const song = (artist: string, title: string, extra: Partial<Track> = {}): Track => ({ id: `yt:${artist}-${title}`, videoId: `${artist}-${title}`, artist, title, kind: 'song', durationSec: 200, ...extra });
const CATALOG = [
  song('Los Faroles', 'Lluvia en el puerto'), song('Marta Ríos', 'Volver al sur'), song('Orquesta Río', 'Tango del andén'), song('The Riders', 'Dust road'),
  song('Los Andenes', 'Mi vida es una película'), song('Marta Ríos', 'Canto del alba'), song('Marta Ríos', 'Canto del día'), song('Los Faroles', 'Tarde gris'),
  song('Lluvia', 'Corazones'), song('Marta Ríos', 'Amor de verano'), song('Tributo Austral', 'Volver al sur'),
];

function world(corpus = CORPUS, catalog = CATALOG) {
  const categories = [...new Set(corpus.flatMap((d) => [...d.text!.matchAll(/\[\[(Categoría:[^\]]+)\]\]/g)].map((m) => m[1])))];
  return {
    knowledge: {
      pages: vi.fn(async (q: { lang: WikiLang; namespace?: number; titles?: string[] }) => q.lang !== 'es' ? [] : q.namespace === 14 ? categories.map((title) => ({ title, lang: 'es' as const, url: '' })) : q.titles ? corpus.filter((d) => q.titles!.includes(d.title)) : corpus),
      summary: vi.fn(async () => null),
    },
    ytm: { search: vi.fn(async (_: string) => catalog) },
  } as unknown as AtlasBridge;
}
async function ask(text: string, bridge = world(), extra: Partial<EvidenceOptions> = {}) {
  forgetPages();
  const premise = premiseOf({ ...EMPTY_CRITERIA, text }, interpret(text));
  if (!premise) throw new Error(`«${text}» no pide nada que demostrar`);
  return findByEvidence({ bridge, premise, count: 20, popularity: 'any', ...extra });
}
const names = (tracks: Track[]) => tracks.map((t) => t.title).sort();

describe('cada resultado cumple la petición entera', () => {
  it.each([
    ['canciones de películas chilenas', ['Lluvia en el puerto', 'Volver al sur']],
    ['música de películas argentinas', ['Tango del andén']],
    ['canciones de teleseries chilenas', ['Amor de verano']],
    ['canciones prohibidas por la dictadura', ['Canto del alba']],
    ['canciones que hablen de la lluvia', ['Lluvia en el puerto']],
  ])('%s', async (text, expected) => {
    expect(names((await ask(text)).tracks)).toEqual(expected);
  });

  it('una condición sobre quien toca: «bandas formadas por hermanos»', async () => {
    const { tracks } = await ask('bandas formadas por hermanos');
    expect([...new Set(tracks.map((t) => t.artist))]).toEqual(['Los Andenes']);
    expect(tracks[0].evidence).toMatchObject({ match: { kind: 'artist' }, status: 'verified' });
  });

  it('cantar en un idioma se demuestra canción por canción, no por el artista', () => {
    expect(premiseOf({ ...EMPTY_CRITERIA, text: 'canciones en quechua' }, interpret('canciones en quechua'))).toMatchObject({ ofArtist: false });
  });

  it('lo que solo comparte palabras, país o artista no entra', async () => {
    const { tracks } = await ask('canciones de películas chilenas');
    for (const wrong of ['Mi vida es una película', 'Dust road', 'Tango del andén', 'Tarde gris', 'Amor de verano']) expect(names(tracks)).not.toContain(wrong);
  });

  it.each([
    ['Películas de Chile de 2005', true], ['Películas en blanco y negro de Chile', true],
    ['Películas ambientadas en Chile', false], ['Actores de películas de Chile', false], ['Películas de Argentina', false], ['Cultura de Chile', false], ['Películas censuradas en Chile', false],
  ])('la categoría «%s» sirve: %s', (category, fits) => {
    expect(categoryFits(category, premiseOf({ ...EMPTY_CRITERIA, text: 'canciones de películas chilenas' }, interpret('canciones de películas chilenas'))!, 'es')).toBe(fits);
  });
});

describe('lo que se guarda con cada resultado', () => {
  it('evidencia, fuente con dirección, contexto, correspondencia y estado', async () => {
    const { tracks } = await ask('canciones de películas chilenas');
    const e = tracks.find((t) => t.title === 'Volver al sur')!.evidence!;
    expect(e).toMatchObject({
      premise: 'canciones de películas chilenas', status: 'verified',
      match: { asked: { artist: 'Marta Ríos', title: 'Volver al sur' }, found: { artist: 'Marta Ríos', title: 'Volver al sur' }, kind: 'exact' },
    });
    expect(e.claim).toContain('Barrio austral');
    expect(e.context).toContain('película chilena de 2005');
    expect(e.sources.length).toBeGreaterThan(0);
    for (const s of e.sources) expect(s.url).toMatch(/^https:\/\/es\.wikipedia\.org\/wiki\//);
    expect(e.sources[0].quote).toContain('Volver al sur');
  });

  it('la que consta y no tiene grabación queda fuera con su motivo; la versión de otro no la reemplaza', async () => {
    const { tracks, leftOut } = await ask('canciones de películas chilenas');
    expect(leftOut).toContainEqual(expect.objectContaining({ why: 'norecording', track: expect.objectContaining({ title: 'Nadie la grabó' }) }));
    expect(tracks.map((t) => t.artist)).not.toContain('Tributo Austral');
  });

  it('si YouTube Music no contesta, no dice que la grabación no existe', async () => {
    const bridge = world();
    bridge.ytm.search = async () => { throw new Error('429'); };
    const { tracks, leftOut, unsearched } = await ask('canciones de películas chilenas', bridge);
    expect([tracks.length, leftOut.length]).toEqual([0, 0]);
    expect(unsearched).toBeGreaterThan(0);
  });

  it('con las fuentes caídas lo dice, en vez de rellenar', async () => {
    const bridge = world();
    bridge.knowledge.pages = async () => { throw new Error('sin red'); };
    expect(await ask('canciones de películas chilenas', bridge)).toMatchObject({ tracks: [], unreachable: true });
  });
});

describe('tu IA propone y las fuentes deciden', () => {
  const lead = (artist: string, title: string, ...pages: string[]): Lead => ({ artist, title, pages });

  it('una propuesta sin fuente queda fuera aunque exista en YouTube Music', async () => {
    const { tracks, leftOut } = await ask('canciones de películas chilenas', world(), { leads: async () => [lead('Los Faroles', 'Tarde gris', 'es:Los Faroles')] });
    expect(names(tracks)).not.toContain('Tarde gris');
    expect(leftOut).toContainEqual(expect.objectContaining({ why: 'unproven', track: expect.objectContaining({ title: 'Tarde gris' }) }));
  });

  it('la segunda lectura de las citas solo puede quitar', async () => {
    const judge = vi.fn(async () => new Set([1]));
    const { tracks, leftOut } = await ask('canciones prohibidas por la dictadura', world(), { judge });
    expect(judge).toHaveBeenCalledOnce();
    expect(tracks).toEqual([]);
    expect(leftOut).toContainEqual(expect.objectContaining({ why: 'unproven', track: expect.objectContaining({ title: 'Canto del alba' }) }));
  });

  it('lee sus respuestas sin fiarse del formato', () => {
    expect(readLeads('{"artist":"A","title":"T","link":"suena en X","pages":["es:X"]}\n{"artist":"A"}\n{"artist":"A","title":"T","pages":[]}')).toHaveLength(1);
    expect([...parseDoubts('```json\n{"no":[2,"3",0,99,"x"]}\n```', 5)]).toEqual([2, 3]);
    expect(parseDoubts('no sé', 5).size).toBe(0);
    const job = sanitizeJob({ task: 'leads', input: { text: 'canciones de cine', count: 9999 } });
    expect(job).toMatchObject({ task: 'leads' });
    expect(buildPrompt(job!)).toContain('canciones de cine');
    expect(sanitizeJob({ task: 'doubts', input: { text: 'x', items: [] } })).toBeNull();
  });
});

describe('un nombre no es una premisa', () => {
  const named = (text: string, tracks: Track[], known = false) => {
    const bridge = world([], tracks);
    bridge.knowledge.summary = vi.fn(async () => (known ? { title: text, extract: '', url: '' } : null)) as unknown as AtlasBridge['knowledge']['summary'];
    return namedBy(bridge, premiseOf({ ...EMPTY_CRITERIA, text }, interpret(text))!, text);
  };
  it('«canciones de Violeta Parra» busca a la artista', async () => {
    expect(await named('canciones de Violeta Parra', [song('Violeta Parra', 'Gracias a la vida')])).toEqual({ artist: 'Violeta Parra' });
  });
  it('«canciones de trenes» no busca al grupo Trenes, salvo que sea conocida por ese nombre', async () => {
    expect(await named('canciones de trenes', [song('Trenes', 'Corazones')])).toBeNull();
    expect(await named('canciones de shakira', [song('Shakira', 'Inevitable')], true)).toMatchObject({ artist: 'Shakira' });
  });
  it('el nombre buscado se exige a cada resultado', () => {
    const asked = { strictName: { artist: 'Violeta Parra' } };
    const { kept, short } = proven([song('Violeta Parra', 'Volver a los 17'), song('Mercedes Sosa', 'Gracias a la vida')], asked);
    expect([kept.length, short[0].artist]).toEqual([1, 'Mercedes Sosa']);
  });
});

describe('estar en YouTube Music no comprueba nada', () => {
  it('sin nada que comprobar, no se llama comprobada', () => {
    const t = song('X', 'Y', { album: 'Z' });
    expect(trackTrust(t).level).toBe('plain');
    expect(trackTrust(t).checks.every((c) => c.state !== 'ok')).toBe(true);
    expect(trackTrust(t, { strictPremise: 'canciones de cine' })).toMatchObject({ level: 'open', short: true });
    expect(catalogEvidence(t, {}, 'música tranquila').status).toBe('insufficient');
  });
  it('la palabra de la IA sobre el origen o el estilo no alcanza', () => {
    const t = song('X', 'Y', { origin: 'ai', countryHint: 'CL', style: 'rock' });
    expect(proven([t], { strictCountries: ['CL'], strictGenres: ['rock'] }).kept).toEqual([]);
  });
  it('el ánimo o el momento se declaran como apreciación', () => {
    const t = song('X', 'Y', { countryCode: 'CL', countrySource: 'wikidata' });
    const trust = trackTrust(t, { strictCountries: ['CL'], subjective: ['el ánimo'] });
    expect(trust.level).toBe('plain');
    expect(trust.checks).toContainEqual(expect.objectContaining({ what: 'Apreciación', state: 'info' }));
  });
});

describe('lectura de los artículos', () => {
  it('saca las canciones de listas, tablas y plantillas', () => {
    const text = `'''''X''''' es una película chilena.
== Banda sonora ==
{| class="wikitable"
! N.º !! Título !! Intérprete
|-
| 1 || «Uno» || [[Banda Uno]]
|}
{{Lista de canciones
| extra_column = Artista
| título1 = Dos
| extra1 = Banda Dos
}}
== Reparto ==
* Pedro Pérez - «El Profe»
${cat('Películas de Chile')}`;
    const found = songsIn(readDoc('X', text, '')).map((s) => `${s.artist}: ${s.title}`);
    expect(found).toEqual(expect.arrayContaining(['Banda Uno: Uno', 'Banda Dos: Dos']));
    expect(found.join()).not.toContain('Profe');
  });
  it('un artículo que no nombra canciones no demuestra ninguna', () => {
    const premise = premiseOf({ ...EMPTY_CRITERIA, text: 'canciones de películas chilenas' }, interpret('canciones de películas chilenas'))!;
    expect(foundIn(doc('Muda', `'''''Muda''''' es una película chilena de 1925.\n${cat('Películas de Chile')}`), premise)).toEqual([]);
  });
  it('la consulta que llega de fuera se limpia', () => {
    expect(cleanWikiQuery({ lang: 'xx', search: 'a' })).toBeNull();
    expect(cleanWikiQuery({ lang: 'es' })).toBeNull();
    expect(cleanWikiQuery({ lang: 'es', search: 'x'.repeat(2000), limit: 9999 })!.limit).toBeLessThanOrEqual(50);
  });
});
