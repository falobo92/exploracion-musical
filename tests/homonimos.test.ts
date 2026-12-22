import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { CrateDisc } from '@shared/crates';
import type { ArtistPage, Track } from '@shared/types';

vi.mock('@/lib/ai', () => ({ activeAi: () => null, runAi: vi.fn() }));
const { settleOrigin } = await import('@/lib/missing');
const { discCountry } = await import('@/lib/crateProof');
const { styleProof } = await import('@/lib/crateProof');
const { agrees, songContext } = await import('@/lib/songContext');

const disc = (id: number, title: string, countryCode: string, songs: string[], extra: Partial<CrateDisc> = {}): CrateDisc => ({ id, artist: 'Rayuela', title, countryCode, tags: [], songs: songs.map((t) => ({ title: t, videoId: `${id}${t}`, seconds: 200 })), ...extra });
const song: Track = { id: 'yt:1', videoId: 'v1', artist: 'Rayuela', artistId: 'UC1', title: 'La Casa del Hombre', album: 'Rayuela', year: '1977' };
const discs = [
  disc(1, 'Rayuela', 'EC', ['Larvas', 'Negro'], { year: 2005, label: 'Litio Records' }),
  disc(2, 'Sarabande', 'CA', ['Sarabande'], { year: 2009 }),
  disc(3, 'Rayuela', 'AR', ['La Casa Del Hombre', 'Aéreo'], { label: 'Ediciones Rayuela' }),
];
const page = { id: 'UC1', name: 'Rayuela', songs: [], related: [], releases: [['Rayuela', '1977'], ['Made of Melting Snow', '2015'], ['2.1', '2019']].map(([title, year]) => ({ id: title + year, title, year, kind: 'album' })) } as unknown as ArtistPage;

describe('dos bandas con el mismo nombre y un disco homónimo', () => {
  it('la canción dice de cuál de las dos es', () => {
    expect(discCountry(discs, [song])).toEqual({ code: 'AR', sure: true });
    expect(settleOrigin([song], [], null, discs)).toMatchObject({ countryCode: 'AR', source: 'discogs' });
  });

  it('un sencillo suelto no basta si otro disco del mismo nombre señala otro país', () => {
    const single = [disc(4, 'Solo Mi Amor', 'EC', ['Solo Mi Amor']), disc(5, 'Difícil Será', 'MX', ['Difícil Será'], { countryGuessed: true })];
    expect(settleOrigin([{ ...song, title: 'Solo Mi Amor', album: undefined }], [], null, single)).toBeUndefined();
  });

  it('sus discos no se mezclan con los de la otra', async () => {
    const bridge = { ytm: { artistPage: async () => page }, crates: { discs: async () => discs } } as unknown as AtlasBridge;
    for (const code of [undefined, 'AR']) {
      const { context } = await songContext(bridge, song, code);
      expect(context.discs.map((d) => [d.title, d.year, d.label])).toEqual([['Rayuela', '1977', 'Ediciones Rayuela']]);
      expect(context.facts.join(' ')).not.toContain('Litio');
    }
  });

  it('un texto que lo sitúa en otro país es de otro', () => {
    const text = 'Rayuela fue un grupo ecuatoriano de rock alternativo.';
    expect(agrees(text, 'AR')).toBe(false);
    expect(agrees(text)).toBe(false);
    expect(agrees(text, 'EC')).toBe(true);
    expect(agrees('Fue un grupo de rock alternativo.')).toBe(true);
  });
});

describe('los discos dicen el estilo que la ficha calla', () => {
  const cumbia = [
    disc(10, 'El Gran Cacique', 'PE', ['Mujer Hilandera'], { tags: ['Latin', 'Cumbia', 'Psychedelic'] }),
    disc(11, 'El Sabor', 'PE', ['La Runa Mula'], { tags: ['Latin', 'Cumbia'] }),
    disc(12, 'Boleros', 'PE', ['Mi Pena'], { tags: ['Bolero'] }),
    disc(13, 'Rock', 'ES', ['Otra Cosa'], { tags: ['Cumbia'] }),
  ];
  const by = (title: string) => styleProof(cumbia, { ...song, title }, ['cumbia'], ['PE']);

  it('la canción que sale en un disco de ese estilo lo es; el resto, por la costumbre del artista', () => {
    expect(by('Mujer Hilandera')).toEqual({ song: true, artist: true, known: true });
    expect(by('Mi Pena')).toEqual({ song: false, artist: true, known: true });
    expect(styleProof(cumbia, song, ['jazz'], ['PE'])).toEqual({ song: false, artist: false, known: true });
    // Un disco de otro país con ese nombre es de otra banda.
    expect(by('Otra Cosa').song).toBe(false);
  });
});
