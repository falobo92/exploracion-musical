import { describe, expect, it, vi } from 'vitest';
import { YTNodes, type Innertube } from 'youtubei.js';
import { ytArtistSongs } from '@shared/ytCore';

function textNode(value: string, runs?: Array<{ text: string }>) {
  return {
    runs: runs ?? [{ text: value }],
    toString: () => value,
  };
}

function artistSearchItem(id: string, name: string, itemType: 'artist' | 'song' = 'artist') {
  return {
    item_type: itemType,
    id,
    name,
    is: (cls: unknown) => cls === YTNodes.MusicResponsiveListItem,
  };
}

function songItem(
  id: string,
  title: string,
  opts: { album?: { id?: string; name: string }; artists?: Array<{ name: string; channel_id?: string }>; year?: string; durationSec?: number; secondCol?: string } = {},
) {
  return {
    item_type: 'song' as const,
    id,
    title,
    album: opts.album,
    artists: opts.artists ?? [],
    year: opts.year,
    duration: opts.durationSec ? { text: '3:00', seconds: opts.durationSec } : undefined,
    flex_columns: [
      { title: textNode(title) },
      { title: textNode(opts.secondCol ?? 'Canción • 3:00') },
    ],
    fixed_columns: [],
    thumbnails: [{ url: `https://img.example/${id}.jpg`, width: 226 }],
    is: (cls: unknown) => cls === YTNodes.MusicResponsiveListItem,
  };
}

function releaseItem(
  id: string,
  title: string,
  opts: { year?: string; subtitle?: string; itemType?: string } = {},
) {
  return {
    item_type: opts.itemType ?? 'album',
    id,
    title: textNode(title),
    year: opts.year,
    subtitle: textNode(opts.subtitle ?? (opts.year ? `Álbum • ${opts.year}` : 'Álbum')),
    thumbnail: [{ url: `https://img.example/${id}.jpg`, width: 226 }],
    is: (cls: unknown) => cls === YTNodes.MusicTwoRowItem,
  };
}

function musicShelf(contents: unknown[]) {
  return {
    contents,
    is: (cls: unknown) => cls === YTNodes.MusicShelf,
  };
}

function carouselShelf(contents: unknown[]) {
  return {
    contents,
    is: (cls: unknown) => cls === YTNodes.MusicCarouselShelf,
  };
}

function fakeYt(mocks: {
  search?: (query: string, filters?: unknown) => Promise<unknown>;
  getArtist?: (id: string) => Promise<unknown>;
  getAlbum?: (id: string) => Promise<unknown>;
}): Innertube {
  return {
    music: {
      search: mocks.search ?? (async () => ({ contents: [] })),
      getArtist: mocks.getArtist ?? (async () => ({ sections: [] })),
      getAlbum: mocks.getAlbum ?? (async () => ({ contents: [] })),
    },
  } as unknown as Innertube;
}

