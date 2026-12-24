import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_LIBRARY, mergeLibrary, normalizeLibrary, trimForSync } from '@/lib/librarySync';
import type { LibraryData } from '@/stores/library';
import type { Track } from '@shared/types';

const { syncLibrary } = vi.hoisted(() => ({ syncLibrary: vi.fn(async (data: unknown) => data) }));
vi.mock('@/platform/bridge', () => ({
  bridge: {
    platform: 'linked',
    desk: {
      state: () => ({ paired: true, online: true }),
      check: async () => ({ paired: true, online: true }),
      onChange: () => () => undefined,
      syncLibrary,
    },
    accounts: { get: async () => ({}), onChange: () => () => undefined },
    ai: { status: async () => ({ providers: [] }), onDelta: () => () => undefined },
    player: { onState: () => () => undefined, onCommand: () => () => undefined },
    system: {},
  },
  errorMessage: (e: unknown) => String(e),
  hasAccounts: false,
}));
vi.mock('@/stores/accounts', () => ({ useAccounts: { getState: () => ({ refresh: async () => undefined, refreshAi: async () => undefined }) } }));
vi.mock('@/stores/player', () => ({ usePlayer: { getState: () => ({}) } }));

const track = (id: string): Track => ({ id, title: id, artist: 'A' });
const NOW = 1_800_000_000_000;
const AHEAD = NOW + 3_600_000;
const DAY = 24 * 3600_000;

async function library() {
  const { useLibrary, libraryData } = await import('@/stores/library');
  useLibrary.setState({ ...EMPTY_LIBRARY });
  return { useLibrary, libraryData };
}

