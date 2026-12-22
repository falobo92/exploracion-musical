import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { CrateDisc } from '@shared/crates';
import type { ArtistIdentity, ArtistPage, Track } from '@shared/types';
import { buildPrompt, parsePlaces, sanitizeJob } from '@shared/aiTasks';

vi.mock('@/lib/ai', () => ({ activeAi: vi.fn(() => ({ id: 'ollama', label: 'Ollama' })), runAi: vi.fn() }));

const { findMissing, settleOrigin } = await import('@/lib/missing');
const { originKey, originPatch, rememberOrigins, withOrigins } = await import('@/lib/origins');
const { activeAi, runAi } = await import('@/lib/ai');

const channel = (n: number) => `UC${String(n).padStart(22, '0')}`;
const song = (artist: string, title: string, n: number, extra: Partial<Track> = {}): Track => ({ id: `yt:${n}`, videoId: `v${n}`, artist, title, artistId: channel(n), ...extra });
const wiki = (name: string, countryCode: string, area?: string): ArtistIdentity => ({ name, countryCode, area, source: 'wikidata', wikidataId: `Q${countryCode.charCodeAt(0)}${countryCode.charCodeAt(1)}`, youtubeIds: [], tags: [], score: 100 }) as unknown as ArtistIdentity;
const about = (name: string, n: number, description?: string): ArtistPage => ({ id: channel(n), name, description, songs: [], releases: [], related: [] });
const disc = (title: string, countryCode: string, guessed = true): CrateDisc => ({ id: 1, artist: 'X', title, year: 2020, label: 'Sello', countryCode, ...(guessed ? { countryGuessed: true } : {}), tags: [], songs: [] });

const zoo = song('ZOO', 'Estiu', 1);
const zoos = [wiki('Zoo', 'NO', 'Stokmarknes'), wiki('Zoo', 'ES', 'Gandia'), wiki('The Zoo', 'PH', 'Manila'), wiki('Zoo', 'JP')];

describe('de dónde es un artista con un nombre corriente', () => {
  it('entre cuatro homónimos, el de la ciudad que nombra su ficha', () => {
    expect(settleOrigin([zoo], zoos, about('ZOO', 1, 'ZOO fue un grupo musical valenciano nacido en 2014 en Gandía que se centra en el hip hop.'), []))
      .toMatchObject({ countryCode: 'ES', city: 'Gandia', source: 'wikidata' });
    expect(settleOrigin([zoo], zoos, about('ZOO', 1), [])).toBeUndefined();
  });

  it('una sola ficha dudosa vale si el disco de esa canción señala el mismo país', () => {
    const masaa = song('Masaa', 'Averoes', 2, { album: 'Irade' });
    const list = [wiki('Masaa', 'DE')];
    expect(settleOrigin([masaa], list, null, [disc('Irade', 'DE')])).toMatchObject({ countryCode: 'DE', source: 'wikidata' });
    // Un disco cualquiera de alguien con ese nombre no confirma nada.
    expect(settleOrigin([masaa], list, null, [disc('Otro', 'DE')])).toBeUndefined();
  });

  it('si las fuentes se contradicen no afirma nada; un país deducido de una reedición tampoco basta', () => {
    expect(settleOrigin([zoo], [wiki('Zoo', 'NO')], about('ZOO', 1, 'ZOO es un grupo español.'), [disc('Estiu', 'NO')])).toBeUndefined();
    expect(settleOrigin([zoo], [], null, [disc('Estiu', 'FR')])).toBeUndefined();
    expect(settleOrigin([zoo], [], null, [disc('Estiu', 'FR', false)])).toEqual({ countryCode: 'FR', source: 'discogs' });
    expect(settleOrigin([zoo], [], about('ZOO', 1, 'ZOO es un grupo español de ska.'), [])).toEqual({ countryCode: 'ES', source: 'youtube' });
  });
});

