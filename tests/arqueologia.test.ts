import { describe, expect, it, vi } from 'vitest';
import type { ArchiveItem, ArchiveSummary } from '@shared/archiveOrg';
import type { CrateDisc } from '@shared/crates';
import type { ArchivalRelease } from '@shared/musicbrainz';
import { ARCHIVAL_LABELS, findArchivalLabel } from '@/data/archivalLabels';
import {
  digArchaeology,
  exploreLabel,
  scoreRarity,
  splitByPlayability,
  toPlayableTrack,
  type ArchaeologyBridge,
} from '@/lib/archaeology';
import { createArchiveAudio, type ArchiveAudioElement, type ArchiveAudioView } from '@/lib/archiveAudio';
import { claimAudio, currentAudioOwner, releaseAudio } from '@/lib/audioFocus';

function fakeAudio(): ArchiveAudioElement & { emit(type: string): void; playMock: ReturnType<typeof vi.fn>; pauseMock: ReturnType<typeof vi.fn> } {
  const listeners = new Map<string, Set<() => void>>();
  const playMock = vi.fn(async () => {
    el.paused = false;
  });
  const pauseMock = vi.fn(() => {
    el.paused = true;
  });
  const el = {
    src: '',
    currentTime: 0,
    duration: 185,
    volume: 1,
    muted: false,
    paused: true,
    playMock,
    pauseMock,
    play: playMock,
    pause: pauseMock,
    removeAttribute(name: string) {
      if (name === 'src') el.src = '';
    },
    load: vi.fn(),
    addEventListener(type: string, listener: () => void) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
    emit(type: string) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
  };
  return el;
}

const sampleArchive = (overrides: Partial<ArchiveSummary> = {}): ArchiveSummary => ({
  id: '78_cumbia-vieja',
  title: 'Cumbia Vieja',
  artist: 'Orquesta del Puerto',
  year: 1954,
  label: 'Discos Fuentes',
  collection: 'georgeblood',
  imageUrl: 'https://archive.org/services/img/78_cumbia-vieja',
  detailsUrl: 'https://archive.org/details/78_cumbia-vieja',
  ...overrides,
});

const sampleCrate = (overrides: Partial<CrateDisc> = {}): CrateDisc => ({
  id: 9012,
  artist: 'Conjunto del Sur',
  title: 'Noche en Cartagena',
  year: 1968,
  label: 'Discos Fuentes',
  countryCode: 'CO',
  tags: ['cumbia'],
  songs: [{ videoId: 'abc12345678', seconds: 210, title: 'Noche en Cartagena' }],
  ...overrides,
});

const sampleMb = (overrides: Partial<ArchivalRelease> = {}): ArchivalRelease => ({
  id: 'mb-1',
  artist: 'Los Ecos',
  title: 'Grabación Única',
  year: 1971,
  countryCode: 'PE',
  label: 'Vampisoul',
  catalogNumber: 'VS-001',
  format: '7" Vinyl',
  editionsCount: 1,
  url: 'https://musicbrainz.org/release-group/mb-1',
  ...overrides,
});