describe('marcas con relojes que no coinciden', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const entry = { id: 'e1', name: 'Lista', createdAt: AHEAD, criteria: { text: '', countryCode: '', scene: '', decade: '', popularity: 'any' as const, count: 20 }, tracks: [] };
  const other: Partial<LibraryData> = { saved: [entry], favorites: [track('a')], stamps: { 'saved:e1': AHEAD, 'fav:a': AHEAD } };

  it('borrar una lista o una favorita marcada por un reloj adelantado no se deshace', async () => {
    const { useLibrary, libraryData } = await library();
    useLibrary.getState().replaceData(mergeLibrary(libraryData(), other));
    useLibrary.getState().removeExploration('e1');
    useLibrary.getState().toggleFavorite(track('a'));
    const merged = mergeLibrary(libraryData(), other);
    expect(merged.saved).toEqual([]);
    expect(merged.favorites).toEqual([]);
  });

  it('volver a marcar, restaurar o renombrar también gana', async () => {
    const { useLibrary, libraryData } = await library();
    const gone: Partial<LibraryData> = { removed: { 'saved:e1': AHEAD + 5, 'fav:a': AHEAD + 5 } };
    useLibrary.getState().replaceData(mergeLibrary(libraryData(), gone));
    useLibrary.getState().restoreExploration(entry);
    useLibrary.getState().toggleFavorite(track('a'));
    const merged = mergeLibrary(libraryData(), gone);
    expect(merged.saved).toHaveLength(1);
    expect(merged.favorites).toHaveLength(1);

    useLibrary.getState().replaceData(mergeLibrary({}, other));
    useLibrary.getState().renameExploration('e1', 'Nuevo');
    expect(mergeLibrary(other, libraryData()).saved[0].name).toBe('Nuevo');
  });

  it('vaciar el historial borra también lo anotado por un reloj adelantado', async () => {
    const { useLibrary, libraryData } = await library();
    const theirs: Partial<LibraryData> = { history: [{ track: track('h'), playedAt: AHEAD }] };
    useLibrary.getState().replaceData(mergeLibrary(libraryData(), theirs));
    useLibrary.getState().clearHistory();
    expect(mergeLibrary(libraryData(), theirs).history).toEqual([]);
  });

  it('vaciar con el otro reloj adelantado no se traga lo que suene después', async () => {
    const { useLibrary, libraryData } = await library();
    const theirs: Partial<LibraryData> = { history: [{ track: track('h'), playedAt: AHEAD }] };
    useLibrary.getState().replaceData(mergeLibrary(libraryData(), theirs));
    useLibrary.getState().clearHistory();
    vi.advanceTimersByTime(1000);
    useLibrary.getState().addHistory(track('nueva'));
    const merged = mergeLibrary(libraryData(), theirs);
    expect(merged.history.map((h) => h.track.id)).toEqual(['nueva']);
    expect(mergeLibrary(theirs, merged).history.map((h) => h.track.id)).toEqual(['nueva']);
  });

  it('con una marca de vaciado adelantada, lo que suena aquí se anota después de ella, en orden', async () => {
    const { useLibrary, libraryData } = await library();
    const cleared: Partial<LibraryData> = { historyClearedAt: AHEAD };
    useLibrary.getState().replaceData(mergeLibrary(libraryData(), cleared));
    for (const id of ['a', 'b', 'a']) {
      useLibrary.getState().addHistory(track(id));
      vi.advanceTimersByTime(1000);
    }
    // El teléfono repite lo que sonó con la pantalla apagada: no se duplica.
    useLibrary.getState().addHistory(track('b'), NOW + 1000);
    const merged = mergeLibrary(libraryData(), cleared);
    expect(merged.history.map((h) => h.track.id)).toEqual(['a', 'b', 'a']);
  });

  it('vaciar dos veces con la marca adelantada no se traga la misma canción si vuelve a sonar', async () => {
    const { useLibrary, libraryData } = await library();
    const cleared: Partial<LibraryData> = { historyClearedAt: AHEAD };
    useLibrary.getState().replaceData(mergeLibrary(libraryData(), cleared));
    useLibrary.getState().addHistory(track('a'));
    const before = libraryData();
    useLibrary.getState().clearHistory();
    vi.advanceTimersByTime(1000);
    useLibrary.getState().addHistory(track('a'));
    expect(mergeLibrary(libraryData(), before).history.map((h) => h.track.id)).toEqual(['a']);
  });

  it('las marcas del historial no expulsan a las de favoritas, y se sueltan cuando el vaciado ya las cubre', () => {
    const plays = Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`play:x@${AHEAD + i}`, NOW]));
    const removed = { 'fav:a': NOW - DAY, ...plays };
    expect(mergeLibrary({ removed }, {}, NOW).removed['fav:a']).toBe(NOW - DAY);
    expect(mergeLibrary({ removed, historyClearedAt: AHEAD + 5999 }, {}, NOW).removed).toEqual({ 'fav:a': NOW - DAY });
  });

  it('un aparato que vuelve al año no resucita lo borrado', () => {
    const old = { favorites: [track('a')], stamps: { 'fav:a': NOW - 500 * DAY } };
    const merged = mergeLibrary({ removed: { 'fav:a': NOW - 400 * DAY } }, {}, NOW);
    expect(mergeLibrary(merged, old, NOW).favorites).toEqual([]);
  });

  it('las marcas de borrado tienen tope: se quedan las más nuevas', () => {
    const removed = Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`fav:${i}`, NOW - 6000 + i]));
    const out = mergeLibrary({ removed }, {}, NOW).removed;
    expect(Object.keys(out)).toHaveLength(5000);
    expect(out['fav:5999']).toBeDefined();
    expect(out['fav:0']).toBeUndefined();
  });

  it('si no cabe, avisa en vez de soltar marcas de borrado: en la nube se reemplaza todo', () => {
    const removed = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`fav:${i}`, i + 1]));
    expect(() => trimForSync({ ...EMPTY_LIBRARY, removed }, 1000)).toThrow('superan los');
  });

  it('el aviso dice el límite de verdad', () => {
    const data = { ...EMPTY_LIBRARY, favorites: [track('x'.repeat(800_000))] };
    expect(() => trimForSync(data, 699_000)).toThrow('699 KB');
    expect(() => trimForSync({ ...EMPTY_LIBRARY, favorites: [track('x'.repeat(5_000_000))] })).toThrow('4 MB');
  });
});

