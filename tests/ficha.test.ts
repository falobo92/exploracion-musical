import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { CrateDisc } from '@shared/crates';
import type { ArtistPage, Track } from '@shared/types';
import { discLines, mergeDiscs, nearbyMusic, opening, ownDiscs, ownPage, questionsFor, songContext } from '@/lib/songContext';

const track: Track = { id: 'yt:aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', artist: 'Los Jaivas', title: 'La Conquistada', album: 'Serie de Oro', year: '2004' };
const disc = (id: number, title: string, year: number | undefined, over: Partial<CrateDisc> = {}): CrateDisc => ({
  id, artist: 'Los Jaivas', title, year, label: 'EMI', countryCode: 'CL', tags: ['Rock', 'Prog Rock'], songs: [{ videoId: `v${String(id).padStart(10, '0')}`, seconds: 200, title: `Tema ${id}` }], ...over,
});
const page: ArtistPage = {
  id: 'UC1', name: 'Los Jaivas', songs: ['Mira niñita'], audience: { count: 1_280_000, kind: 'monthly' }, description: 'Los Jaivas es una banda chilena.',
  releases: [
    { id: 'MPREb_a', title: 'Los Jaivas (El Indio)', year: '2007', kind: 'album', thumbnail: 'portada' },
    { id: 'MPREb_b', title: 'Serie De Oro', year: '2004', kind: 'album' },
    { id: 'MPREb_c', title: 'Un sencillo', year: '2022', kind: 'single' },
  ],
  related: [
    { id: 'UC2', name: 'Congreso', audience: { count: 62_400, kind: 'monthly' } },
    { id: 'UC3', name: 'Eduardo Gatti', audience: { count: 3970, kind: 'subscribers' } },
  ],
};
const crates = [
  disc(1, 'El Volantín', 1971),
  disc(2, 'Todos Juntos', 1972, { songs: [{ videoId: 'bbbbbbbbbbb', seconds: 200, title: 'La Conquistada' }] }),
  disc(3, 'Los Jaivas', 1975, { label: 'EMI' }),
  disc(4, 'Grandes Éxitos', 1990),
];

