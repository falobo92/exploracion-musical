import { describe, expect, it, vi } from 'vitest';
import { qrMatrix } from '@shared/qr';
import type { Track } from '@shared/types';
import { loadCover, pictureFilename, songPrint } from '@/lib/postcard';
import { contrast, tonesOf } from '@/lib/print/kit';
import { bigTitle, canCurve, oneLine, wrapLines, type Type, type Width } from '@/lib/print/text';

/** Una letra mide la mitad del cuerpo, y menos cuanto más angosta: basta para saber si algo cabe. */
const width: Width = (text, { size, w = 100 }) => ([...text].length * size * w) / 200;
const type: Type = { size: 100, w: 112 };
const long = 'Canto para una semilla y todos los que todavía esperan la lluvia en el altiplano del sur, segunda parte y final de la obra completa';

describe('imagen de una canción', () => {
  it('escribe solo lo que consta', () => {
    const track: Track = { id: 'a', title: ' T ', artist: 'A', year: '1975-03-01', city: 'Lusaka', style: 'zamrock', genreSource: 'wikidata', durationSec: 257 } as Track;
    expect(songPrint(track, 'ZM')).toMatchObject({ title: 'T', city: 'Lusaka', country: 'Zambia', code: 'ZM', year: '1975', style: 'Zamrock', length: '4:17' });
    const doubtful = songPrint({ ...track, estimatedYear: true, aboutSource: 'ai', genreSource: 'ai' }, 'ZM');
    expect([doubtful.city, doubtful.year, doubtful.style]).toEqual([undefined, undefined, undefined]);
    // El estilo con que se buscó no prueba el de la canción.
    expect(songPrint({ ...track, genreSource: undefined }, 'ZM').style).toBeUndefined();
    // Sin país confirmado, la ciudad tampoco se dice.
    const nowhere = songPrint(track);
    expect([nowhere.city, nowhere.country, nowhere.code]).toEqual([undefined, undefined, undefined]);
  });

  it('no repite el nombre de una ciudad que es su país', () => {
    expect(songPrint({ id: 'a', title: 'T', artist: 'A', city: 'Mónaco' }, 'MC').city).toBeUndefined();
  });

  it('un título corto va grande y en un renglón; uno larguísimo nunca se sale', () => {
    expect(bigTitle('Lizard', type, 900, [128, 92, 68], width)).toMatchObject({ lines: ['Lizard'], type: { size: 128, w: 112 } });
    for (const room of [560, 780, 950]) {
      const title = bigTitle(long, type, room, [128, 92, 68], width);
      expect(title.lines.length).toBeLessThanOrEqual(3);
      expect(title.type.size).toBeLessThan(92);
      for (const line of title.lines) expect(width(line, title.type)).toBeLessThanOrEqual(room);
    }
    expect(bigTitle(long.repeat(3), type, 560, [104, 60], width).lines.at(-1)).toMatch(/…$/);
  });

  it('una palabra no se parte si puede ir más pequeña, y el japonés sí', () => {
    expect(bigTitle('Donaudampfschifffahrt', type, 700, [128, 92], width).lines).toEqual(['Donaudampfschifffahrt']);
    const song = '風をあつめて風をあつめて風をあつめて風をあつめて';
    const title = bigTitle(song, type, 500, [128, 92, 68], width);
    expect(title.lines.join('')).toBe(song);
    expect(title.lines.length).toBeGreaterThan(1);
  });

  it('una línea se angosta antes de achicarse, y solo al final se corta', () => {
    expect(oneLine('Los Destellos', type, 9999, width)).toEqual({ text: 'Los Destellos', type });
    const narrow = oneLine('Los Destellos', type, 600, width);
    expect(narrow.type.w).toBeLessThan(112);
    expect(narrow.type.size).toBe(100);
    // Si achicada cabe, no pierde letras por un redondeo al medir.
    for (let room = 330; room < 420; room += 7) expect(oneLine('Los Destellos', type, room, width).text).toBe('Los Destellos');
    const cut = oneLine(long, type, 600, width);
    expect(cut.text).toMatch(/…$/);
    expect(width(cut.text, cut.type)).toBeLessThanOrEqual(600);
  });

  it('al achicar un renglón no cambia el interletrado, o lo medido no valdría', () => {
    // Como en el lienzo: por encima de 44 el texto va más prieto si nadie dice otra cosa.
    const tracked: Width = (text, t) => width(text, t) + [...text].length * t.size * (t.track ?? (t.size >= 44 ? -0.026 : 0));
    const small = oneLine('Isabel Parra e Inti-Illimani con la Orquesta', { size: 50 }, 470, tracked, 0.5);
    expect(small.type.size).toBeLessThan(44);
    expect(tracked(small.text, small.type)).toBeLessThanOrEqual(470);
  });

  it('parte por palabras, y por donde llegue si la palabra no cabe', () => {
    expect(wrapLines('uno dos tres', { size: 20 }, 80, width)).toEqual(['uno dos', 'tres']);
    expect(wrapLines('abcdefghij', { size: 20 }, 50, width)).toEqual(['abcde', 'fghij']);
    // El espacio duro mantiene junta la cifra con su unidad.
    expect(wrapLines('a 5\u00a0000\u00a0km', { size: 20 }, 85, width)).toEqual(['a', '5\u00a0000\u00a0km']);
  });

  it('no curva las escrituras que enlazan sus letras', () => {
    expect(canCurve('Mulatu Astatke, Đêm, 風')).toBe(true);
    expect(canCurve('أم كلثوم')).toBe(false);
    expect(canCurve('लता मंगेशकर')).toBe(false);
  });

  it('con cualquier carátula, lo escrito sobre su color se lee', () => {
    for (let hue = 0; hue < 360; hue += 10) for (const [low, high] of [[0, 255], [90, 160], [10, 40]]) {
      const channel = (n: number) => {
        const k = (n + hue / 60) % 6;
        return low + (high - low) * (1 - Math.max(0, Math.min(k, 4 - k, 1)));
      };
      const tones = tonesOf(channel(5), channel(3), channel(1));
      expect(contrast(tones.bright, tones.ink), `matiz ${hue}`).toBeGreaterThanOrEqual(4.5);
    }
    const grey = tonesOf(120, 120, 120);
    expect(contrast(grey.bright, grey.ink)).toBeGreaterThanOrEqual(4.5);
  });

  it('el enlace de una canción cabe en el código', () => {
    expect(qrMatrix(songPrint({ id: 'a', title: 'T', artist: 'A', videoId: 'dQw4w9WgXcQ' }).link).length).toBeGreaterThan(20);
  });

  it('el archivo dice la canción, el estilo y el formato', () => {
    expect(pictureFilename('Ti L’Afrique Soul Sok Sêga', 'Eclipse', '9:16')).toBe('ti-l-afrique-soul-sok-sêga-eclipse-9x16.png');
    expect(pictureFilename('¿?', 'Funda', '4:5')).toBe('atlas-sonico-funda-4x5.png');
  });

  it('carga las candidatas en paralelo, elige por calidad y cancela las que sobran', async () => {
    const created: Array<{ src: string; onload: (() => void) | null; onerror: (() => void) | null; naturalWidth: number; naturalHeight: number }> = [];
    const origImage = globalThis.Image;
    class FakeImage {
      src = '';
      crossOrigin = '';
      referrerPolicy = '';
      naturalWidth = 1080;
      naturalHeight = 1080;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        created.push(this);
      }
    }
    globalThis.Image = FakeImage as unknown as typeof Image;
    try {
      const pending = loadCover({
        id: 'test-1',
        title: 'Test',
        artist: 'Artist',
        thumbnail: 'https://lh3.googleusercontent.com/abc=w226-h226-l90-rj',
        videoId: 'dQw4w9WgXcQ',
      });
      await Promise.resolve();
      // La segunda llega primero, pero la primera de la lista es mejor: se la espera.
      expect(created.length).toBeGreaterThanOrEqual(3);
      created[1].onload?.();
      created[0].onload?.();
      const result = await pending;
      expect(result).toBe(created[0]);
      expect(created[2].src).toBe('');
    } finally {
      globalThis.Image = origImage;
      vi.restoreAllMocks();
    }
  });
});