describe('directorio curado de sellos históricos', () => {
  it('incluye los 10 sellos históricos con URL HTTPS verificables', () => {
    expect(ARCHIVAL_LABELS).toHaveLength(10);
    for (const label of ARCHIVAL_LABELS) {
      expect(label.name.length).toBeGreaterThan(2);
      expect(label.countryCode).toMatch(/^[A-Z]{2}$/);
      expect(label.originYear).toBeGreaterThanOrEqual(1900);
      expect(label.url).toMatch(/^https:\/\//);
    }
    expect(findArchivalLabel('discos fuentes')?.id).toBe('discos-fuentes');
    expect(findArchivalLabel('Ocora Radio France')?.id).toBe('ocora');
    expect(findArchivalLabel('sello-inexistente')).toBeUndefined();
  });
});

describe('puntuación factual de rareza (sin IA)', () => {
  it('puntúa edición única, formato físico, antigüedad, catálogo y sin digitalizar', () => {
    const rare = scoreRarity({
      year: 1942,
      format: '78 rpm Shellac',
      collection: '78rpm',
      editionsCount: 1,
      catalogNumber: 'DF-101',
      playable: null,
    });
    const common = scoreRarity({
      year: 1994,
      format: 'Digital',
      editionsCount: 8,
      playable: { kind: 'youtube', videoId: 'vid', track: { id: 'yt:vid', title: 'T', artist: 'A' } },
    });

    expect(rare.score).toBe(100);
    expect(rare.reasons.some((r) => r.includes('Edición única'))).toBe(true);
    expect(rare.reasons.some((r) => r.includes('78 RPM'))).toBe(true);
    expect(rare.reasons.some((r) => r.includes('1945'))).toBe(true);
    expect(rare.reasons.some((r) => r.includes('Sin audio'))).toBe(true);
    expect(rare.reasons.some((r) => r.includes('DF-101'))).toBe(true);
    expect(common.score).toBe(5);
  });

  it('ignora cualquier campo de IA o certeza inventada al calcular la rareza', () => {
    const base = scoreRarity({ year: 1980, playable: null });
    const withAiFields = scoreRarity({
      year: 1980,
      playable: null,
      ...({ aiScore: 99, certainty: 'alta', rarityGuess: 100 } as Record<string, unknown>),
    } as Parameters<typeof scoreRarity>[0]);

    expect(withAiFields.score).toBe(base.score);
    expect(withAiFields.reasons).toEqual(base.reasons);
  });
});

describe('cámaras de Arqueología y exploración de sellos', () => {
  it('excava la cámara 78rpm consultando solo colecciones de preservación en Internet Archive', async () => {
    const search = vi.fn(async () => [sampleArchive()]);
    const bridge: ArchaeologyBridge = { archive: { search } };

    const items = await digArchaeology('78rpm', { countryCode: 'CO', yearFrom: 1930, yearTo: 1960 }, bridge);
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        country: 'Colombia',
        yearFrom: 1930,
        yearTo: 1960,
        collections: ['georgeblood', '78rpm', 'unlockedrecordings', 'folkscanomy_music'],
      }),
    );
    expect(items).toHaveLength(1);
    expect(items[0].playable).toEqual({ kind: 'archive', archiveId: '78_cumbia-vieja' });
    expect(items[0].rarityScore).toBeGreaterThan(50);
  });

  it('excava la cámara single-edition combinando MusicBrainz (editionsCount === 1), Discogs e indie', async () => {
    const archivalReleases = vi.fn(async () => [
      sampleMb({ id: 'single-1', editionsCount: 1 }),
      sampleMb({ id: 'many-2', title: 'Reedición Popular', editionsCount: 12 }),
    ]);
    const archaeology = vi.fn(async () => [sampleCrate()]);
    const releases = vi.fn(async () => [
      { artist: 'Banda Local', title: 'Cinta 01', date: '1988-05-01', url: 'https://bandcamp.com/album/cinta-01' },
    ]);
    const bridge: ArchaeologyBridge = {
      musicbrainz: { archivalReleases },
      crates: { archaeology },
      indie: { releases },
    };

    const items = await digArchaeology('single-edition', { countryCode: 'PE', yearFrom: 1960, yearTo: 1990 }, bridge);
    expect(items.some((i) => i.id === 'mb:single-1')).toBe(true);
    expect(items.some((i) => i.id === 'mb:many-2')).toBe(false);
    expect(items.some((i) => i.id === 'discogs:9012')).toBe(true);
    expect(items.some((i) => i.artist === 'Banda Local')).toBe(true);
    expect(releases).toHaveBeenCalledWith({ countryCode: 'PE', order: 'rand' });
  });

  it('excava la cámara labels reutilizando exploreLabel, deduplica y tolera fallos parciales', async () => {
    const bridge: ArchaeologyBridge = {
      crates: { byLabel: vi.fn(async () => [sampleCrate()]) },
      musicbrainz: { labelReleases: vi.fn(async () => { throw new Error('sin conexión'); }) },
      archive: {
        search: vi.fn(async () => [
          sampleArchive({ id: 'dup-1', title: 'Noche en Cartagena', artist: 'Conjunto del Sur' }),
          sampleArchive({ id: 'uniq-2', title: 'Porro Antiguo', artist: 'Banda Sabanera' }),
        ]),
      },
    };

    const viaChamber = await digArchaeology('labels', { label: 'Discos Fuentes' }, bridge);
    const viaHelper = await exploreLabel('Discos Fuentes', bridge);
    expect(viaChamber).toHaveLength(2);
    expect(viaHelper).toHaveLength(2);
    const merged = viaHelper.find((i) => i.title === 'Noche en Cartagena');
    expect(merged?.evidence.some((e) => e.label.includes('Discos Fuentes'))).toBe(true);
    expect(merged?.evidence.some((e) => e.label.includes('Discogs'))).toBe(true);
    expect(merged?.evidence.some((e) => e.label.includes('Internet Archive'))).toBe(true);
  });

  it('excava la cámara undigitized separando solo discos sin canciones y referencias de MusicBrainz', async () => {
    const bridge: ArchaeologyBridge = {
      crates: {
        archaeology: vi.fn(async () => [
          sampleCrate({ id: 1, title: 'Con Video', songs: [{ videoId: '12345678901', seconds: 100, title: 'A' }] }),
          sampleCrate({ id: 2, title: 'Solo Vinilo', songs: [] }),
        ]),
      },
      musicbrainz: { archivalReleases: vi.fn(async () => [sampleMb({ id: 'mb-un', title: 'Sin Stream' })]) },
    };

    const items = await digArchaeology('undigitized', { yearFrom: 1950, yearTo: 1985 }, bridge);
    const { playable, undigitized } = splitByPlayability(items);
    expect(playable).toHaveLength(0);
    expect(undigitized).toHaveLength(2);
    expect(undigitized.map((i) => i.title).sort()).toEqual(['Sin Stream', 'Solo Vinilo']);
  });

  it('divide piezas reproducibles de no digitalizadas y genera Track para YouTube', () => {
    const ytItem = {
      id: 'discogs:1',
      title: 'A',
      artist: 'B',
      playable: { kind: 'youtube' as const, videoId: 'vid12345678', track: { id: 'yt:vid12345678', title: 'A', artist: 'B', videoId: 'vid12345678' } },
      rarityScore: 30,
      rarityReasons: [],
      evidence: [],
    };
    const docItem = {
      id: 'mb:1',
      title: 'C',
      artist: 'D',
      playable: null,
      rarityScore: 50,
      rarityReasons: [],
      evidence: [],
    };
    const split = splitByPlayability([ytItem, docItem]);
    expect(split.playable).toHaveLength(1);
    expect(split.undigitized).toHaveLength(1);
    expect(toPlayableTrack(ytItem)?.videoId).toBe('vid12345678');
    expect(toPlayableTrack(docItem)).toBeNull();
  });
});