describe('ficha de una canción', () => {
  it('junta los discos de los catálogos: el año más antiguo, el sello y la portada', () => {
    const discs = mergeDiscs(track, page, crates);
    expect(discs.map((d) => `${d.title} ${d.year}`)).toEqual(['El Volantín 1971', 'Todos Juntos 1972', 'Los Jaivas 1975', 'Serie De Oro 2004']);
    expect(discs[2]).toMatchObject({ label: 'EMI', thumbnail: 'portada', albumId: 'MPREb_a' });
    expect(discs.filter((d) => d.here).map((d) => d.title)).toEqual(['Todos Juntos']);
    expect(discLines(discs)[0]).toBe('El Volantín (1971, EMI)');
  });

  it('dos discos homónimos no son una reedición, y las preguntas no arrastran la edición', () => {
    const own = (id: number, year: number, title: string) => disc(id, 'Los Jaivas', year, { songs: [{ videoId: `w${String(id).padStart(10, '0')}`, seconds: 200, title }] });
    const song = { ...track, title: 'Todos Juntos (2020 Remasterizado)', album: 'La Ventana' };
    const discs = mergeDiscs(song, null, [own(1, 1971, 'Cacho'), own(2, 1972, 'Todos Juntos'), own(3, 1989, 'Cacho')]);
    expect(discs.map((d) => [d.year, d.here])).toEqual([['1971', false], ['1972', true]]);
    expect(questionsFor(song, discs).join(' ')).toContain('«Todos Juntos»');
  });

  it('no mezcla a otro artista que se llama igual', () => {
    const other = [disc(9, 'Otra cosa', 1999, { countryCode: 'US' }), disc(10, 'Duda', 1998, { countryCode: undefined })];
    expect(ownDiscs(other, track, page, 'EC')).toEqual([]);
    expect(ownDiscs(crates, track, page, 'CL')).toHaveLength(4);
    // Dos bandas chilenas se llaman Candelabro: una de 1992 y otra de 2023.
    const now = { ...track, artist: 'Candelabro', title: 'Fracaso', album: 'Deseo, Carne y Voluntad', year: '2025' };
    expect(ownDiscs([disc(11, 'Y el séptimo día', 1992), disc(12, 'Ahora o nunca', 2023)], now, null, 'CL').map((d) => d.title)).toEqual(['Ahora o nunca']);
    expect(ownPage({ ...page, shared: true, releases: [] }, track)).toBeNull();
    expect(ownPage({ ...page, shared: true }, track)).not.toBeNull();
  });

  it('dice de cuándo es de verdad una canción que figura con el año de una reedición', async () => {
    const bridge = { ytm: { artistPage: async () => page }, crates: { discs: async () => crates } } as unknown as AtlasBridge;
    const { context } = await songContext(bridge, track, 'CL');
    expect(context.facts[0]).toBe('La canción es de 1972: ya estaba en «Todos Juntos», del sello EMI.');
    expect(context.facts.join(' ')).toContain('«El Volantín» (1971)');
    expect(context.tags).toEqual(['Prog Rock']);
  });

  it('sin catálogos no inventa nada ni falla', async () => {
    const bridge = { ytm: { artistPage: async () => { throw new Error('sin red'); } } } as unknown as AtlasBridge;
    expect(await songContext(bridge, track, 'CL')).toEqual({ page: null, context: { discs: [], facts: [], description: undefined, tags: [] } });
  });

  it('sugiere a los menos conocidos primero y canciones vivas de la misma escena y época', async () => {
    const dig = vi.fn(async () => [disc(20, 'Muerto', 1973, { artist: 'Blops' }), disc(21, 'Vivo', 1974, { artist: 'Congregación' })]);
    const bridge = { ytm: { radio: vi.fn() }, crates: { dig, alive: async (id: string) => id !== 'v0000000020' } } as unknown as AtlasBridge;
    const context = { discs: mergeDiscs(track, page, crates), facts: [], tags: ['Prog Rock'] };
    const items = await nearbyMusic(bridge, track, page, context, 'CL');
    expect(items.map((i) => i.title)).toEqual(['Eduardo Gatti', 'Congreso', 'Tema 21']);
    expect(items[2].subtitle).toBe('Congregación, Chile, 1974');
    expect(dig).toHaveBeenCalledWith(expect.objectContaining({ countryCode: 'CL', tags: ['Prog Rock'], years: { from: 1969, to: 1975 } }));
    expect(bridge.ytm.radio).not.toHaveBeenCalled();
  });

  it('si no hay afines ni escena, usa lo que sonaría después', async () => {
    const radio = async () => [{ ...track, id: 'x' }, { id: 'y', artist: 'Mitú', title: 'Ya' }, { id: 'z', artist: 'Mitú', title: 'Otra' }];
    const bridge = { ytm: { radio } } as unknown as AtlasBridge;
    expect((await nearbyMusic(bridge, track, null, { discs: [], facts: [], tags: [] })).map((i) => i.title)).toEqual(['Ya']);
  });

  it('propone preguntas propias de la canción', () => {
    expect(questionsFor({ ...track, style: 'rock andino', genreSource: 'wikidata' }, mergeDiscs(track, page, crates), 'Chile')).toEqual([
      '¿Qué más se escuchaba en Chile hacia 1972?', '¿De dónde viene el estilo «rock andino» y cómo se reconoce?', '¿Por qué disco de Los Jaivas conviene empezar?',
    ]);
    expect(questionsFor({ ...track, estimatedYear: true, album: undefined }, [], 'Chile')[0]).toBe('¿De qué habla «La Conquistada»?');
  });

  it('abre un texto largo por frases enteras', () => {
    expect(opening('Uno dos tres. Cuatro cinco seis. Siete ocho.', 30)).toBe('Uno dos tres.');
    expect(opening('')).toBe('');
  });
});