describe('buscar los datos que faltan', () => {
  beforeEach(() => { vi.mocked(runAi).mockReset(); vi.mocked(activeAi).mockReturnValue({ id: 'ollama', label: 'Ollama' } as ReturnType<typeof activeAi>); });
  const bridgeWith = (identify: () => Promise<Record<string, ArtistIdentity[]>>) => ({
    musicbrainz: { identify: async () => ({}), status: async () => undefined, areaCountries: async () => ({}) },
    wikidata: { identify },
    ytm: { artistPage: async (name: string) => (name === 'ZOO' ? about('ZOO', 1, 'ZOO fue un grupo de Gandía.') : null) },
  }) as unknown as AtlasBridge;
  const tracks = [zoo, song('ZOO', 'Tir al ninot', 1, { id: 'yt:9' }), song('Banda Rara', 'Uno', 3), song('Banda Dudosa', 'Dos', 4), song('Con País', 'Tres', 5, { countryCode: 'CL' })];

  it('cruza fuentes y a la IA solo le pregunta por el resto', async () => {
    vi.mocked(runAi).mockResolvedValue({ text: '```json\n{"artists":[{"n":1,"country":"PT","city":"Oporto","certainty":"alta"},{"n":2,"country":"BR","city":"","certainty":"media"}]}\n```' } as Awaited<ReturnType<typeof runAi>>);
    const { found, unknown, byAi } = await findMissing(tracks, { bridge: bridgeWith(async () => ({ zoo: zoos })) });
    expect(runAi).toHaveBeenCalledTimes(1);
    const job = vi.mocked(runAi).mock.calls[0][0];
    expect(job.task === 'places' && job.input.artists.map((a) => a.name)).toEqual(['Banda Rara', 'Banda Dudosa']);
    expect(found.get(channel(1))).toMatchObject({ countryCode: 'ES' });
    expect(found.get(channel(3))).toEqual({ countryCode: 'PT', city: 'Oporto' });
    // Lo que la IA solo supone no se guarda como dato.
    expect(unknown).toEqual(['Banda Dudosa']);
    expect(byAi).toBe(1);
  });

  it('sin IA o con la IA caída, lo de los catálogos se conserva', async () => {
    vi.mocked(runAi).mockRejectedValue(new Error('sin cupo'));
    const failed = await findMissing(tracks, { bridge: bridgeWith(async () => ({ zoo: zoos })) });
    expect(failed).toMatchObject({ aiProblem: 'sin cupo', byAi: 0 });
    expect(failed.found.size).toBe(1);
    vi.mocked(activeAi).mockReturnValue(null);
    expect((await findMissing(tracks, { bridge: bridgeWith(async () => { throw new Error('503'); }) })).incomplete).toBe(true);
  });

  it('a MusicBrainz se le espera, y lo que diga va antes que la IA', async () => {
    vi.useFakeTimers();
    const mb = { name: 'Banda Rara', countryCode: 'CO', area: 'Bogotá', musicBrainzId: '947536b9-1e0a-4e93-bb07-4edc9c2c9ce4', tags: [], score: 95 } as unknown as ArtistIdentity;
    let calls = 0;
    const bridge = bridgeWith(async () => ({}));
    bridge.musicbrainz.identify = async () => { if (++calls < 3) throw new Error('503'); return { 'banda rara': [mb] }; };
    // El país sin una ciudad que lo respalde no cuenta: un modelo chico se lo inventa.
    vi.mocked(runAi).mockResolvedValue({ text: '{"artists":[{"n":1,"country":"US","city":"","certainty":"alta"}]}' } as Awaited<ReturnType<typeof runAi>>);
    const search = findMissing([song('Banda Rara', 'Uno', 31), song('Banda Dudosa', 'Dos', 41)], { bridge });
    await vi.runAllTimersAsync();
    const { found, unknown } = await search;
    vi.useRealTimers();
    expect(found.get(channel(31))).toMatchObject({ countryCode: 'CO', source: 'musicbrainz' });
    expect(unknown).toEqual(['Banda Dudosa']);
  });

  it('lo averiguado se recuerda por canal y vuelve al abrir la lista', () => {
    rememberOrigins(new Map([[originKey(tracks[2]), { countryCode: 'PT', city: 'Oporto' }]]));
    const [same, other] = withOrigins([tracks[2], song('Banda Rara', 'Otra', 77)]);
    expect(same).toMatchObject({ countryCode: 'PT', aboutSource: 'ai' });
    expect(other.countryCode).toBeUndefined();
    expect(originPatch({ countryCode: 'ES', source: 'wikidata' })).not.toHaveProperty('aboutSource');
  });
});

it('la petición se recorta y la respuesta se lee aunque una fila venga rota', () => {
  const job = sanitizeJob({ task: 'places', input: { artists: [{ name: 'A', songs: ['x', 'y', 'z', 'w'], otro: 1 }, { name: '', songs: ['x'] }, { name: 'B', songs: [] }] } })!;
  expect(job).toEqual({ task: 'places', input: { artists: [{ name: 'A', songs: ['x', 'y', 'z'], album: undefined, hint: undefined }] } });
  expect(buildPrompt(job)).toContain('1. A: «x», «y», «z»');
  expect(sanitizeJob({ task: 'places', input: { artists: 'no' } })).toBeNull();
  expect([...parsePlaces('{"n":1,"country":"cl","city":"","certainty":"alta"}\n{"n":2,country}\n{"n":9,"country":"PE","certainty":"alta"}{"n":3,"country":"Perú","certainty":"alta"}', 3)]).toEqual([[1, { countryCode: 'CL', city: undefined }]]);
});
