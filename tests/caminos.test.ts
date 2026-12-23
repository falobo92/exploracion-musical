import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiPick, PlaylistSummary, Track } from '@shared/types';

const h = vi.hoisted(() => ({ bridge: {} as Record<string, unknown> }));
vi.mock('@/platform/bridge', () => ({ bridge: h.bridge, errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)), hasAccounts: false, isDesktop: false }));

import { findAffinities, plansFor } from '@/lib/affinity';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { runExploration } from '@/lib/exploreRun';
import { interpret } from '@/lib/interpret';
import { premiseOf } from '@/lib/premise';
import { isHateMusic } from '@/lib/quality';
import { byTrust, trackTrust } from '@/lib/trust';
import { taggedSongs } from '@shared/listenbrainz';

const song = (artist: string, title: string, more: Partial<Track> = {}): Track => ({ id: `yt:${artist}-${title}`, videoId: `${artist}-${title}`, artist, title, kind: 'song', ...more });
const list = (id: string, title: string): PlaylistSummary => ({ id, title }) as PlaylistSummary;

/** Un YouTube Music y una Wikipedia de mentira. */
function world(data: { lists?: Record<string, { title: string; tracks: Track[] }>; songs?: Track[]; docs?: unknown[] }) {
  const lists = data.lists ?? {};
  Object.assign(h.bridge, {
    platform: 'web',
    knowledge: { pages: vi.fn(async () => data.docs ?? []), summary: vi.fn(async () => null), tagged: vi.fn(async () => []) },
    ytm: {
      search: vi.fn(async () => data.songs ?? []),
      searchPlaylists: vi.fn(async () => Object.entries(lists).map(([id, l]) => list(id, l.title))),
      playlistTracks: vi.fn(async (id: string) => lists[id].tracks),
      artistSongs: vi.fn(async () => []), artistPage: vi.fn(async () => null), radio: vi.fn(async () => []),
    },
    musicbrainz: { identify: vi.fn(async () => { throw new Error('503'); }), artists: vi.fn(async () => { throw new Error('503'); }) },
    ai: { run: vi.fn() },
  });
}
const others = (n: number, tag: string) => Array.from({ length: n }, (_, i) => song(`Relleno ${tag}${i}`, `Tema ${tag}${i}`));
const explore = (text: string, count = 20) => runExploration({ ...EMPTY_CRITERIA, text, count });

