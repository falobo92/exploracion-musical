import { describe, expect, it } from 'vitest';
import { coverPx, coverSources, isMissingFrame, needsDiscArt } from '../src/renderer/src/lib/cover';

describe('portadas de YouTube Music', () => {
  const videoId = 'PEfKlfpNp90';
  const preview = 'https://i.ytimg.com/vi/PEfKlfpNp90/hqdefault.jpg';
  const frame = (name: string) => `https://i.ytimg.com/vi/${videoId}/${name}.jpg`;
  const previews = [frame('mqdefault'), preview];

  it('conserva la ruta y los parámetros del álbum antes de probar el vídeo', () => {
    expect(coverSources('//yt3.googleusercontent.com/album=w120?x=1', videoId)).toEqual([
      'https://yt3.googleusercontent.com/album=w120?x=1',
      'https://lh3.googleusercontent.com/album=w120?x=1',
      ...previews,
    ]);
  });

  it('recupera pistas sin portada y evita repetir miniaturas', () => {
    expect(coverSources(undefined, videoId)).toEqual(previews);
    expect(coverSources(preview, videoId)).toEqual(previews);
    expect(coverSources()).toEqual([]);
  });

  it('respeta dominios ajenos y descarta identificadores que no son de vídeo', () => {
    const other = 'https://yt3.googleusercontent.com.example.org/album';
    expect(coverSources(other, videoId)).toEqual([other, ...previews]);
    expect(coverSources(undefined, 'bad/id?x=12')).toEqual([]);
    expect(coverSources(undefined, 'short')).toEqual([]);
    expect(coverSources(undefined, 'ab-CD_12345')).toHaveLength(2);
  });
});

describe('carátulas nítidas', () => {
  const id = 'PEfKlfpNp90';
  const frame = (name: string) => `https://i.ytimg.com/vi/${id}/${name}.jpg`;

  it('pide los píxeles de la pantalla en escalones, con la densidad acotada a 3', () => {
    expect(coverPx('row', 1)).toBe(226);
    expect(coverPx('row', 2)).toBe(544);
    expect(coverPx('card', 1)).toBe(1080);
    expect(coverPx('card', 2)).toBe(1400);
    expect(coverPx('full', 1)).toBe(1400);
    expect(coverPx('row', 8)).toBe(coverPx('row', 3));
  });

  it('cambia el tamaño de la dirección de Google y cae a la original', () => {
    const art = 'https://lh3.googleusercontent.com/abc=w226-h226-l90-rj';
    expect(coverSources(art, undefined, 1080)).toEqual(['https://lh3.googleusercontent.com/abc=w1080-h1080-l90-rj', art]);
    expect(coverSources('https://yt3.googleusercontent.com/abc=s88-c', undefined, 544)[0]).toBe('https://yt3.googleusercontent.com/abc=s544-c');
    expect(coverSources('https://example.org/abc=w226-h226', undefined, 1080)).toEqual(['https://example.org/abc=w226-h226']);
  });

  it('agranda las carátulas de Apple y de Spotify', () => {
    expect(coverSources('https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg', undefined, 1080)[0]).toBe('https://is1-ssl.mzstatic.com/image/thumb/a/1080x1080bb.jpg');
    expect(coverSources('https://i.scdn.co/image/ab67616d00001e02ff', undefined, 544)[0]).toBe('https://i.scdn.co/image/ab67616d0000b273ff');
    expect(coverSources('https://i.scdn.co/image/ab67616d0000b273ff', undefined, 120)).toEqual(['https://i.scdn.co/image/ab67616d0000b273ff']);
  });

  it('en grande prueba primero los fotogramas sin franjas y deja hqdefault al final', () => {
    const order = [frame('maxresdefault'), frame('hq720'), frame('mqdefault'), frame('hqdefault')];
    expect(coverSources(undefined, id, 1080)).toEqual(order);
    expect(coverSources(`${frame('hqdefault')}?sqp=x`, id, 1080)).toEqual([...order, `${frame('hqdefault')}?sqp=x`]);
  });

  it('reconoce el gris de 120 px con que YouTube dice que un tamaño no existe', () => {
    expect(isMissingFrame(frame('maxresdefault'), 120)).toBe(true);
    expect(isMissingFrame(frame('maxresdefault'), 1280)).toBe(false);
    // La onda que el archivo dibuja cuando no hay foto.
    expect(isMissingFrame('https://archive.org/services/img/mary1926', 180, 45)).toBe(true);
    expect(isMissingFrame('https://archive.org/services/img/mary1926', 180, 157)).toBe(false);
    expect(isMissingFrame('https://lh3.googleusercontent.com/abc=w120-h120', 120)).toBe(false);
  });

  it('solo busca la carátula del disco cuando no hay más que el vídeo', () => {
    expect(needsDiscArt()).toBe(true);
    expect(needsDiscArt(frame('hqdefault'))).toBe(true);
    expect(needsDiscArt('https://lh3.googleusercontent.com/abc=w226-h226')).toBe(false);
  });
});
