import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiPick, PlaylistSummary, Track } from '@shared/types';

const h = vi.hoisted(() => ({ bridge: {} as Record<string, unknown> }));
vi.mock('@/platform/bridge', () => ({ bridge: h.bridge, errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)), hasAccounts: false, isDesktop: false }));

import { EMPTY_CRITERIA } from '@/lib/discovery';
import { runExploration } from '@/lib/exploreRun';
import { isBroad, touchIn } from '@/lib/touches';
import { byTrust, trackTrust } from '@/lib/trust';
import { PicksReader, buildPicksPrompt, sanitizeJob } from '@shared/aiTasks';

const song = (artist: string, title: string, more: Partial<Track> = {}): Track => ({ id: `yt:${artist}-${title}`, videoId: `${artist}-${title}`, artist, title, kind: 'song', ...more });
const from = (countryCode: string): Partial<Track> => ({ countryCode, countrySource: 'musicbrainz' });

/** YouTube Music de mentira: solo contesta lo que la consulta nombra. Los catálogos no responden y no hay IA. */
function world(songs: Track[], lists: Record<string, { title: string; tracks: Track[] }> = {}) {
  const search = vi.fn(async (q: string) => songs.filter((t) => q.toLowerCase().split(' ').some((w) => w.length > 3 && t.title.toLowerCase().includes(w))));
  Object.assign(h.bridge, {
    platform: 'web',
    knowledge: { pages: vi.fn(async () => []), summary: vi.fn(async () => null), tagged: vi.fn(async () => []) },
    ytm: {
      search,
      searchPlaylists: vi.fn(async () => Object.entries(lists).map(([id, l]) => ({ id, title: l.title }) as PlaylistSummary)),
      playlistTracks: vi.fn(async (id: string) => lists[id].tracks),
      artistSongs: vi.fn(async () => []), artistPage: vi.fn(async () => null), radio: vi.fn(async () => []),
    },
    musicbrainz: { identify: vi.fn(async () => { throw new Error('503'); }), artists: vi.fn(async () => { throw new Error('503'); }) },
    ai: { run: vi.fn() },
  });
  return search;
}
const abroad = { ...EMPTY_CRITERIA, text: 'Cueca chilena', area: { mode: 'except' as const, codes: ['CL'] }, count: 20 };

describe('«con toques de»', () => {
  it.each([
    ['música inspirada en la cueca', '', 'cueca'],
    ['rock con toques de cueca', 'rock', 'cueca'],
    ['rock chileno con algo de cueca', 'rock chileno', 'cueca'],
    ['electrónica con aires de cumbia', 'electrónica', 'cumbia'],
    ['jazz influenciado por la música balinesa', 'jazz', 'música balinesa'],
  ])('«%s»', (text, host, of) => expect(touchIn(text)).toEqual({ host, of }));

  it('lo demás no se confunde', () => {
    for (const text of ['cueca chilena', 'rock con guitarras', 'toque de queda', 'música para bailar']) expect(touchIn(text), text).toBeNull();
    expect([isBroad('rock'), isBroad('jazz'), isBroad('cueca'), isBroad('cumbia')]).toEqual([true, true, false, false]);
  });
});

describe('cueca chilena de todos menos Chile, sin IA y con los catálogos caídos', () => {
  beforeEach(() => {
    world([
      song('Los Altiplánicos', 'Cueca de la quebrada', from('BO')),
      song('Conjunto Mapocho', 'Cueca brava', from('CL')),
      song('Nadie Sabe', 'Cueca sola'),
      song('Trío Ficticio de Oslo', 'Cueca jazz suite', from('NO')),
      song('Los Norteños Ficticios', 'Zamba de la ausencia'),
      song('Peña Limeña', 'Marinera de mi barrio', from('PE')),
    ]);
  });

  it('trae canciones igual, dice que son cercanas y respeta el lugar', async () => {
    const { tracks, note } = await runExploration(abroad);
    const names = tracks.map((t) => t.artist);
    expect(names).toEqual(expect.arrayContaining(['Los Altiplánicos', 'Trío Ficticio de Oslo', 'Peña Limeña', 'Los Norteños Ficticios']));
    expect(names).not.toContain('Conjunto Mapocho');
    // Una cueca de quien no se sabe de dónde es casi siempre es chilena: espera fuera, a la vista.
    expect(names).not.toContain('Nadie Sabe');
    expect(note.leftOut?.map((r) => r.track.artist)).toEqual(expect.arrayContaining(['Nadie Sabe']));
    // La boliviana es cueca, aunque no conste que sea la chilena; lo demás solo la roza, y dice por qué.
    expect(tracks.find((t) => t.artist === 'Los Altiplánicos')).toMatchObject({ titleSays: 'style' });
    expect(tracks.find((t) => t.artist === 'Trío Ficticio de Oslo')?.match).toMatchObject({ near: 'cueca', why: [expect.stringContaining('cueca')] });
    expect(tracks.find((t) => t.artist === 'Peña Limeña')?.match?.why[0]).toContain('emparentado');
    expect(tracks.map((t) => trackTrust(t, note).level)).not.toContain('checked');
    expect(byTrust(tracks, note).map((g) => g.title).at(-1)).toBe('Con toques de cueca');
  });

  it('dos veces seguidas da lo mismo', async () => {
    const ids = async () => (await runExploration(abroad)).tracks.map((t) => t.id).sort();
    expect(await ids()).toEqual(await ids());
  });
});

