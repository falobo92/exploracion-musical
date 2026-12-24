import { describe, expect, it, vi } from 'vitest';
import { layoutPostcard, loadCover, postcardFilename, postcardText, wrapLines, type Measure, type PostcardText } from '@/lib/postcard';

/** Una letra mide la mitad del cuerpo: basta para saber si algo cabe. */
const measure: Measure = (text, style) => [...text].length * style.size * 0.5;
const short: PostcardText = { title: 'Living in the Past', artist: 'WITCH', place: 'Lusaka, Zambia, 1975' };
const long: PostcardText = {
  title: 'Canto para una semilla y todos los que todavía esperan la lluvia en el altiplano del sur, segunda parte y final de la obra',
  artist: 'Isabel Parra e Inti-Illimani con la Orquesta Sinfónica de Chile y sus invitados',
  place: 'Santiago, Chile, 1972',
};
const blocks = (l: ReturnType<typeof layoutPostcard>) => [l.brand, l.title, l.artist, l.place];

describe('postal de una canción', () => {
  it('escribe ciudad, país y año con comas, y solo lo que consta', () => {
    const track = { id: 'a', title: 'T', artist: 'A', year: '1975-03-01', city: 'Lusaka' };
    expect(postcardText(track, 'ZM').place).toBe('Lusaka, Zambia, 1975');
    expect(postcardText({ ...track, estimatedYear: true, aboutSource: 'ai' }, 'ZM').place).toBe('Zambia');
    expect(postcardText(track).place).toBe('1975');
  });

  it('en ambos formatos, con títulos cortos o larguísimos, nada se sale ni se encima', () => {
    for (const format of ['4:5', '9:16'] as const) {
      for (const text of [short, long]) {
        const layout = layoutPostcard(format, text, true, measure);
        for (const block of blocks(layout)) {
          for (const line of block.lines) expect(measure(line, block.style)).toBeLessThanOrEqual(layout.width - layout.margin * 2);
        }
        const cover = layout.cover!;
        expect(cover.size).toBeGreaterThanOrEqual(560);
        expect(cover.y + cover.size).toBeLessThan(layout.title.baselines[0] - layout.title.style.size * 0.8);
        expect(cover.y).toBeGreaterThan(layout.brand.baselines[0]);
        expect(layout.place.baselines[0]).toBeLessThan(layout.height - 60);
        // El centro del planeta, donde está el país, queda sobre la carátula.
        expect(layout.globe.y).toBeLessThan(cover.y);
      }
    }
  });

  it('un título largo se achica y, si no alcanza, acaba en puntos suspensivos', () => {
    const big = layoutPostcard('4:5', short, true, measure).title;
    const small = layoutPostcard('4:5', long, true, measure).title;
    expect(big.lines).toEqual(['Living in the Past']);
    expect(small.style.size).toBeLessThan(big.style.size);
    expect(small.lines).toHaveLength(3);
    expect(small.lines[2].endsWith('…')).toBe(true);
  });

  it('un país grande sube el planeta para no quedar bajo la carátula', () => {
    const small = layoutPostcard('4:5', short, true, measure, 0.05).globe;
    const large = layoutPostcard('4:5', short, true, measure, 0.6).globe;
    expect(large.y).toBeLessThan(small.y);
  });

  it('en 4:5 con título de 3 líneas y país grande reduce el radio del globo para mantener el margen', () => {
    const unscaled = layoutPostcard('4:5', long, true, measure, 0.05).globe;
    const scaled = layoutPostcard('4:5', long, true, measure, 0.6).globe;
    expect(scaled.r).toBeLessThan(unscaled.r);
    expect(scaled.r).toBeGreaterThanOrEqual(260);
    expect(scaled.y).toBe(170);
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

  it('sin carátula, el planeta es más grande, va centrado y no toca el título', () => {
    for (const format of ['4:5', '9:16'] as const) {
      const bare = layoutPostcard(format, short, false, measure);
      expect(bare.cover).toBeUndefined();
      expect(bare.globe.x).toBe(bare.width / 2);
      expect(bare.globe.r).toBeGreaterThan(layoutPostcard(format, short, true, measure).globe.r - 40);
      expect(bare.globe.y + bare.globe.r).toBeLessThan(bare.title.baselines[0] - bare.title.style.size * 0.7);
    }
  });

  it('corta una palabra que no cabe en un renglón', () => {
    const lines = wrapLines('Llanfairpwllgwyngyll', { size: 20, weight: 400, stretch: 'normal' }, 100, measure);
    expect(lines.join('')).toBe('Llanfairpwllgwyngyll');
    expect(lines.every((l) => l.length <= 10)).toBe(true);
  });

  it('el archivo se llama como la canción y su formato', () => {
    expect(postcardFilename({ artist: 'WITCH', title: 'Living in the Past' }, '9:16')).toBe('witch-living-in-the-past-9x16.png');
  });
});