describe('una búsqueda por tema abre caminos en vez de excluir', () => {
  beforeEach(() => {
    world({
      lists: {
        a: { title: 'Música antisistema', tracks: [song('La Polla Records', 'Ellos dicen mierda'), song('Los Maruchos', 'Salí a la calle'), ...others(6, 'a')] },
        b: { title: 'Punk político en español', tracks: [song('La Polla Records', 'No somos nada'), song('Reincidentes', 'Vicio'), ...others(6, 'b')] },
      },
      songs: [song('Antisistema', 'Skin'), song('Antisistema', 'Botas')],
    });
  });

  it('«musica antisistema» trae canciones aunque ninguna fuente lo afirme, y dice en qué se apoya cada una', async () => {
    const { tracks, note } = await explore('musica antisistema');
    expect(tracks.length).toBeGreaterThan(8);
    expect(note.title).toBe('Música antisistema');
    expect(tracks.every((t) => t.match && t.match.why.length > 0)).toBe(true);
    expect(tracks[0]).toMatchObject({ artist: 'La Polla Records', match: { tier: 'strong' } });
    // Nada de eso se da por comprobado.
    expect(tracks.every((t) => t.evidence?.status !== 'verified')).toBe(true);
    expect(tracks.map((t) => trackTrust(t, note).level)).not.toContain('checked');
    expect(byTrust(tracks, note).map((g) => g.title)).toEqual(['Muy afines', 'Para explorar']);
  });

  it('quien se llama como el tema se ofrece aparte y no llena la lista', async () => {
    const { tracks, note } = await explore('musica antisistema');
    expect(tracks.map((t) => t.artist)).not.toContain('Antisistema');
    expect(note.alternatives).toEqual([{ label: 'al artista Antisistema', text: '"Antisistema"' }]);
    expect(note.directions?.map((d) => d.label)).toContain('Anarcopunk');
  });

  it('decirlo de otra manera da lo mismo', async () => {
    for (const text of ['busca musica en contra del sistema', 'musica antisistena', 'música anti-sistema']) {
      const { tracks } = await explore(text);
      expect(tracks.length, text).toBeGreaterThan(8);
      expect(tracks[0].artist, text).toBe('La Polla Records');
    }
    expect((await explore('busca musica en contra del sistema')).note.title).toBe('Música en contra del sistema');
  });

  it('una lista de un solo artista, o con música de odio, no cuenta', async () => {
    world({ lists: {
      solo: { title: 'Lo mejor de Antisistema', tracks: Array.from({ length: 8 }, (_, i) => song('Antisistema', `Disco ${i}`)) },
      odio: { title: 'Sonido antisistema', tracks: [song('Whitelaw', 'Uno'), song('Don Nadie', 'Dos'), ...others(6, 'o')] },
      bien: { title: 'Antisistema para siempre', tracks: others(6, 'c') },
    } });
    const { tracks } = await explore('musica antisistema');
    expect(tracks.map((t) => t.artist).every((a) => a.startsWith('Relleno c'))).toBe(true);
    expect(tracks).toHaveLength(6);
    expect(isHateMusic('Cualquiera', ['rock against communism'])).toBe(true);
    expect(isHateMusic('La Polla Records', ['punk rock'])).toBe(false);
    expect(isHateMusic('Alguien', [], "Free Helicopter Tour's")).toBe(true);
    expect(isHateMusic('Alguien', [], 'Cazar un comunista')).toBe(true);
    expect(isHateMusic('Reincidentes', [], 'Nazis nunca más')).toBe(false);
    expect(isHateMusic('Víctor Jara', [], 'Plegaria a un labrador')).toBe(false);
  });

  it('lo que se pidió no oír no entra por ningún camino', async () => {
    const tracks = [song('Ska-P', 'Cannabis'), song('Soda Stereo, Otro', 'Sobredosis'), song('Charly García', 'Los dinosaurios'), song('Víctor Jara', 'Manifiesto', { countryCode: 'CL', countrySource: 'musicbrainz' }), ...others(6, 'x')];
    world({ lists: { a: { title: 'Música antisistema', tracks }, p: { title: 'Punk antisistema', tracks: others(6, 'punk') } } });
    const names = async (text: string) => (await explore(text)).tracks.map((t) => t.artist).join('|');
    expect(await names('musica antisistema excepto Ska-P')).not.toContain('Ska-P');
    const pair = await names('musica antisistema excepto Soda Stereo y Charly García');
    expect(pair).not.toMatch(/Soda|Charly/);
    expect(pair).toContain('Ska-P');
    const abroad = await explore('música antisistema que no sea chilena');
    expect(abroad.tracks.map((t) => t.artist)).not.toContain('Víctor Jara');
    expect(abroad.tracks.length).toBeGreaterThan(4);
    vi.mocked((h.bridge.ytm as { searchPlaylists: (q: string) => Promise<PlaylistSummary[]> }).searchPlaylists).mockClear();
    expect(await names('canciones antisistema sin punk')).not.toContain('punk');
    const asked = vi.mocked((h.bridge.ytm as { searchPlaylists: (q: string) => Promise<PlaylistSummary[]> }).searchPlaylists).mock.calls.map(([q]) => q);
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.filter((q) => /punk|sin /i.test(q))).toEqual([]);
  });

  it('un dato que contradice lo pedido sí excluye, con su motivo', async () => {
    const interp = interpret('punk antisistema de Chile');
    const premise = premiseOf({ ...EMPTY_CRITERIA, text: 'punk antisistema de Chile' }, interp)!;
    world({ lists: { a: { title: 'Punk antisistema chileno', tracks: [song('Fiskales Ad-Hok', 'Resistiré', { countryCode: 'CL', countrySource: 'musicbrainz' }), song('The Clash', 'Clampdown', { countryCode: 'GB', countrySource: 'musicbrainz' }), ...others(4, 'p')] } } });
    const tracksOf = async () => findAffinities({ bridge: h.bridge as never, premise, interp, count: 20, popularity: 'any', artistsFrom: ['CL'] });
    const { tracks, leftOut } = await tracksOf();
    expect(tracks.map((t) => t.artist)).toContain('Fiskales Ad-Hok');
    expect(tracks.map((t) => t.artist)).not.toContain('The Clash');
    expect(leftOut).toContainEqual(expect.objectContaining({ why: 'country', track: expect.objectContaining({ artist: 'The Clash' }) }));
  });

  it('una IA que propone y una lista que coincide suman; la IA sola solo invita a explorar', async () => {
    const interp = interpret('musica antisistema');
    const premise = premiseOf({ ...EMPTY_CRITERIA, text: 'musica antisistema' }, interp)!;
    vi.mocked((h.bridge.ytm as { search: () => Promise<Track[]> }).search).mockImplementation((async (q: string) => (q.includes('Maruchos') ? [song('Los Maruchos', 'Salí a la calle')] : q.includes('Solos') ? [song('Los Solos', 'Fuego')] : [])) as never);
    const picks: AiPick[] = [{ artist: 'Los Maruchos', title: 'Salí a la calle', why: 'Llama a desobedecer' }, { artist: 'Los Solos', title: 'Fuego', why: 'Critica al poder' }, { artist: 'Nadie', title: 'No existe' }];
    const { tracks, leftOut } = await findAffinities({ bridge: h.bridge as never, premise, interp, count: 30, popularity: 'any', picks: async (on) => picks.forEach(on) });
    expect(tracks.find((t) => t.artist === 'Los Maruchos')?.match).toMatchObject({ tier: 'strong' });
    expect(tracks.find((t) => t.artist === 'Los Solos')?.match).toEqual({ tier: 'maybe', why: ['Tu IA: Critica al poder'] });
    expect(leftOut).toContainEqual(expect.objectContaining({ why: 'missing', track: expect.objectContaining({ artist: 'Nadie' }) }));
  });

  it('una fuente que no termina no retiene lo encontrado', async () => {
    vi.useFakeTimers();
    try {
      Object.assign(h.bridge.knowledge as object, { pages: () => new Promise(() => undefined) });
      const done = explore('busca canciones antisistema');
      await vi.advanceTimersByTimeAsync(45_000);
      expect((await done).tracks.length).toBeGreaterThan(8);
    } finally {
      vi.useRealTimers();
    }
  });

  it('si YouTube Music no contesta, lo dice en vez de quedarse en blanco', async () => {
    const down = async () => { throw new Error('caído'); };
    Object.assign(h.bridge.ytm as object, { search: down, searchPlaylists: down });
    Object.assign(h.bridge.knowledge as object, { pages: down });
    await expect(explore('musica antisistema')).rejects.toThrow(/YouTube Music/);
  });
});