describe('lo inspirado en un estilo, pedido así', () => {
  it('«rock con toques de cueca» cruza los dos y no lo da por comprobado', async () => {
    const search = world([song('Los Eléctricos Ficticios', 'Cueca rock'), song('Otro Grupo', 'Rock del patio')]);
    const { tracks } = await runExploration({ ...EMPTY_CRITERIA, text: 'rock con toques de cueca', count: 10 });
    expect(tracks.map((t) => t.artist)).toEqual(['Los Eléctricos Ficticios']);
    expect(tracks[0].match?.near).toBe('cueca');
    expect(search.mock.calls.map(([q]) => q)).toContain('rock cueca');
  });

  it('«mela cueca» es otra cosa, y una cueca a secas va después de los cruces', async () => {
    const filler = Array.from({ length: 5 }, (_, i) => song(`Balada ${i}`, `Slow ${i}`));
    world([song('Grupo Llano', 'Cueca del patio')], {
      a: { title: "Rock Farofa Mela Cueca 80's", tracks: filler },
      b: { title: 'Cueca Rock', tracks: [song('Los Cruzados', 'La consentida eléctrica'), song('Otros Cruzados', 'Zapateo'), song('Tercera Banda', 'Pañuelo'), song('Cuarta', 'Vuelta')] },
    });
    const { tracks } = await runExploration({ ...EMPTY_CRITERIA, text: 'rock con toques de cueca', count: 20 });
    const names = tracks.map((t) => t.artist);
    expect(names.filter((n) => n.startsWith('Balada'))).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(['Los Cruzados', 'Grupo Llano']));
    expect(names.at(-1)).toBe('Grupo Llano');
  });

  it('una lista llena de lo pedido no gasta en lo cercano', async () => {
    const search = world(Array.from({ length: 12 }, (_, i) => song(`Grupo ${i}`, `Cueca número ${i}`, from('CL'))));
    const { tracks } = await runExploration({ ...EMPTY_CRITERIA, text: 'cueca chilena', count: 10 });
    expect(tracks).toHaveLength(10);
    expect(tracks.some((t) => t.match?.near)).toBe(false);
    expect(search.mock.calls.map(([q]) => q)).not.toContain('cueca fusión');
  });
});

describe('lo que se le pide a la IA', () => {
  const input = { text: 'cueca chilena', popularity: 'any' as const, count: 10, touches: 'cueca' };
  it('distingue el estilo de lo que se inspira en él', () => {
    expect(buildPicksPrompt(input)).toContain('"touch": true');
    expect(buildPicksPrompt({ ...input, touchOnly: true })).not.toContain('"touch"');
    expect(buildPicksPrompt({ ...input, touches: undefined })).not.toContain('touch');
    expect(sanitizeJob({ task: 'picks', input: { ...input, touchOnly: true } })!.input).toMatchObject({ touches: 'cueca', touchOnly: true });
  });
  it('lee la marca de cada canción', () => {
    const picks: AiPick[] = [];
    new PicksReader(undefined, (p) => picks.push(p)).push('{"picks":[{"artist":"A","title":"B","touch":true},{"artist":"C","title":"D","touch":false}]}');
    expect(picks.map((p) => p.touch)).toEqual([true, undefined]);
  });
});
