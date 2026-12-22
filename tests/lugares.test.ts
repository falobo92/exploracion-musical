import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import { buildPicksPrompt, sanitizeJob } from '@shared/aiTasks';
import type { ArtistIdentity, Track } from '@shared/types';
import { artistLookupKey } from '@shared/musicbrainz';
import { EMPTY_CRITERIA, describeCriteria, describeMethod, discover, mergeCriteria, planTargets, scopeCriteria, type AiSource, type Criteria } from '@/lib/discovery';
import { interpret } from '@/lib/interpret';
import { allowedCodes, cleanFilter, continentFilter, describeFilter, filterOf, ofPlace, placeScope, samplePlaces } from '@/lib/placeFilter';
import { sceneIntent } from '@/lib/sceneIntent';
import { trackTrust } from '@/lib/trust';
import { canonicalQuery, searchKey } from '@/lib/searchQuery';

vi.mock('@/platform/bridge', () => ({ bridge: { ai: {} }, errorMessage: String, isDesktop: true, hasAccounts: true, isLoginError: () => false }));
const { baseNote } = await import('@/lib/exploreRun');

const read = (text: string) => {
  const interp = interpret(text);
  return { interp, scope: placeScope({ countryCode: '' }, interp) };
};
const except = (...codes: string[]) => filterOf('except', codes);
const only = (...codes: string[]) => filterOf('only', codes);

describe('lo que dice la frase', () => {
  it('«cueca chilena de países que no son Chile»: el estilo es de Chile y los artistas no', () => {
    const { interp, scope } = read('cueca chilena de países que no son Chile');
    expect(interp.genres).toEqual(['cueca']);
    expect(interp.said).toBe('cueca chilena');
    expect(interp.places).toEqual([]);
    expect(interp.avoid).toEqual([]);
    expect(interp.rest).toEqual([]);
    expect(scope.strict).not.toContain('CL');
    expect(scope.strict).toContain('AR');
    expect(scope.origin).toEqual(['CL']);
    expect(scope.asked).toEqual(['CL']);
    // «Cueca» a secas, desde fuera: la boliviana es tan cueca como la chilena.
    expect(read('cueca que no sea de Chile').scope).toMatchObject({ origin: ['CL'], asked: [] });
    expect(scope.label).toBe('cualquier país menos Chile');
  });

  it.each([
    ['cueca que no sea de Chile', 'cualquier país menos Chile'],
    ['cueca chilena hecha en otros países', 'cualquier país menos Chile'],
    ['folk de todo el mundo menos Estados Unidos y Reino Unido', 'cualquier país menos Estados Unidos y Reino Unido'],
    ['cumbia excepto Colombia ni Perú', 'cualquier país menos Colombia y Perú'],
    ['cumbia de Sudamérica menos Colombia', 'Sudamérica menos Colombia'],
    ['rock africano de los 70', 'África'],
    ['jazz europeo', 'Europa'],
    ['música de África y Asia', 'África y Asia'],
    ['todos los países menos Chile', 'cualquier país menos Chile'],
    ['punk not from England', 'cualquier país menos Reino Unido'],
  ])('%s → %s', (text, label) => expect(read(text).scope.label).toBe(label));

  it('un artista con nombre de país no excluye el país', () => {
    const { interp } = read('canciones que no sean de Perú Negro');
    expect(interp.area).toBeUndefined();
    expect(interp.excludeArtists).toEqual(['peru negro']);
    expect(read('cueca que no sea de Víctor Jara').interp.area).toBeUndefined();
  });

  it('lo de siempre no cambia', () => {
    expect(read('cueca chilena').scope).toMatchObject({ strict: ['CL'], several: false, origin: [] });
    expect(read('punk escocés').scope).toMatchObject({ strict: ['GB'], several: false });
    expect(read('más o menos Chile').interp.area).toBeUndefined();
  });
});

