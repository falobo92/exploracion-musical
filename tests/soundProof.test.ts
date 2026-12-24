import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WikiDoc } from '@shared/wikiPages';
import type { Track } from '@shared/types';
import { albumKey, lineupOf, lineupKey, playsSound } from '@/lib/lineup';
import { creditsDeny, fitsSound, gatherFacts, noFacts, soundOf, withSound } from '@/lib/soundProof';
import { proven, trackTrust } from '@/lib/trust';
import { interpret } from '@/lib/interpret';

const page = (title: string, body: string, box = '| background = group_or_band'): WikiDoc => ({ title, lang: 'en', url: `https://en.wikipedia.org/wiki/${title}`, description: 'Band', text: `{{Infobox musical artist\n${box}\n}}\n'''${title}''' are a rock band.\n\n${body}\n[[Category:Musical groups]]` });
const guitar = { id: 'guitar' as const };
const how = (doc: WikiDoc, ask: Parameters<typeof playsSound>[1] = guitar) => playsSound(lineupOf(doc)!, ask).how;

describe('la formación según Wikipedia', () => {
  it('lee quién toca qué y distingue el bajo de la guitarra', () => {
    expect(how(page('Duo', '== Members ==\n* [[A B]] – lead vocals, drums\n* C D – bass guitar, synthesizer'))).toBe('none');
    expect(how(page('Trio', '== Members ==\n* A B – vocals, guitar\n* C D – drums'))).toBe('main');
  });

  it('una guitarra de paso no define al grupo, y nadie deduce ausencias de una lista a medias', () => {
    expect(how(page('X', '== Members ==\n* A – vocals, keyboards\n* B – drums\n=== Former members ===\n* C – guitar (1972)'))).toBe('some');
    expect(how(page('X', '== Members ==\n* A – vocals, keyboards\n* B – drums\n* Fulano\n* Mengano'))).toBe('unknown');
  });

  it('un grupo disuelto solo tiene antiguos integrantes: son los suyos', () => {
    expect(how(page('X', '== Former members ==\n* A – vocals, guitar\n* B – drums'))).toBe('main');
  });

  it('cree la frase que lo dice del grupo, no la que habla de un rato, un solo o un título', () => {
    expect(how(page('X', 'They are a noisy, guitarless trio.'))).toBe('none');
    expect(how(page('X', 'The record has no guitar solos.'))).toBe('unknown');
    expect(how(page('X', 'They toured without guitarist John Doe.'))).not.toBe('none');
    expect(how(page('X', `One year they played without guitar. ${'He bought a guitar. '.repeat(5)}`))).toBe('some');
  });

  it('a un solista no se le deduce la banda', () => {
    const solo = { ...page('Ana', '', '| background = solo_singer\n| instrument = Vocals, piano'), description: 'Singer' };
    expect(how(solo)).toBe('unknown');
  });
});

