import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';

const findTaste = vi.fn();
vi.mock('@/lib/taste', () => ({ findTaste: (...args: unknown[]) => findTaste(...args) }));
// Por defecto, YouTube Music tiene todo lo que se le pide.
const search = vi.fn();
const artistSongs = vi.fn();
const artists = vi.fn();
vi.mock('@/platform/bridge', () => ({
  bridge: { platform: 'web', player: {}, ytm: { search: (...a: unknown[]) => search(...a), artistSongs: (...a: unknown[]) => artistSongs(...a) }, catalog: { artists: (...a: unknown[]) => artists(...a) } },
  errorMessage: String,
}));
const has = async (query: string) => { const [artist, title] = [query.slice(0, query.length / 2), query.slice(query.length / 2 + 1)]; return [{ id: `yt:${query}`, videoId: `v-${query}`, title, artist, kind: 'song' }]; };
vi.mock('@/stores/player', () => {
  let state = { queue: [] as Track[], label: '' };
  return { usePlayer: { getState: () => state, setState: (next: object) => void (state = { ...state, ...next }) } };
});

import { countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { findAll, growQueue, songOf, songsOf, type Found } from '@/lib/sceneSongs';
import { ACCENTS, isAccent, tabletopColor } from '@/lib/tabletopAccent';
import { scenesByPlace, scenesToHear } from '@/lib/timeDial';
import { usePlayer } from '@/stores/player';

const taste = (artist: string, title = artist) => ({ song: { url: `u:${artist}:${title}`, title, artist }, track: { id: `apple:${artist}-${title}`, title, artist } as Track });
beforeEach(() => {
  findTaste.mockReset();
  search.mockReset().mockImplementation(has);
  artistSongs.mockReset().mockResolvedValue([]);
  artists.mockReset().mockResolvedValue([]);
});

describe('canciones de los modos', () => {
  it('nunca pone el nombre del estilo: sin una canción comprobada, no hay canción', async () => {
    findTaste.mockResolvedValue(null);
    expect(await songOf({ code: 'CL', style: 'Post-punk chileno' }, { elsewhere: true })).toBeNull();
  });

  it('si de esa escena no hay nada, vale otra del mismo país y dice cuál es', async () => {
    findTaste.mockImplementation(async (_b: unknown, of: { style: string }) => (of.style === 'Cueca' ? taste('Violeta') : null));
    expect((await songOf({ code: 'CL', style: 'Post-punk chileno' }, { elsewhere: true }))?.want).toEqual({ code: 'CL', style: 'Cueca' });
    expect(await songOf({ code: 'CL', style: 'Post-punk chileno' })).toBeNull();
  });

  it('con un año, nunca cae en una canción de hoy: si nada es de entonces, no hay', async () => {
    findTaste.mockImplementation(async (_b: unknown, _of: unknown, { years, active }: { years?: object; active?: object }) => (years || active ? null : taste('De hoy')));
    expect(await songOf({ code: 'ID', style: 'Dangdut' }, { years: { from: 1964, to: 1972 } })).toBeNull();
  });

  it('lo que no está en YouTube Music no se muestra: se prueba con otra canción', async () => {
    const all = [taste('Ausente'), taste('Presente')];
    findTaste.mockImplementation(async (_b: unknown, _of: unknown, { skip }: { skip?: Set<string> }) => all.find((t) => !skip?.has(t.song.url)) ?? null);
    search.mockImplementation(async (query: string) => (query.startsWith('Ausente') ? [] : has(query)));
    const found = await songOf({ code: 'CL', style: 'Cueca' });
    expect(found?.track).toMatchObject({ artist: 'Presente', videoId: 'v-Presente Presente' });
  });

  it('si YouTube no contesta, la canción se queda: no contestar no es no tenerla', async () => {
    findTaste.mockResolvedValue(taste('Sin respuesta'));
    search.mockRejectedValue(new Error('429'));
    expect((await songOf({ code: 'CL', style: 'Cueca' }))?.track.artist).toBe('Sin respuesta');
  });

  it('cuando Apple no tiene la escena, sale del canal de un artista de ahí que hace eso', async () => {
    findTaste.mockResolvedValue(null);
    const tags = SCENES.CL.find((s) => s.label === 'Post-punk chileno')!.tags!;
    artists.mockResolvedValue([{ name: 'Banda', countryCode: 'CL', tags: tags, youtubeIds: ['UCx'], source: 'wikidata' }]);
    artistSongs.mockResolvedValue([{ id: 'yt:1', videoId: 'uno', title: 'Una canción', artist: 'Banda', kind: 'song', durationSec: 200 }]);
    expect(await songOf({ code: 'CL', style: 'Post-punk chileno' })).toMatchObject({ track: { videoId: 'uno', countryCode: 'CL' }, want: { style: 'Post-punk chileno' } });
  });

  it('una caída de la red cuenta como que no hay, no rompe el modo', async () => {
    findTaste.mockRejectedValue(new Error('sin conexión'));
    expect(await songOf({ code: 'CL', style: 'Cueca' })).toBeNull();
  });

  it('reúne artistas distintos y avisa de cada uno en cuanto llega', async () => {
    const all = [taste('A', '1'), taste('A', '2'), taste('B'), taste('C')];
    findTaste.mockImplementation(async (_b: unknown, _of: unknown, { skip }: { skip?: Set<string> }) => all.find((t) => !skip?.has(t.song.url)) ?? null);
    const seen: number[] = [];
    const list = await songsOf({ code: 'CL', style: 'Cueca' }, 3, (soFar) => seen.push(soFar.length));
    expect(list.map((f) => f.track.artist)).toEqual(['A', 'B', 'C']);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('al salir del modo deja de buscar', async () => {
    let alive = true;
    const find = vi.fn(async () => { alive = false; return { ...taste('A'), want: { code: 'CL', style: 'x' } } as Found; });
    const onFound = vi.fn();
    await findAll([1, 2, 3, 4, 5, 6, 7], find, onFound, () => alive);
    expect(find.mock.calls.length).toBeLessThanOrEqual(3);
    expect(onFound).not.toHaveBeenCalled();
  });

  it('agranda solo la cola que ya suena con ese nombre, sin repetir', () => {
    usePlayer.setState({ queue: [taste('A').track], label: 'Viaje' });
    growQueue('Otra cosa', [taste('B').track]);
    expect(usePlayer.getState().queue).toHaveLength(1);
    growQueue('Viaje', [taste('A').track, taste('B').track]);
    expect(usePlayer.getState().queue.map((t) => t.artist)).toEqual(['A', 'B']);
  });
});

describe('dial de época', () => {
  it('no escribe un género antes de que existiera', () => {
    expect([...scenesByPlace(1930).values()].flat()).not.toContain('Hip hop');
    expect([...scenesByPlace(1995).values()].flat()).toContain('Hip hop');
  });

  it('lo que se oye viene de países y continentes distintos', () => {
    const scenes = scenesToHear(1972, 6);
    expect(scenes).toHaveLength(6);
    expect(new Set(scenes.map((s) => s.countryCode)).size).toBe(6);
    expect(new Set(scenes.map((s) => countryByCode(s.countryCode)!.continent)).size).toBeGreaterThanOrEqual(4);
    for (const s of scenes) expect(SCENES[s.countryCode].some((x) => x.label === s.label)).toBe(true);
  });
});

describe('colores de Sobremesa', () => {
  /** Contraste WCAG entre dos colores `#rrggbb`. */
  const contrast = (a: string, b: string) => {
    const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };

  it('todos se leen sobre el fondo y con su tinta encima, en oscuro y en claro', () => {
    for (const { id } of ACCENTS) {
      for (const light of [false, true]) {
        const color = tabletopColor(id, light)!;
        expect(contrast(color.accent, light ? '#f6f4ef' : '#0a0d10'), `${id} ${light}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(color.accent, color.ink), `${id} tinta`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('un valor guardado que ya no existe no se acepta', () => {
    expect(isAccent('cover')).toBe(true);
    expect(isAccent('fucsia')).toBe(false);
    expect(tabletopColor('cover', false)).toBeNull();
  });
});
