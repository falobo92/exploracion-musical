import { describe, expect, it } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import { artistLookupKey } from '@shared/musicbrainz';
import { sceneSongs, type SceneSong } from '@shared/previews';
import { createFader, type FadeAudio } from '@/lib/fader';
import { pickTaste, tasteQuery } from '@/lib/taste';

/** Un audio de mentira que contesta cuando se le dice, y un reloj que avanza a mano. */
function setup() {
  const made: Array<FadeAudio & { on: boolean }> = [];
  const waiting: Array<{ src: string; ok(): void; fail(): void }> = [];
  const heard: string[] = [];
  let steps: Array<(ms: number) => boolean> = [];
  const fader = createFader({
    silence: () => 'mudo',
    audio: () => {
      const a: FadeAudio & { on: boolean } = {
        src: '', volume: 1, on: false,
        play: () => new Promise((done, no) => waiting.push({ src: a.src, ok: () => { a.on = true; heard.push(a.src); done(); }, fail: () => no(new Error('no')) })),
        pause: () => { a.on = false; },
      };
      made.push(a);
      return a;
    },
    frames: (step) => {
      steps.push(step);
      return () => { steps = steps.filter((s) => s !== step); };
    },
  });
  const settle = () => new Promise((r) => setImmediate(r));
  const finish = async () => {
    await settle();
    const now = steps;
    steps = [];
    now.forEach((s) => s(10_000));
    await settle();
  };
  return { fader, made, waiting, heard, settle, finish };
}

describe('el sonido del paseo', () => {
  it('hay un solo audio, y el siguiente empieza cuando el anterior ya calló', async () => {
    const t = setup();
    void t.fader.play('a', 0.8);
    await t.settle();
    t.waiting[0].ok();
    await t.finish();
    expect(t.made[0]).toMatchObject({ on: true, volume: 0.8 });
    void t.fader.play('b', 0.8);
    await t.settle();
    // Todavía se está yendo «a»: «b» ni se ha pedido.
    expect(t.waiting).toHaveLength(1);
    await t.finish();
    expect(t.made[0].on).toBe(false);
    expect(t.waiting[1].src).toBe('b');
    expect(t.made).toHaveLength(1);
  });

  it('al pasar rápido varias paradas solo suena la última', async () => {
    const t = setup();
    void t.fader.play('a', 1);
    void t.fader.play('b', 1);
    void t.fader.play('c', 1);
    await t.settle();
    await t.finish();
    expect(t.waiting.map((w) => w.src)).not.toContain('b');
    expect(t.made[0].src).toBe('c');
  });

  it('callar mientras otro empieza lo deja callado', async () => {
    const t = setup();
    void t.fader.play('a', 1);
    await t.settle();
    void t.fader.stop();
    t.waiting[0].ok();
    await t.finish();
    expect(t.made[0].on).toBe(false);
  });

  it('avisa si el navegador no lo deja sonar', async () => {
    const t = setup();
    const played = t.fader.play('a', 1);
    await t.settle();
    t.waiting[0].fail();
    expect(await played).toBe(false);
  });

  it('pause marca el audio como apagado para no esperar el fundido al pedir otra pista', async () => {
    const t = setup();
    void t.fader.play('a', 1);
    await t.settle();
    t.waiting[0].ok();
    await t.finish();
    t.fader.pause();
    void t.fader.play('b', 1);
    await t.settle();
    expect(t.waiting[1]?.src).toBe('b');
  });
});

const song = (artist: string, extra: Partial<SceneSong> = {}): SceneSong => ({ url: `https://audio-ssl.itunes.apple.com/${artist}`, page: 'https://music.apple.com/x', title: 'T', artist, ...extra } as SceneSong);
const from = (lands: Record<string, string>) => ({
  catalog: { identify: async (asked: Array<{ name: string }>) => Object.fromEntries(asked.filter((a) => lands[a.name]).map((a) => [artistLookupKey(a.name), [{ countryCode: lands[a.name] }]])) },
}) as unknown as Pick<AtlasBridge, 'catalog'>;

describe('qué fragmento representa a una escena', () => {
  it('solo de quien consta que es de ahí: ni lo de otro país ni lo desconocido', async () => {
    const bridge = from({ Amanaz: 'ZM', 'Damian Marley': 'JM' });
    const songs = [song('Damian Marley'), song('Quién sabe'), song('Amanaz')];
    expect((await pickTaste(bridge, { id: 'ZM', style: 'Zamrock' }, songs))?.song.artist).toBe('Amanaz');
    expect(await pickTaste(bridge, { id: 'ZM', style: 'Zamrock' }, songs.slice(0, 2))).toBeNull();
  });

  it('una nacionalidad sola sirve para elegir, pero no se da por origen confirmado', async () => {
    const only = (patch: object) => ({ catalog: { identify: async () => ({ [artistLookupKey('Rhoma Irama')]: [{ name: 'Rhoma Irama', ...patch }] }) } }) as unknown as Pick<AtlasBridge, 'catalog'>;
    const pick = async (patch: object) => (await pickTaste(only(patch), { id: 'ID', style: 'Dangdut' }, [song('Rhoma Irama')]))?.track;
    expect(await pick({ countryCode: 'ID' })).toMatchObject({ countryCode: 'ID', countrySource: 'wikidata' });
    const hinted = await pick({ countryHint: 'ID' });
    expect(hinted?.countryHint).toBe('ID');
    expect(hinted?.countryCode).toBeUndefined();
  });

  it('descarta homónimos ambiguos de distintos países', async () => {
    const bridge = {
      catalog: {
        identify: async (asked: Array<{ name: string }>) => Object.fromEntries(asked.map((a) => [
          artistLookupKey(a.name),
          [
            { name: a.name, countryCode: 'FR', score: 100 },
            { name: a.name, countryCode: 'CL', score: 80 },
          ],
        ])),
      },
    } as unknown as Pick<AtlasBridge, 'catalog'>;
    expect(await pickTaste(bridge, { id: 'CL', style: 'Cueca' }, [song('Tryo')])).toBeNull();
  });

  it('respeta los años y no repite lo que ya sonó', async () => {
    const bridge = from({ A: 'PE', B: 'PE' });
    const songs = [song('A', { year: 1971 }), song('B', { year: 2004 })];
    const of = { id: 'PE', style: 'Chicha' };
    expect((await pickTaste(bridge, of, songs, { years: { from: 1965, to: 1980 } }))?.song.artist).toBe('A');
    expect((await pickTaste(bridge, of, songs, { skip: new Set([songs[0].url]) }))?.song.artist).toBe('B');
  });

  it('descarta el relleno, lo que no es de Apple y repetir artista', () => {
    const row = (artistName: string, patch = {}) => ({ artistName, trackName: 'Una', previewUrl: 'https://audio-ssl.itunes.apple.com/x', trackViewUrl: 'https://music.apple.com/x', ...patch });
    const kept = sceneSongs([row('Los Mirlos'), row('Los Mirlos'), row('Chicha Peruana Band'), row('Meditation Zone'), row('Otro', { previewUrl: 'https://malo.example/x' }), row('Juaneco')], 'chicha');
    expect(kept.map((s) => s.artist)).toEqual(['Los Mirlos', 'Juaneco']);
  });

  it('un cruce se busca con el nombre del país, no con la escena de allí', () => {
    expect(tasteQuery({ id: 'JP', style: 'Cumbia', cross: true }).toLowerCase()).toBe('cumbia japón');
  });
});