describe('ytArtistSongs', () => {
  it('usa el canal enlazado sin buscar por nombre ni incluir canciones de un homónimo', async () => {
    const channel = 'UCYvK6UYKyaf0ykPLh7lWwBw';
    const search = vi.fn(async () => ({ contents: [] }));
    const getArtist = vi.fn(async () => ({ sections: [musicShelf([
      songItem('propia', 'Uno', { artists: [{ name: 'Artista', channel_id: channel }], year: '1995' }),
      songItem('otra', 'Dos', { artists: [{ name: 'Artista', channel_id: 'UC1234567890123456789012' }], year: '2020' }),
    ])] }));
    const tracks = await ytArtistSongs(fakeYt({ search, getArtist }), 'Artista', { limit: 2, artistId: channel });
    expect(search).not.toHaveBeenCalled();
    expect(getArtist).toHaveBeenCalledWith(channel);
    expect(tracks).toMatchObject([{ id: 'yt:propia', artistId: channel }]);
  });

  it('encuentra el artista por nombre normalizado y cruza años desde álbumes y sencillos', async () => {
    const getArtist = vi.fn(async () => ({
      sections: [
        musicShelf([
          songItem('v1', 'Canción por ID', { album: { id: 'MPREb_1', name: 'Disco Uno' } }),
          songItem('v2', 'Canción por Nombre', { album: { name: 'Edición Especial' } }),
          songItem('v3', 'Sencillo Suelto'),
        ]),
        carouselShelf([
          releaseItem('MPREb_1', 'Otro Título', { year: '1984' }),
          releaseItem('MPREb_2', 'Edición Especial', { subtitle: 'Álbum • 1990' }),
          releaseItem('MPREb_3', 'Sencillo Suelto', { year: '2021', subtitle: 'Sencillo • 2021' }),
          releaseItem('vid-skip', 'Sencillo Suelto', { year: '1999', itemType: 'video' }),
          releaseItem('UC-skip', 'Artista Parecido', { itemType: 'artist' }),
        ]),
      ],
    }));
    const getAlbum = vi.fn(async () => ({ contents: [] }));
    const search = vi.fn(async () => ({
      contents: [
        musicShelf([
          artistSearchItem('UC-other', 'Los Pájaros Azules'),
          artistSearchItem('UC-match', 'Los Pájaros - Topic'),
        ]),
      ],
    }));

    const tracks = await ytArtistSongs(fakeYt({ search, getArtist, getAlbum }), '  los pajaros ', { limit: 3 });

    expect(search).toHaveBeenCalledWith('los pajaros', { type: 'artist' });
    expect(getArtist).toHaveBeenCalledWith('UC-match');
    expect(getAlbum).not.toHaveBeenCalled();
    expect(tracks).toHaveLength(3);
    expect(tracks.map((t) => ({ id: t.id, artist: t.artist, year: t.year }))).toEqual([
      { id: 'yt:v1', artist: 'Los Pájaros', year: '1984' },
      { id: 'yt:v2', artist: 'Los Pájaros', year: '1990' },
      { id: 'yt:v3', artist: 'Los Pájaros', year: '2021' },
    ]);
  });

  it('avisa cuando varios artistas de verdad comparten el nombre, no por un canal vacío', async () => {
    const same = (...audiences: string[]) => vi.fn(async () => ({
      contents: [musicShelf(audiences.map((text, i) => ({ ...artistSearchItem(`UC-${i}`, 'Alpha'), subtitle: { toString: () => text } })))],
    }));
    const shared = async (...audiences: string[]) => {
      const getArtist = vi.fn(async () => ({ sections: [musicShelf([songItem('v1', 'Uno', { year: '1999' })])] }));
      return (await ytArtistSongs(fakeYt({ search: same(...audiences), getArtist }), 'Alpha', { limit: 1 }))[0].nameShared;
    };
    expect(await shared('Artist • 47.4M monthly audience')).toBeUndefined();
    expect(await shared('Artist • 14.7K subscribers', 'Artist • 187 subscribers')).toBeUndefined();
    expect(await shared('Artist • 799K monthly audience', 'Artist • 121K monthly audience')).toBe(true);
    expect(await shared('Artist • 25 subscribers', 'Artist • 50.2K monthly audience', 'Artist')).toBe(true);
  });

  it('devuelve [] sin llamar a getArtist si ningún artista coincide exactamente tras normalizar', async () => {
    const getArtist = vi.fn(async () => ({ sections: [] }));
    const search = vi.fn(async () => ({
      contents: [
        musicShelf([
          artistSearchItem('UC-1', 'Soda Stereo'),
          artistSearchItem('UC-2', 'Soda', 'song'),
        ]),
      ],
    }));

    const tracks = await ytArtistSongs(fakeYt({ search, getArtist }), 'Soda');

    expect(tracks).toEqual([]);
    expect(getArtist).not.toHaveBeenCalled();
  });

  it('no llama a search si el nombre del artista está vacío', async () => {
    const search = vi.fn(async () => ({ contents: [] }));
    expect(await ytArtistSongs(fakeYt({ search }), '   ')).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });

  it('consulta getAlbum (acotado) para completar años faltantes y añadir canciones recientes', async () => {
    const getAlbum = vi.fn(async (id: string) => {
      if (id === 'MPREb_missing') {
        return {
          header: { title: textNode('Sin Año en Carrusel'), year: '2007', subtitle: textNode('Álbum • 2007') },
          contents: [
            songItem('top1', 'Tema Principal'),
            songItem('extra1', 'Segunda del Disco'),
          ],
        };
      }
      if (id === 'MPREb_recent1') {
        return {
          header: { title: textNode('Nuevo EP'), subtitle: textNode('EP • 2024') },
          contents: [songItem('extra2', 'Pista Nueva')],
        };
      }
      return {
        header: { title: textNode('Otro Disco'), year: '2022', subtitle: textNode('Álbum • 2022') },
        contents: [songItem('extra3', 'Otra Pista')],
      };
    });

    const yt = fakeYt({
      search: async () => ({ contents: [musicShelf([artistSearchItem('UC-a', 'Björk')])] }),
      getArtist: async () => ({
        sections: [
          musicShelf([songItem('top1', 'Tema Principal', { album: { id: 'MPREb_missing', name: 'Sin Año en Carrusel' } })]),
          carouselShelf([
            releaseItem('MPREb_recent1', 'Nuevo EP', { year: '2024' }),
            releaseItem('MPREb_recent2', 'Otro Disco', { year: '2022' }),
            releaseItem('MPREb_recent3', 'Disco Lejano', { year: '2020' }),
            releaseItem('MPREb_missing', 'Sin Año en Carrusel'),
          ]),
        ],
      }),
      getAlbum,
    });

    const tracks = await ytArtistSongs(yt, 'Bjork', { limit: 3 });

    // Prioriza el álbum sin año referenciado por una canción destacada y limita a 3 peticiones.
    expect(getAlbum).toHaveBeenCalledTimes(3);
    expect(getAlbum.mock.calls.map((c) => c[0])).toEqual(['MPREb_missing', 'MPREb_recent1', 'MPREb_recent2']);
    expect(tracks.map((t) => ({ id: t.id, year: t.year, album: t.album }))).toEqual([
      { id: 'yt:top1', year: '2007', album: 'Sin Año en Carrusel' },
      { id: 'yt:extra1', year: '2007', album: 'Sin Año en Carrusel' },
      { id: 'yt:extra2', year: '2024', album: 'Nuevo EP' },
    ]);
  });

  it('deduplica y respeta limit', async () => {
    const yt = fakeYt({
      search: async () => ({ contents: [musicShelf([artistSearchItem('UC-a', 'Cafe Tacvba')])] }),
      getArtist: async () => ({
        sections: [
          musicShelf([
            songItem('a', 'Uno', { year: '1994' }),
            songItem('a', 'Uno Repetido', { year: '1994' }),
            songItem('b', 'Dos', { year: '1996' }),
            songItem('c', 'Tres', { year: '1999' }),
          ]),
        ],
      }),
    });

    const tracks = await ytArtistSongs(yt, 'Café Tacvba', { limit: 2 });
    expect(tracks.map((t) => t.id)).toEqual(['yt:a', 'yt:b']);
  });

  it('nunca lanza errores si fallan search, getArtist o getAlbum', async () => {
    expect(
      await ytArtistSongs(fakeYt({ search: async () => { throw new Error('429'); } }), 'Artista'),
    ).toEqual([]);

    expect(
      await ytArtistSongs(
        fakeYt({
          search: async () => ({ contents: [musicShelf([artistSearchItem('UC-a', 'Artista')])] }),
          getArtist: async () => { throw new Error('boom'); },
        }),
        'Artista',
      ),
    ).toEqual([]);

    const partial = await ytArtistSongs(
      fakeYt({
        search: async () => ({ contents: [musicShelf([artistSearchItem('UC-a', 'Artista')])] }),
        getArtist: async () => ({
          sections: [
            musicShelf([songItem('s1', 'Tema Uno')]),
            carouselShelf([releaseItem('MPREb_bad', 'Roto'), releaseItem('MPREb_ok', 'Bueno', { year: '2019' })]),
          ],
        }),
        getAlbum: async (id) => {
          if (id === 'MPREb_bad') throw new Error('album fail');
          return {
            header: { title: textNode('Bueno'), year: '2019', subtitle: textNode('Álbum • 2019') },
            contents: [songItem('s2', 'Tema Dos')],
          };
        },
      }),
      'Artista',
      { limit: 5 },
    );

    expect(partial.map((t) => ({ id: t.id, year: t.year }))).toEqual([
      { id: 'yt:s1', year: undefined },
      { id: 'yt:s2', year: '2019' },
    ]);
  });
});