describe('veredicto por canción', () => {
  const c = interpret('rock sin guitarras').conditions!;
  const t = (more: Partial<Track> = {}): Track => ({ id: 'a', artist: 'Death from Above', title: 'Romantic Rights', ...more });
  const facts = (doc?: WikiDoc) => { const f = noFacts(); if (doc) f.lineups.set(lineupKey(t().artist), lineupOf(doc)); return f; };

  it('la fuente comprueba o contradice; la IA solo deja la canción por confirmar', () => {
    expect(soundOf(t(), c, facts(page('Death from Above', '== Members ==\n* A – vocals, drums\n* B – bass')))?.state).toBe('ok');
    expect(soundOf(t({ origin: 'ai' }), c, facts(page('Death from Above', '== Members ==\n* A – guitar\n* B – bass')))?.state).toBe('against');
    expect(soundOf(t({ origin: 'ai' }), c, facts())?.state).toBe('said');
  });

  it('sin ninguna señal queda fuera, y lo que la IA reconoce que lleva también', () => {
    expect(fitsSound(withSound(t(), c, facts()))).toBe(false);
    expect(fitsSound(withSound(t({ origin: 'ai', instruments: ['guitarra'], instrumentsSource: 'ai' }), c, facts()))).toBe(false);
  });

  it('los créditos de la grabación mandan; el bajo eléctrico no es una guitarra', () => {
    expect(creditsDeny(['drums', 'electric guitar'], c)?.state).toBe('against');
    expect(creditsDeny(['drums', 'bass guitar', 'electric bass guitar'], c)).toBeNull();
    expect(creditsDeny(['acoustic guitar'], interpret('rock sin guitarra eléctrica').conditions)).toBeNull();
  });

  it('de quien se busca por su nombre se juzga la canción, no el grupo', () => {
    const f = { ...facts(page('Death from Above', '== Members ==\n* A – guitar\n* B – bass')), named: true };
    expect(soundOf(t({ origin: 'ai' }), c, f)?.state).toBe('said');
  });

  it('duración y tempo se comprueban con su cifra', () => {
    const long = interpret('rock progresivo de más de 10 minutos').conditions!;
    expect(soundOf(t({ durationSec: 700 }), long, noFacts())?.state).toBe('ok');
    expect(soundOf(t({ durationSec: 200 }), long, noFacts())?.state).toBe('against');
    const fast = interpret('techno a 150 bpm').conditions!;
    expect(soundOf(t({ bpm: 150, bpmSource: 'verified' }), fast, noFacts())?.state).toBe('ok');
    expect(soundOf(t({ bpm: 75, bpmSource: 'verified' }), fast, noFacts())?.state).toBe('said');
    expect(soundOf(t({ bpm: 120, bpmSource: 'verified' }), fast, noFacts())?.state).toBe('against');
    expect(fitsSound(withSound(t(), fast, noFacts()))).toBe(true);
  });

  it('en la lista, lo que solo dice la IA va aparte con su aviso', () => {
    const asked = { conditions: c };
    const said = withSound(t({ origin: 'ai' }), c, facts());
    const sure = withSound(t(), c, facts(page('Death from Above', '== Members ==\n* A – vocals, drums\n* B – bass')));
    expect(proven([said, sure], asked).kept).toEqual([sure]);
    expect(trackTrust(said, asked)).toMatchObject({ level: 'partial', gap: expect.stringContaining('cómo suenan') });
  });
});

/* La búsqueda entera, sin red. */
const run = vi.hoisted(() => ({ songs: {} as Record<string, unknown[]>, pages: [] as unknown[], fail: false }));
vi.mock('@/platform/device', () => ({ device: 'desktop' }));
vi.mock('@/platform/bridge', () => ({
  bridge: {
    platform: 'desktop',
    ai: { onDelta: vi.fn(), cancel: vi.fn(), run: vi.fn() },
    knowledge: {
      summary: async () => null,
      pages: async (q: { titles?: string[]; search?: string }) => (run.pages as WikiDoc[]).filter((p) => (q.titles ? q.titles.includes(p.title) : /guitar/.test(q.search ?? '') && /guitarless/.test(p.text ?? ''))),
    },
    ytm: {
      search: async (q: string) => { if (run.fail) throw new Error('frenado'); return run.songs[q] ?? []; },
      artistSongs: async () => [], searchPlaylists: async () => [],
    },
    musicbrainz: { artists: async () => [], identify: async () => ({ 'heroes united band': [{ name: 'Heroes United Band', type: 'Group', countryCode: 'US', tags: ['rock'], score: 100 }] }) },
  },
  errorMessage: (e: Error) => e.message, isLoginError: () => false,
}));