describe('el filtro y la frase juntos', () => {
  const scope = (area: Criteria['area'], text: string) => placeScope({ countryCode: '', area }, interpret(text));

  it('«cueca chilena» con el filtro «todos menos Chile» es lo mismo que decirlo', () => {
    expect(scope(except('CL'), 'cueca chilena')).toMatchObject({ origin: ['CL'], several: true });
    expect(scope(except('CL'), 'cueca chilena').strict).toEqual(read('cueca chilena que no sea de Chile').scope.strict);
  });

  it('un país de la frase que cabe en el filtro lo concreta', () => {
    expect(scope(continentFilter('SA'), 'rock peruano')).toMatchObject({ strict: ['PE'], origin: [] });
  });

  it('dos lugares a la vez se cruzan; sin nada en común manda la frase', () => {
    expect(scope(except('NG'), 'música africana').label).toBe('África menos Nigeria');
    expect(scope(continentFilter('EU'), 'música africana').label).toBe('África');
  });

  it('elegir un país quita la selección de varios, y al revés', () => {
    const many = mergeCriteria(EMPTY_CRITERIA, { area: only('PE', 'BO') });
    expect(mergeCriteria(many, { decade: '1970' }).area).toEqual(only('BO', 'PE'));
    expect(mergeCriteria(many, { countryCode: 'CL' }).area).toBeUndefined();
    expect(mergeCriteria({ ...EMPTY_CRITERIA, countryCode: 'CL', scene: 'Cueca' }, { area: except('CL') })).toMatchObject({ countryCode: '', scene: '' });
    expect(scopeCriteria({ ...EMPTY_CRITERIA, text: 'Mauricio Redolés', area: except('CL') }, interpret('Mauricio Redolés')).area).toBeUndefined();
  });

  it('se guarda por separado según el lugar', () => {
    const key = (area?: Criteria['area']) => searchKey(canonicalQuery({ ...EMPTY_CRITERIA, text: 'cueca', area }, interpret('cueca')));
    expect(new Set([key(), key(except('CL')), key(only('CL', 'AR')), key(continentFilter('SA'))]).size).toBe(4);
    expect(key(only('AR', 'CL'))).toBe(key(only('CL', 'AR')));
  });
});

describe('cómo se nombra', () => {
  it('continentes, casi continentes y listas', () => {
    expect(describeFilter(continentFilter('AF'))).toBe('África');
    expect(describeFilter(only(...allowedCodes(continentFilter('SA')).filter((c) => c !== 'CL')))).toBe('Sudamérica menos Chile');
    expect(describeFilter(only('PE', 'BO'))).toBe('Bolivia y Perú');
    expect(describeFilter(only('CL', 'JP', 'FR', 'NG', 'IN', 'AU'))).toMatch(/^.+, .+, .+ y 3 más$/);
    expect(ofPlace('el Caribe')).toBe('del Caribe');
    expect(describeCriteria({ ...EMPTY_CRITERIA, area: except('CL') })).toBe('cualquier país menos Chile');
    expect(baseNote({ ...EMPTY_CRITERIA, area: continentFilter('AF') }, null).title).toBe('Música de África');
  });

  it('un filtro guardado que no se entiende es cualquier país', () => {
    expect(cleanFilter({ mode: 'only', codes: [] })).toBeUndefined();
    expect(cleanFilter({ mode: 'raro', codes: ['CL'] })).toBeUndefined();
    expect(cleanFilter({ mode: 'except', codes: ['CL', 'ZZ', 3] })).toEqual(except('CL'));
  });
});

describe('dónde se busca', () => {
  it('un continente reparte la búsqueda entre varios de sus países', () => {
    const c = { ...EMPTY_CRITERIA, area: continentFilter('AF') };
    const targets = planTargets(c, null);
    expect(targets).toHaveLength(4);
    expect(new Set(targets.map((t) => t.countryCode)).size).toBe(4);
    expect(targets.every((t) => c.area.codes.includes(t.countryCode!))).toBe(true);
  });

  it('un estilo se busca en la frase y país por país', () => {
    const interp = interpret('rock de Chile, Perú y Bolivia');
    expect(planTargets({ ...EMPTY_CRITERIA, text: interp.text }, interp).map((t) => t.query)).toEqual(['rock Chile', 'rock Perú', 'rock Bolivia']);
    const abroad = interpret('cueca chilena que no sea de Chile');
    const queries = planTargets({ ...EMPTY_CRITERIA, text: abroad.text }, abroad).map((t) => t.query);
    expect(queries[0]).toBe('cueca chilena');
    expect(queries.join(' ')).not.toMatch(/no sea/);
  });

  it('desde fuera, primero los vecinos', () => {
    const { scope } = read('cueca chilena que no sea de Chile');
    const near = new Set(continentFilter('SA').codes);
    expect(samplePlaces(scope, 3).every((code) => near.has(code))).toBe(true);
  });

  it('el estilo se sigue exigiendo, sin recorrer una escena de un solo país', () => {
    const plan = sceneIntent({ ...EMPTY_CRITERIA, text: 'cueca', area: except('CL') }, interpret('cueca'));
    expect(plan).toMatchObject({ genres: ['cueca'], several: true, canUseWiki: false, canUseAiWeb: false });
    expect(plan!.countryCode).toBeUndefined();
  });
});