it('los planes dicen el tema de varias maneras y con sus escenas', () => {
  const interp = interpret('punk antisistema');
  const { lists } = plansFor(premiseOf({ ...EMPTY_CRITERIA, text: 'punk antisistema' }, interp)!, interp);
  expect(lists.some((q) => /anti.?establishment/i.test(q))).toBe(true);
  expect(lists.some((q) => /anarcopunk/i.test(q))).toBe(true);
});

it('ListenBrainz: cita quién lleva la etiqueta, y pide como mucho dos veces', async () => {
  const id = '11111111-2222-3333-4444-555555555555';
  let calls = 0;
  const fetchFn = async (url: string) => {
    calls++;
    if (calls === 1) throw new Error('corte');
    return { ok: true, status: 200, json: async () => (url.includes('lb-radio') ? [{ recording_mbid: id }, { recording_mbid: '../mal' }] : { [id]: { artist: { name: 'Crass', artists: [{ area: 'United Kingdom', artist_mbid: id }] }, recording: { name: 'Big A Little A' }, tag: { artist: [{ tag: 'anarcho-punk' }] } } }) };
  };
  expect(await taggedSongs(fetchFn, { tags: ['Anarcho-Punk'] })).toEqual([{ artist: 'Crass', title: 'Big A Little A', year: undefined, area: 'United Kingdom', tags: ['anarcho-punk'], on: 'artist', url: `https://musicbrainz.org/artist/${id}/tags` }]);
  expect(calls).toBe(3);
  expect(await taggedSongs(fetchFn, { tags: [] })).toEqual([]);
});
