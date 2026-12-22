import { describe, expect, it } from 'vitest';
import { coverSources } from '../src/renderer/src/lib/cover';

describe('portadas de YouTube Music', () => {
  const videoId = 'PEfKlfpNp90';
  const preview = 'https://i.ytimg.com/vi/PEfKlfpNp90/hqdefault.jpg';

  it('conserva la ruta y los parámetros del álbum antes de probar el vídeo', () => {
    expect(coverSources('//yt3.googleusercontent.com/album=w120?x=1', videoId)).toEqual([
      'https://yt3.googleusercontent.com/album=w120?x=1',
      'https://lh3.googleusercontent.com/album=w120?x=1',
      preview,
    ]);
  });

  it('recupera pistas sin portada y evita repetir miniaturas', () => {
    expect(coverSources(undefined, videoId)).toEqual([preview]);
    expect(coverSources(preview, videoId)).toEqual([preview]);
    expect(coverSources()).toEqual([]);
  });

  it('respeta dominios ajenos y descarta identificadores que no son de vídeo', () => {
    const other = 'https://yt3.googleusercontent.com.example.org/album';
    expect(coverSources(other, videoId)).toEqual([other, preview]);
    expect(coverSources(undefined, 'bad/id?x=12')).toEqual([]);
    expect(coverSources(undefined, 'short')).toEqual([]);
    expect(coverSources(undefined, 'ab-CD_12345')).toHaveLength(1);
  });
});