describe('lo que se le pide a la IA', () => {
  const prompt = (extra: object) => buildPicksPrompt({ text: 'cueca chilena', popularity: 'any', count: 10, ...extra });

  it('dice de dónde es el estilo y de dónde no pueden ser los artistas', () => {
    const text = prompt({ placeName: 'cualquier país menos Chile', manyPlaces: true, notFrom: 'Chile', styleFrom: 'Chile' });
    expect(text).toContain('artistas de cualquier país, menos Chile');
    expect(text).toContain('El estilo es el de Chile, pero ningún artista es de ahí');
    expect(text).not.toContain('Todos los artistas nacieron');
    expect(prompt({ placeName: 'África', manyPlaces: true })).toContain('reparte la lista entre varios');
  });

  it('esos datos llegan enteros por el puente', () => {
    const job = sanitizeJob({ task: 'picks', input: { text: 'x', count: 10, notFrom: 'Chile', styleFrom: 'Chile', manyPlaces: true, otro: 1 } });
    expect(job!.input).toMatchObject({ notFrom: 'Chile', styleFrom: 'Chile', manyPlaces: true });
    expect(job!.input).not.toHaveProperty('otro');
  });
});

/* ───────────── La búsqueda entera, con catálogos simulados ───────────── */

const song = (id: string, artist: string, title: string, extra: Partial<Track> = {}): Track => ({ id: `yt:${id}`, videoId: id, artist, title, durationSec: 200, kind: 'song', ...extra });
const who = (name: string, countryCode: string | undefined, tags: string[] = []): ArtistIdentity => ({ name, countryCode, tags, score: 100, source: 'musicbrainz' });

function fakeBridge(songs: Track[], artists: ArtistIdentity[]): AtlasBridge {
  const reject = async () => { throw new Error('no disponible'); };
  return {
    platform: 'desktop',
    accounts: { get: reject, login: reject, logout: reject, spotifyCookie: reject, onChange: () => () => undefined },
    ytm: {
      search: async (q: string) => {
        const exact = songs.filter((s) => q.includes(s.artist));
        return exact.length ? exact : songs;
      },
      searchPlaylists: async () => [], playlistTracks: async () => [], radio: async () => [], artistSongs: async () => [], suggestions: async () => [],
      myPlaylists: reject, likedSongs: reject, createPlaylist: reject, rate: reject,
    },
    spotify: { search: reject, myPlaylists: reject, playlistTracks: reject, createPlaylist: reject, open: reject },
    musicbrainz: {
      artists: async () => [], recordings: async () => [], locate: async () => null,
      identify: async (names: string[]) => Object.fromEntries(names.map((n) => [artistLookupKey(n), artists.filter((a) => a.name === n)])),
      areaCountries: async () => ({}),
    },
    ai: { status: async () => ({ providers: [] }), login: reject, run: reject, cancel: async () => undefined, onDelta: () => () => undefined, limits: async () => null, keyStatus: vi.fn(), saveKey: vi.fn(), removeKey: vi.fn() },
    knowledge: { summary: async () => null },
    player: {} as AtlasBridge['player'],
    system: { openExternal: async () => undefined, version: async () => 'test', reset: async () => undefined, updates: { state: reject, check: reject, install: reject, onChange: () => () => undefined } },
  } as unknown as AtlasBridge;
}