describe('al ocultar el teléfono', () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const win = new EventTarget();
  let stop: () => void;

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW });
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', win);
    page.visibilityState = 'visible';
    await library();
    const { startDesk } = await import('@/stores/desk');
    stop = startDesk();
    await vi.advanceTimersByTimeAsync(10);
    syncLibrary.mockClear();
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const hide = () => {
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('pagehide'));
  };

  it('manda una sola vez lo que esperaba', async () => {
    const { useLibrary } = await import('@/stores/library');
    useLibrary.getState().toggleFavorite(track('a'));
    hide();
    await vi.advanceTimersByTimeAsync(10);
    expect(syncLibrary).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(syncLibrary).toHaveBeenCalledTimes(1);
  });

  it('tras un aviso de que no cabe, al borrar lo que sobra vuelve a sincronizar', async () => {
    const { useLibrary } = await import('@/stores/library');
    const huge = { ...track('grande'), title: 'x'.repeat(5_000_000) };
    useLibrary.getState().toggleFavorite(huge);
    hide();
    await vi.advanceTimersByTimeAsync(10);
    expect(syncLibrary).not.toHaveBeenCalled();
    page.visibilityState = 'visible';
    useLibrary.getState().toggleFavorite(huge);
    hide();
    await vi.advanceTimersByTimeAsync(10);
    expect(syncLibrary).toHaveBeenCalledTimes(1);
  });

  it('sin cambios pendientes no manda nada', async () => {
    hide();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(syncLibrary).not.toHaveBeenCalled();
  });

  it('lo cambiado mientras viajaba la biblioteca sale después, no se pierde', async () => {
    const { useLibrary } = await import('@/stores/library');
    let arrive = () => undefined as void;
    syncLibrary.mockImplementationOnce((data) => new Promise((resolve) => (arrive = () => resolve(data))));
    useLibrary.getState().toggleFavorite(track('a'));
    await vi.advanceTimersByTimeAsync(6000);
    useLibrary.getState().toggleFavorite(track('b'));
    hide();
    arrive();
    await vi.advanceTimersByTimeAsync(10);
    expect(syncLibrary).toHaveBeenCalledTimes(2);
    expect((syncLibrary.mock.calls[1][0] as LibraryData).favorites.map((t) => t.id)).toContain('b');
  });

  it('normaliza una copia corrupta sin romper mergeLibrary', async () => {
    const bad = { favorites: 'no-es-array', history: null, saved: 123, artistCountry: ['CL'], stamps: null, removed: 'x', historyClearedAt: -5 } as unknown as Partial<LibraryData>;
    const clean = normalizeLibrary(bad);
    expect(clean.favorites).toEqual([]);
    expect(clean.history).toEqual([]);
    expect(clean.saved).toEqual([]);
    expect(clean.artistCountry).toEqual({});
    expect(clean.stamps).toEqual({});
    expect(clean.removed).toEqual({});
    expect(clean.historyClearedAt).toBe(0);
    expect(mergeLibrary(bad, { favorites: [track('ok')] }).favorites.map((t) => t.id)).toEqual(['ok']);
  });
});

describe('lo que se sube es estable', () => {
  it('con más países de los que caben, dos vueltas seguidas suben lo mismo', () => {
    const many = Object.fromEntries(Array.from({ length: 7000 }, (_, i) => [`artista ${(i * 7919) % 7000}`, 'CL']));
    const local = normalizeLibrary({ artistCountry: many });
    const up = trimForSync(local);
    const again = trimForSync(mergeLibrary(local, up, 1));
    expect(Object.keys(again.artistCountry)).toEqual(Object.keys(up.artistCountry));
    expect(Object.keys(up.artistCountry)).toHaveLength(5000);
  });

  it('una nota con una clave muy larga conserva su clave', () => {
    const key = `track:apple:${'a'.repeat(300)}`;
    expect(normalizeLibrary({ notes: { [key]: { text: 'hola', updatedAt: 1 } } }).notes).toHaveProperty([key]);
  });
});