describe('reproductor de Internet Archive y foco único de audio', () => {
  it('resuelve streamUrl con archive.item, reutiliza un único <audio> y reclama/libera audioFocus', async () => {
    const el = fakeAudio();
    const createAudio = vi.fn(() => el);
    const resolveItem = vi.fn(async (id: string): Promise<ArchiveItem> => ({
      ...sampleArchive({ id }),
      streamUrl: `https://archive.org/download/${id}/track.mp3`,
      durationSec: 185,
    }));
    const pauseOthers = vi.fn();
    const otherStop = vi.fn();
    const views: ArchiveAudioView[] = [];

    // Otra fuente tenía el foco de audio antes de iniciar Archive.
    claimAudio('taste', otherStop);
    expect(currentAudioOwner()).toBe('taste');

    const engine = createArchiveAudio({
      createAudio,
      resolveItem,
      volume: () => 0.7,
      claim: (stop) => claimAudio('archive', stop),
      release: () => releaseAudio('archive'),
      pauseOthers,
      onChange: (v) => views.push(v),
    });

    await engine.play({ id: '78_uno', title: 'Uno', artist: 'A' });
    expect(otherStop).toHaveBeenCalledTimes(1);
    expect(pauseOthers).toHaveBeenCalledTimes(1);
    expect(currentAudioOwner()).toBe('archive');
    expect(resolveItem).toHaveBeenCalledWith('78_uno');
    expect(el.src).toBe('https://archive.org/download/78_uno/track.mp3');
    expect(el.volume).toBeCloseTo(0.7);
    expect(engine.view().status).toBe('playing');

    // Al cambiar de pista reutiliza el mismo elemento <audio>.
    await engine.play({ id: '78_dos', title: 'Dos', artist: 'B', streamUrl: 'https://archive.org/download/78_dos/b.mp3' });
    expect(createAudio).toHaveBeenCalledTimes(1);
    expect(el.src).toBe('https://archive.org/download/78_dos/b.mp3');

    // Al terminar libera el árbitro de audio.
    el.emit('ended');
    expect(engine.view().status).toBe('ended');
    expect(currentAudioOwner()).toBeNull();

    // Si se inicia otro audio externo mientras suena Archive, se detiene limpiamente.
    await engine.play({ id: '78_tres', title: 'Tres', artist: 'C', streamUrl: 'https://archive.org/download/78_tres/c.mp3' });
    expect(currentAudioOwner()).toBe('archive');
    claimAudio('player', () => undefined);
    expect(engine.view().status).toBe('idle');
    expect(el.src).toBe('');
    expect(views.length).toBeGreaterThan(0);
    releaseAudio('player');
  });

  it('informa error y libera el foco si el registro no tiene audio MP3', async () => {
    const engine = createArchiveAudio({
      createAudio: () => fakeAudio(),
      resolveItem: vi.fn(async () => ({ ...sampleArchive(), streamUrl: undefined })),
      volume: () => 1,
      claim: (stop) => claimAudio('archive', stop),
      release: () => releaseAudio('archive'),
      onChange: () => undefined,
    });

    await engine.play({ id: 'sin-mp3', title: 'Sin audio', artist: 'X' });
    expect(engine.view().status).toBe('error');
    expect(engine.view().error).toContain('MP3');
    expect(currentAudioOwner()).toBeNull();
  });

  it('descarta resoluciones tardías si la persona cambia de hallazgo antes de recibir metadata', async () => {
    const el = fakeAudio();
    let finishFirst!: (value: ArchiveItem | null) => void;
    const resolveItem = vi.fn(
      (id: string) =>
        new Promise<ArchiveItem | null>((resolve) => {
          if (id === 'lenta') finishFirst = resolve;
          else resolve({ ...sampleArchive({ id }), streamUrl: 'https://archive.org/download/rapida/r.mp3' });
        }),
    );

    const engine = createArchiveAudio({
      createAudio: () => el,
      resolveItem,
      volume: () => 0.8,
      claim: (stop) => claimAudio('archive', stop),
      release: () => releaseAudio('archive'),
      onChange: () => undefined,
    });

    const first = engine.play({ id: 'lenta', title: 'Lenta', artist: 'A' });
    const second = engine.play({ id: 'rapida', title: 'Rapida', artist: 'B' });
    await second;
    finishFirst({ ...sampleArchive({ id: 'lenta' }), streamUrl: 'https://archive.org/download/lenta/l.mp3' });
    await first;

    expect(engine.view().item?.id).toBe('rapida');
    expect(el.src).toBe('https://archive.org/download/rapida/r.mp3');
  });
});
