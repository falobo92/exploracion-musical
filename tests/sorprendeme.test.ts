import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';
import { SCENES } from '@/data/scenes';
import { ERAS } from '@/data/sceneTraits';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { askSurprise } from '@/lib/askFirst';
import { runExploration } from '@/lib/exploreRun';
import { cacheClear } from '@/lib/cache';
import { sceneFitsDecade, useExplore } from '@/stores/explore';
import { useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { bridge } from '@/platform/bridge';

vi.mock('@/platform/device', () => ({ device: 'desktop' }));
vi.mock('@/platform/bridge', () => ({
  bridge: {
    platform: 'desktop',
    ai: {
      onDelta: vi.fn(),
      cancel: vi.fn(async () => {}),
      run: vi.fn(),
    },
    knowledge: { summary: vi.fn(async () => null) },
    ytm: {
      search: vi.fn(async () => []),
      searchPlaylists: vi.fn(async () => []),
      playlistTracks: vi.fn(async () => []),
      radio: vi.fn(async () => []),
      artistSongs: vi.fn(async () => []),
    },
    musicbrainz: {
      artists: vi.fn(async () => []),
      recordings: vi.fn(async () => []),
      locate: vi.fn(async () => null),
      identify: vi.fn(async () => ({})),
      areaCountries: vi.fn(async () => ({})),
    },
  },
  errorMessage: (err: Error) => err.message,
  isLoginError: () => false,
}));

const song = (id: string, artist: string, title: string, countryCode = 'CL'): Track => ({
  id,
  videoId: id,
  artist,
  title,
  durationSec: 210,
  kind: 'song',
  countryCode,
});

beforeEach(async () => {
  vi.clearAllMocks();
  await cacheClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  useAccounts.setState({ ai: { providers: [] }, accounts: { youtube: { connected: false }, spotify: { connected: false } } });
  useSettings.setState({ aiProvider: '', aiChoices: {}, aiWebScene: false });
  useExplore.setState({
    criteria: { ...EMPTY_CRITERIA, count: 5 },
    results: [],
    note: null,
    status: 'idle',
    progress: '',
    error: null,
    variant: 0,
    popularityPinned: false,
  });
  useUi.setState({ view: 'explore', asking: null, panel: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Sorpréndeme (flujo integral)', () => {
  it('respeta la ventana de ERAS cuando hay década activa', () => {
    expect(sceneFitsDecade('Amapiano', '1960')).toBe(false);
    expect(sceneFitsDecade('Amapiano', '2010')).toBe(true);
    expect(sceneFitsDecade('Tropicália', '1970')).toBe(true);
    expect(sceneFitsDecade('Tropicália', '1990')).toBe(false);
    // Sin entrada en ERAS se asume escena tradicional siempre vigente.
    expect(sceneFitsDecade('Tango', '1960')).toBe(true);
  });

  it('en Sudáfrica en los 60 nunca sortea Amapiano, Gqom ni Kwaito', async () => {
    const picked = new Set<string>();
    for (let i = 0; i < 12; i++) {
      useExplore.setState({ criteria: { ...EMPTY_CRITERIA, countryCode: 'ZA', decade: '1960', count: 5 } });
      await useExplore.getState().surprise();
      picked.add(useExplore.getState().criteria.scene);
    }
    expect(picked.has('Amapiano')).toBe(false);
    expect(picked.has('Gqom')).toBe(false);
    expect(picked.has('Kwaito')).toBe(false);
    expect(picked.has('Bubblegum')).toBe(false);
    expect(picked.has('Mbaqanga')).toBe(true);
  });

  it('no repite parejas (país, escena) en las últimas 16 sorpresas', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 16; i++) {
      useExplore.setState({ criteria: { ...EMPTY_CRITERIA, count: 5 } });
      await useExplore.getState().surprise();
      const { countryCode, scene } = useExplore.getState().criteria;
      expect(countryCode).toBeTruthy();
      expect(scene).toBeTruthy();
      const key = `${countryCode}::${scene}`;
      expect(seen.has(key), `Se repitió ${key} en el intento ${i + 1}`).toBe(false);
      seen.add(key);
    }
    expect(seen.size).toBe(16);
  });

  it('con IA activa igual sortea respaldo real de SCENES, muestra «Sorpresa: …» y llena si la IA falla', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.35);
    useAccounts.setState({
      ai: { providers: [{ id: 'chatgpt', label: 'ChatGPT', installed: true, signedIn: true, models: ['modelo'] }] },
    });
    useSettings.setState({ aiProvider: 'chatgpt', aiChoices: { chatgpt: { model: 'modelo', effort: 'low' } } });
    vi.mocked(bridge.ai.run).mockRejectedValueOnce(new Error('IA caída'));
    vi.mocked(bridge.ytm.search).mockImplementation(async () => {
      const { countryCode: code, scene } = useExplore.getState().criteria;
      const query = SCENES[code]?.find((s) => s.label === scene)?.query ?? '';
      const text = `${scene} ${query}`;
      const eraYear = ERAS[scene]?.[0];
      const beforeYear = text.match(/anterior a (\d{4})|pre[- ]?(\d{4})/i);
      const fullYear = text.match(/\b(19\d{2}|20\d{2})\b/)?.[1];
      const decade = text.match(/\b(\d{2})s\b/i)?.[1];
      const year = beforeYear
        ? String(Number(beforeYear[1] ?? beforeYear[2]) - 5)
        : fullYear
          ?? (decade ? `${Number(decade) >= 20 ? '19' : '20'}${decade.charAt(0)}5` : eraYear ? String(eraYear) : '1975');
      return [
        { ...song('fb1', 'Artista Respaldo', 'Tema Respaldo', code), year },
        { ...song('fb2', 'Otro Respaldo', 'Segundo Tema', code), year },
      ];
    });
    vi.mocked(bridge.musicbrainz.identify).mockImplementation(async (names) => {
      const { countryCode, scene } = useExplore.getState().criteria;
      const tags = SCENES[countryCode]?.find((s) => s.label === scene)?.tags ?? [];
      return Object.fromEntries(names.map((n) => [n.toLowerCase(), [{ name: n, countryCode, tags, score: 100 }]]));
    });

    const seenProgress: string[] = [];
    const unsubscribe = useExplore.subscribe((s) => {
      if (s.progress) seenProgress.push(s.progress);
    });
    await useExplore.getState().surprise();
    unsubscribe();

    const state = useExplore.getState();
    expect(seenProgress.some((p) => /^Sorpresa: /.test(p))).toBe(true);
    expect(state.criteria.countryCode).toBeTruthy();
    expect(SCENES[state.criteria.countryCode]?.some((s) => s.label === state.criteria.scene)).toBe(true);
    expect(state.note?.surprise).toBe(true);
    expect(state.results.length).toBeGreaterThan(0);
  });

  it('cuando meta llega con título y país real, hidrata note y no duplica meta.title como primer chip', async () => {
    useAccounts.setState({
      ai: { providers: [{ id: 'chatgpt', label: 'ChatGPT', installed: true, signedIn: true, models: ['modelo'] }] },
    });
    useSettings.setState({ aiProvider: 'chatgpt', aiChoices: { chatgpt: { model: 'modelo', effort: 'low' } } });
    const text = JSON.stringify({
      title: 'Rap japonés de los 90',
      interpretation: 'Hip hop subterráneo de Tokio',
      location: { countries: ['JP'], regions: ['Tokio'] },
      picks: [{ artist: 'Nujabes', title: 'Feather', country: 'JP' }],
      description: { summary: 'Ritmos cálidos.', sound: 'Muestras de jazz.', context: 'Tokio.' },
    });
    vi.mocked(bridge.ai.run).mockResolvedValueOnce({ text, model: 'modelo', ms: 10 });
    vi.mocked(bridge.ytm.search).mockResolvedValue([song('jp1', 'Nujabes', 'Feather', 'JP')]);

    const { note } = await runExploration(
      { ...EMPTY_CRITERIA, countryCode: 'PE', scene: 'Cumbia amazónica', count: 5 },
      { surprise: true },
    );
    expect(note.title).toBe('Rap japonés de los 90');
    expect(note.countries).toEqual(['JP']);
    expect(note.chips[0]).not.toBe('Rap japonés de los 90');
    expect(note.chips).not.toContain('Rap japonés de los 90');
    expect(note.chips).toContain('Japón');
    expect(note.chips).not.toContain('Perú');
  });

  it('again() tras una sorpresa repite esa misma sorpresa evitando artistas ya mostrados', async () => {
    useAccounts.setState({
      ai: { providers: [{ id: 'chatgpt', label: 'ChatGPT', installed: true, signedIn: true, models: ['modelo'] }] },
    });
    useSettings.setState({ aiProvider: 'chatgpt', aiChoices: { chatgpt: { model: 'modelo', effort: 'low' } } });
    useExplore.setState({
      criteria: { ...EMPTY_CRITERIA, countryCode: 'JP', scene: 'City pop', count: 5 },
      results: [song('s1', 'Tatsuro Yamashita', 'Sparkle', 'JP')],
      note: {
        title: 'City pop',
        interpretation: '',
        chips: ['Japón'],
        story: '',
        storyStatus: 'none',
        method: '',
        countries: ['JP'],
        surprise: true,
      },
      status: 'done',
    });
    vi.mocked(bridge.ai.run).mockResolvedValueOnce({
      text: JSON.stringify({
        title: 'City pop',
        picks: [{ artist: 'Mariya Takeuchi', title: 'Plastic Love', country: 'JP' }],
      }),
      model: 'modelo',
      ms: 10,
    });
    vi.mocked(bridge.ytm.search).mockResolvedValue([song('s2', 'Mariya Takeuchi', 'Plastic Love', 'JP')]);

    await useExplore.getState().again();

    const [job] = vi.mocked(bridge.ai.run).mock.calls[0]!;
    expect(job.task).toBe('picks');
    if (job.task === 'picks') {
      expect(job.input.country).toBe('JP');
      expect(job.input.scene).toBe('City pop');
      expect(job.input.avoidArtists).toContain('Tatsuro Yamashita');
    }
    expect(useExplore.getState().criteria.countryCode).toBe('JP');
    expect(useExplore.getState().criteria.scene).toBe('City pop');
  });

  it('askSurprise limpia país/área previos por defecto y los conserva con keepPlace: true', async () => {
    useExplore.setState({
      criteria: { ...EMPTY_CRITERIA, countryCode: 'CL', scene: 'Cueca', area: undefined, count: 5 },
    });
    const spy = vi.spyOn(useExplore.getState(), 'surprise').mockResolvedValue();

    askSurprise();
    expect(useExplore.getState().criteria.countryCode).toBe('');
    expect(useExplore.getState().criteria.scene).toBe('');
    expect(spy).toHaveBeenCalledTimes(1);

    useExplore.setState({
      criteria: { ...EMPTY_CRITERIA, countryCode: 'PE', scene: 'Chicha', count: 5 },
    });
    askSurprise({ keepPlace: true });
    expect(useExplore.getState().criteria.countryCode).toBe('PE');
    expect(useExplore.getState().criteria.scene).toBe('Chicha');
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