describe('«rock sin guitarras», de principio a fin y sin IA', () => {
  beforeEach(async () => { (await import('@/lib/cache')).cacheClear(); run.fail = false; vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  const song = (id: string, artist: string, title: string) => ({ id: `yt:${id}`, videoId: id, artist, title, kind: 'song', durationSec: 200 });

  it('trae al grupo que lo cumple con su cita y deja fuera, con su motivo, al que lleva guitarra', async () => {
    const { runExploration } = await import('@/lib/exploreRun');
    const { EMPTY_CRITERIA } = await import('@/lib/discovery');
    run.pages = [
      page('Wax Chattels', 'They are a guitarless trio.', '| background = group_or_band\n| genre = [[Post-punk]], [[noise rock]]'),
      page('Heroes United Band', '== Members ==\n* A – vocals, guitar\n* B – drums'),
    ];
    run.songs = { 'Wax Chattels': [song('w', 'Wax Chattels', 'Glue')], 'rock synth': [song('g', 'Heroes United Band', 'Anthem')] };
    const shown: string[] = [];
    const { tracks, note } = await runExploration({ ...EMPTY_CRITERIA, text: 'rock sin guitarras', count: 10 }, { onPartial: (l) => shown.push(...l.map((t) => t.title)) });
    expect(tracks.map((t) => t.title)).toEqual(['Glue']);
    expect(tracks[0]).toMatchObject({ sound: { state: 'ok', source: 'wikipedia' }, genreSource: 'wikipedia' });
    expect(tracks[0].evidence?.sources.some((s) => s.quote?.includes('guitarless'))).toBe(true);
    expect(shown).not.toContain('Anthem');
    expect(note.leftOut?.find((r) => r.track.title === 'Anthem')?.why).toBe('sound');
  });

  it('si YouTube no contesta lo dice, en vez de dar a entender que no hay nada', async () => {
    const { runExploration } = await import('@/lib/exploreRun');
    const { EMPTY_CRITERIA } = await import('@/lib/discovery');
    run.fail = true;
    run.pages = ['Wax Chattels', 'Suddenly Tammy Band', 'Noisy Apes Collective'].map((n) => page(n, 'They are a guitarless trio.', '| background = group_or_band\n| genre = [[noise rock]]'));
    await expect(runExploration({ ...EMPTY_CRITERIA, text: 'rock sin guitarras', count: 10 })).rejects.toThrow(/YouTube/);
  });
});

describe('casos que encontró la revisión con Gemini', () => {
  const c = interpret('rock sin guitarras').conditions!;
  const box = '| background = group_or_band';

  it('una formación completa sin guitarra vale aunque el artículo repita la palabra', () => {
    expect(how(page('X', `They play without guitar. ${'Critics missed the guitars. '.repeat(5)}\n== Members ==\n* A – vocals, keyboards\n* B – drums`, box))).toBe('none');
  });

  it('lo que se cuenta del disco pesa más que lo que el grupo suele tocar', () => {
    const f = noFacts();
    f.lineups.set(lineupKey('Grupo Eléctrico'), lineupOf(page('Grupo Eléctrico', '== Members ==\n* A – vocals, guitar\n* B – drums')));
    const album: WikiDoc = { title: 'Teclas', lang: 'en', url: 'https://en.wikipedia.org/wiki/Teclas', description: '1999 album', text: "{{Infobox album\n| name = Teclas\n| type = studio\n| artist = [[Grupo Eléctrico]]\n}}\n'''''Teclas''''' is a studio album by [[Grupo Eléctrico]]. The album was made without guitars.\n[[Category:1999 albums]]" };
    f.albums.set(albumKey('Grupo Eléctrico', 'Teclas'), lineupOf(album));
    const t: Track = { id: 'a', artist: 'Grupo Eléctrico', title: 'Uno', album: 'Teclas' };
    expect(soundOf(t, c, f)?.state).toBe('said');
    expect(soundOf({ ...t, album: undefined }, c, f)?.state).toBe('against');
  });

  it('que falte el tempo no tira una canción que sí cumple lo demás', () => {
    const both = interpret('techno a 150 bpm sin guitarras').conditions!;
    const f = noFacts();
    f.lineups.set(lineupKey('Sin Cuerdas Eléctricas'), lineupOf(page('Sin Cuerdas Eléctricas', 'They are a guitarless trio.', box)));
    expect(fitsSound(withSound({ id: 'a', artist: 'Sin Cuerdas Eléctricas', title: 'Uno' }, both, f))).toBe(true);
  });
});

describe('casos que encontró la revisión independiente', () => {
  const members = (...lines: string[]) => page('X', `== Members ==\n${lines.map((l) => `* ${l}`).join('\n')}`);
  const asked = (text: string) => interpret(text).conditions!;

  it('un multiinstrumentista puede tocar lo que no se nombra', () => {
    expect(how(members('A – vocals', 'B – bass, multi-instrumentalist'))).toBe('unknown');
    expect(how(members('A – vocals', 'B – all other instruments, drums'))).toBe('unknown');
  });

  it('«vientos» incluye los de madera, y rapear es usar la voz', () => {
    const winds = asked('jazz sin vientos').without[0];
    expect(how(members('A – tenor saxophone', 'B – drums'), winds)).toBe('main');
    expect(how(members('A – clarinet, flute', 'B – drums'), winds)).toBe('main');
    expect(how(members('A – tenor saxophone', 'B – drums'), asked('jazz sin trompetas').without[0])).toBe('none');
    expect(how(members('A – rapping, keyboards', 'B – drums'), { id: 'voice' })).toBe('main');
  });

  it('«Live Wire» no es un concierto; «(Live at Wembley)» sí', () => {
    const live = asked('rock en vivo');
    const state = (title: string, album?: string) => soundOf({ id: 'a', artist: 'X', title, album }, live, noFacts())?.state;
    for (const title of ['Live Wire', 'Where I Live', 'Live Forever']) expect(state(title), title).toBe('missing');
    expect(state('Violet', 'Live Through This')).toBe('missing');
    for (const title of ['One (Live)', 'One (Live at Wembley)', 'One - Live', 'Uno (En Vivo)', 'One (Live 1999)']) expect(state(title), title).toBe('ok');
    expect(state('One', 'Live in Paris')).toBe('ok');
  });

  it('que nada diga «en vivo» no prueba que sea de estudio', () => {
    expect(soundOf({ id: 'a', artist: 'X', title: 'Uno' }, asked('rock que no sea en vivo'), noFacts())?.state).toBe('said');
  });

  it('con muchas canciones pregunta por todas una sola vez, y lo que falló se puede repetir', async () => {
    const seen: string[] = [];
    const bridge = { knowledge: { tempos: async (songs: Array<{ title: string }>) => { seen.push(...songs.map((s) => s.title)); return songs.map((s) => (s.title === 'n5' ? { failed: true as const } : null)); } } } as never;
    const tracks = Array.from({ length: 90 }, (_, i): Track => ({ id: `${i}`, artist: 'X', title: `n${i}` }));
    const facts = noFacts();
    await gatherFacts(bridge, tracks, asked('techno a 150 bpm'), facts);
    expect(new Set(seen).size).toBe(90);
    seen.length = 0;
    await gatherFacts(bridge, tracks, asked('techno a 150 bpm'), facts);
    expect(seen).toEqual(['n5']);
  });
});

describe('pruebas que parecían buenas y no lo eran', () => {
  it('quedarse sin guitarra un año no vale para los discos de antes', () => {
    expect(how(page('X', 'Further line-up changes in 1981 saw them emerge as a guitarless four-piece band.'))).toBe('some');
  });

  it('lo que cuenta el artículo de una persona puede ser de otra banda', () => {
    const f = noFacts();
    const doc = { ...page('Esteban Cantor', 'He played in an instrumental band before joining the group.', '| background = solo_singer'), description: 'American singer' };
    f.lineups.set(lineupKey('Esteban Cantor'), lineupOf(doc));
    expect(soundOf({ id: 'a', artist: 'Esteban Cantor', title: 'Uno' }, interpret('rock instrumental').conditions, f)?.state).toBe('said');
  });

  it('lo que se dice de un solo disco no se atribuye a todo el artista', () => {
    expect(how(page('X', 'The second album, Sequencer, says that there are still no guitars.'))).toBe('unknown');
    expect(how(page('X', 'Notable for its guitarless, piano-centric lineup, the band released an album in 1993.'))).toBe('none');
  });
});

describe('a quién se refiere el artículo', () => {
  it('los músicos que acompañan a una persona no son lo que ella toca', () => {
    const doc = { ...page('Ana Piano', '', '| background = non_vocal_instrumentalist\n| current_members = x'), text: "{{Infobox musical artist\n| current_members = x\n}}\n'''Ana Piano''' (born August 23, 1970) is an American jazz pianist. She plays with drummer Jorge Rossy and guitarist Pat Uno.\n[[Category:Pianists]]", description: 'American jazz pianist' };
    expect(lineupOf(doc)).toMatchObject({ solo: true });
    expect(how(doc, { id: 'drums' })).toBe('unknown');
    expect(how(doc, { id: 'keyboard' })).toBe('main');
  });

  it('el nombre de un premio no dice que un grupo no cante', () => {
    expect(lineupOf(page('X', 'They won the Grammy for Best Rock Instrumental Performance. They toured a lot.'))?.lacks.voice).toBeUndefined();
  });
});

describe('D2: pruebas sonoras auditables, ambigüedad y búsqueda por sonido', () => {
  it('propaga la URL de Deezer en SoundProof y en evidence.sources, incluso al doble', async () => {
    const { catalogEvidence } = await import('@/lib/trust');
    const c = interpret('techno a 150 bpm').conditions!;
    const track: Track = { id: 't1', artist: 'Daft X', title: 'Pulso' };
    const bridge = {
      knowledge: {
        tempos: async () => [{ id: 42, url: 'https://www.deezer.com/track/42', bpm: 75, seconds: 200 }],
      },
    } as never;
    const facts = noFacts();
    await gatherFacts(bridge, [track], c, facts);
    const enriched = withSound(track, c, facts);
    expect(enriched.sound).toMatchObject({
      state: 'said',
      source: 'deezer',
      url: 'https://www.deezer.com/track/42',
      says: '75 BPM, según Deezer, que contado al doble calza',
    });
    const ev = catalogEvidence(enriched, { conditions: c }, 'techno a 150 bpm', 0);
    expect(ev.sources).toContainEqual(expect.objectContaining({
      url: 'https://www.deezer.com/track/42',
      says: '75 BPM, según Deezer, que contado al doble calza',
    }));
  });

  it('no castiga una estimación de BPM de la IA fuera de rango por debajo de «sin dato»', () => {
    const c = interpret('techno a 150 bpm').conditions!;
    const aiOut = soundOf({ id: 't1', artist: 'X', title: 'Y', bpm: 90, bpmSource: 'ai' }, c, noFacts());
    const noBpm = soundOf({ id: 't2', artist: 'X', title: 'Z' }, c, noFacts());
    expect(aiOut?.state).toBe('said');
    expect(noBpm?.state).toBe('said');
    expect(fitsSound(withSound({ id: 't1', artist: 'X', title: 'Y', bpm: 90, bpmSource: 'ai' }, c, noFacts()))).toBe(true);
  });

  it('propaga ambigüedad de inglés al consultar español en lineupsOf', async () => {
    const { lineupsOf } = await import('@/lib/lineup');
    const enA = page('Doble', '== Members ==\n* A – vocals, drums\n* B – bass');
    const enB = page('Doble (band)', '== Members ==\n* C – vocals, guitar\n* D – drums');
    const esOnly = { ...page('Doble', '== Integrantes ==\n* A – voz, batería\n* B – bajo'), lang: 'es' as const, url: 'https://es.wikipedia.org/wiki/Doble' };
    const pages = vi.fn(async (q: { lang: string }) => (q.lang === 'en' ? [enA, enB] : [esOnly]));
    const bridge = { knowledge: { pages } } as never;
    const result = await lineupsOf(bridge, ['Doble']);
    expect(result.get('doble')).toBeNull();
    expect(pages.mock.calls.map(([q]) => q.lang)).toEqual(['en']);
  });

  it('findBySound filtra por país antes de pedir a YouTube Music y prefiere artistSongs', async () => {
    const { findBySound } = await import('@/lib/soundSearch');
    const { EMPTY_CRITERIA } = await import('@/lib/discovery');
    const usBand = page('US Guitarless Band', 'They are a guitarless trio.', '| background = group_or_band\n| genre = [[Rock]]');
    const clBand = page('CL Guitarless Band', 'They are a guitarless trio.', '| background = group_or_band\n| genre = [[Rock]]');
    const artistSongs = vi.fn(async (name: string) => [{ id: `yt:${name}`, videoId: 'vid-cl', artist: name, title: 'Sin Cuerdas', kind: 'song' as const, durationSec: 200 }]);
    const search = vi.fn(async () => []);
    const bridge = {
      knowledge: { pages: async () => [usBand, clBand] },
      musicbrainz: {
        artists: async () => [],
        identify: async () => ({
          'us guitarless band': [{ name: 'US Guitarless Band', type: 'Group', countryCode: 'US', tags: ['rock'], score: 100 }],
          'cl guitarless band': [{ name: 'CL Guitarless Band', type: 'Group', countryCode: 'CL', tags: ['rock'], score: 100 }],
        }),
      },
      ytm: { artistSongs, search },
    } as never;
    const interp = interpret('rock chileno sin guitarras');
    const tracks = await findBySound({
      bridge,
      conditions: interp.conditions!,
      interp,
      criteria: { ...EMPTY_CRITERIA, text: 'rock chileno sin guitarras', countryCode: 'CL', count: 5 },
      facts: noFacts(),
      exclude: () => false,
      onUpdate: () => {},
    });
    expect(tracks.map((t) => t.artist)).toEqual(['CL Guitarless Band']);
    expect(artistSongs).toHaveBeenCalledTimes(1);
    expect(artistSongs).toHaveBeenCalledWith('CL Guitarless Band', 12, undefined, undefined);
    expect(search).not.toHaveBeenCalled();
  });
});
