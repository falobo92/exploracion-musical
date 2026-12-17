import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { runExploration } from '@/lib/exploreRun';
import { runAi } from '@/lib/ai';
import { useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { bridge } from '@/platform/bridge';

vi.mock('@/platform/bridge', () => ({
  bridge: {
    platform: 'desktop',
    ai: { onDelta: vi.fn(), cancel: vi.fn(async () => {}), run: vi.fn() },
    ytm: {
      search: vi.fn(async (q: string) => q === 'Candelabro Angel' ?
        [{ artist: 'Candelabro', title: 'Angel', year: '2025', id: 'yt:1', videoId: '1', kind: 'song' }] : []),
      searchPlaylists: async () => [],
    },
    musicbrainz: {
      artists: async () => [],
      identify: async () => ({ candelabro: [{ name: 'Candelabro', type: 'Group', countryCode: 'CL', begin: '2021', tags: ['rock'], score: 100 }] }),
    },
  },
  errorMessage: (err: Error) => err.message,
  isLoginError: () => false,
}));

const criteria = { ...EMPTY_CRITERIA, text: 'bandas chilenas de rock emergente entre 2024 y 2026', popularity: 'any' as const };
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  useAccounts.setState({ ai: { providers: [{ id: 'chatgpt', label: 'ChatGPT', installed: true, signedIn: true, models: ['modelo'] }] } });
  useSettings.setState({ aiProvider: 'chatgpt', aiChoices: { chatgpt: { model: 'retirado', effort: 'low' } } });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('hace una sola llamada con el modelo disponible y basa la nota en las canciones aceptadas', async () => {
  const text = [
    { t: 'meta', title: 'Rock de Chile', interpretation: 'Años 2020', countries: ['AR'] },
    { t: 'pick', artist: 'Candelabro', title: 'Angel', year: '2025', country: 'CL' },
    { t: 'pick', artist: 'Veterano', title: 'Antigua', year: '1976', country: 'CL' },
    { t: 'note', story: 'La escena independiente de Santiago.' },
  ].map((o) => JSON.stringify(o)).join('\n');
  vi.mocked(bridge.ai.run).mockResolvedValueOnce({ text, model: 'modelo', ms: 10 });
  const { tracks, note } = await runExploration(criteria);
  expect(bridge.ai.run).toHaveBeenCalledTimes(1);
  expect(bridge.ai.run).toHaveBeenCalledWith(expect.objectContaining({ task: 'picks' }), 'chatgpt', { model: '', effort: 'low' }, expect.any(String));
  expect(tracks).toHaveLength(1);
  expect(note.story).toContain('Santiago.\n\nPara empezar, escucha «Angel» de Candelabro (2025).');
  expect(note.story).not.toContain('Veterano');
  expect(note.countries).toEqual(['CL']);
  expect(note.interpretation).toContain('2024–2026');
  expect(note.storyStatus).toBe('done');
});

it('un modelo atascado se cancela sin esperar el cierre del proceso', async () => {
  vi.useFakeTimers();
  vi.mocked(bridge.ai.run).mockImplementationOnce(() => new Promise(() => {}));
  const result = runExploration(criteria);
  // ChatGPT (Codex) responde de una vez: se le da un minuto entero.
  await vi.advanceTimersByTimeAsync(60_001);
  const { tracks, note } = await result;
  expect(bridge.ai.cancel).toHaveBeenCalledTimes(1);
  expect(note.aiProblem).toContain('tardó demasiado');
  expect(note.storyStatus).toBe('none');
  expect(tracks).toEqual([]);
});

it('no inicia una petición si ya se canceló', async () => {
  await expect(runAi({ task: 'picks', input: criteria }, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
  expect(bridge.ai.run).not.toHaveBeenCalled();
});