const accounts = { youtube: { connected: false }, spotify: { connected: false } };
const songs = [
  song('a', 'Cuncumén de Prueba', 'Cueca del guatón'),
  song('b', 'Trío Cuyano Ficticio', 'Cueca de los patios'),
  song('c', 'Conjunto Altiplano Ficticio', 'Cueca para mi madre'),
  song('d', 'Nadie Sabe Quién', 'Cueca sola'),
  song('e', 'Rockeros Cuyanos', 'Tormenta'),
];
const artists = [
  who('Cuncumén de Prueba', 'CL', ['cueca']),
  who('Trío Cuyano Ficticio', 'AR', ['folk']),
  who('Conjunto Altiplano Ficticio', 'BO', ['cueca']),
  who('Rockeros Cuyanos', 'AR', ['rock']),
  who('Tokyo Cueca Club Ficticio', 'JP', ['jazz']),
];

describe('cueca chilena de quien no es de Chile', () => {
  const criteria: Criteria = { ...EMPTY_CRITERIA, text: 'cueca chilena de países que no son Chile', popularity: 'any', count: 10 };

  it('deja fuera a los chilenos, a quien no se sabe de dónde es y lo que no es cueca', async () => {
    const { tracks, log } = await discover(criteria, { bridge: fakeBridge(songs, artists), accounts });
    expect(tracks.map((t) => t.artist).sort()).toEqual(['Conjunto Altiplano Ficticio', 'Trío Cuyano Ficticio']);
    expect(tracks.every((t) => t.countryCode !== 'CL' && !t.countryUnchecked)).toBe(true);
    expect(log.droppedExamples).toContain('Cuncumén de Prueba (Chile)');
    const method = describeMethod(criteria, log);
    expect(method).toContain('artistas de cualquier país menos Chile');
    expect(method).toContain('puede colarse la variante de otro país');
    expect(log.queries.join(' ')).not.toContain('no son');
  }, 20_000);

  it('la IA puede traer a un músico de otro estilo, pero no a un chileno', async () => {
    const extra = [...songs, song('f', 'Tokyo Cueca Club Ficticio', 'La consentida')];
    const ai: AiSource = {
      run: async ({ onPick }) => {
        onPick({ artist: 'Tokyo Cueca Club Ficticio', title: 'La consentida', countryCode: 'JP', genre: 'cueca' });
        onPick({ artist: 'Cuncumén de Prueba', title: 'Cueca del guatón', countryCode: 'CL', genre: 'cueca' });
      },
    };
    const { tracks } = await discover(criteria, { bridge: fakeBridge(extra, artists), accounts, ai });
    expect(tracks[0]).toMatchObject({ artist: 'Tokyo Cueca Club Ficticio', countryCode: 'JP' });
    expect(tracks.map((t) => t.artist)).not.toContain('Cuncumén de Prueba');
  }, 20_000);

  it('la que se titula «Cueca chilena» va primero y cuenta como comprobada; la boliviana, no', async () => {
    const extra = [...songs, song('g', 'Tokyo Cueca Club Ficticio', 'Cueca chilena')];
    const { tracks } = await discover(criteria, { bridge: fakeBridge(extra, artists), accounts });
    expect(tracks[0]).toMatchObject({ artist: 'Tokyo Cueca Club Ficticio', titleSays: 'origin' });
    const asked = { strictCountries: ['JP', 'BO', 'AR'], strictGenres: ['cueca'], styleFrom: 'Chile' };
    expect(trackTrust(tracks[0], asked).level).toBe('checked');
    const local = tracks.find((t) => t.artist === 'Conjunto Altiplano Ficticio')!;
    expect(trackTrust(local, asked)).toMatchObject({ level: 'open', gap: 'Falta confirmar que el estilo sea de Chile' });
    expect(trackTrust(local, { ...asked, styleFrom: undefined }).level).toBe('checked');
  }, 20_000);

  it('con el filtro da lo mismo que con la frase', async () => {
    const { tracks } = await discover({ ...criteria, text: 'cueca chilena', area: except('CL') }, { bridge: fakeBridge(songs, artists), accounts });
    expect(tracks.map((t) => t.artist).sort()).toEqual(['Conjunto Altiplano Ficticio', 'Trío Cuyano Ficticio']);
  }, 20_000);
});
