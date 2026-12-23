import { describe, expect, it } from 'vitest';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { interpret } from '@/lib/interpret';
import { premiseOf } from '@/lib/premise';

/** Frases que la búsqueda leía mal. Cada una dice qué hay que entender, no cómo. */
const CASES: Array<[string, { theme?: string; genre?: string; place?: string; decade?: string; like?: string; fixed?: string; open?: false; rest?: string[] }]> = [
  ['musica antisistema', { theme: 'antisistema' }],
  ['busca musica en contra del sistema', { theme: 'antisistema' }],
  ['punk anti sistema', { theme: 'antisistema', genre: 'punk' }],
  ['punk rock hardcore antisistema', { theme: 'antisistema', genre: 'punk' }],
  ['musica antisistena', { theme: 'antisistema', fixed: 'antisistema' }],
  ['canciones contra la policía', { theme: 'policia', rest: [] }],
  ['punk del País Vasco contra la policía', { theme: 'policia', genre: 'punk', place: 'ES' }],
  ['musica feminista mexicana', { theme: 'feminismo', place: 'MX' }],
  ['canciones obreras italianas', { theme: 'obrera', place: 'IT' }],
  ['working class anthems', { theme: 'obrera', rest: [] }],
  ['desamor', { theme: 'desamor' }],
  ['quiero música de bandas latinoamericanas que hablen de lo mal que está el mundo', { theme: 'protesta' }],
  ['punk rock hardcore', { genre: 'punk', open: false }],
  ['recomiendame rock argentino', { genre: 'rock', place: 'AR', open: false }],
  ['ponme algo de jazz', { genre: 'jazz', open: false }],
  ['me puedes buscar tango por favor', { genre: 'tango', open: false }],
  ['rock chileno de los setenta', { genre: 'rock', place: 'CL', decade: '1970', open: false }],
  ['cumbia villera', { genre: 'cumbia villera', open: false }],
  ['thrash metal', { genre: 'thrash metal', open: false }],
  ['zamrock', { genre: 'zamrock', open: false }],
  ['black metal noruego', { genre: 'black metal', place: 'NO', open: false }],
  ['regeton antiguo', { genre: 'reggaeton', open: false }],
  ['rock pero menos comercial', { genre: 'rock', open: false }],
  ['movida madrileña', { genre: 'movida madrileña', open: false }],
  ['rock radical vasco', { genre: 'rock radical vasco', open: false }],
  ['musica como Manu Chao', { like: 'Manu Chao' }],
  ['parecido a Víctor Jara pero más oscuro', { like: 'Víctor Jara' }],
];

describe('entiende lo que se le pide', () => {
  it.each(CASES)('%s', (text, want) => {
    const r = interpret(text);
    if (want.theme) expect(r.themes?.map((t) => t.id)).toContain(want.theme);
    if (want.genre) expect(r.genres).toContain(want.genre);
    if (want.place) expect(r.places).toEqual([want.place]);
    if (want.decade) expect(r.decade).toBe(want.decade);
    if (want.like) expect(r.likeTo).toBe(want.like);
    if (want.fixed) expect(r.fixed?.map((f) => f.to)).toContain(want.fixed);
    if (want.rest) expect(r.rest).toEqual(want.rest);
    expect(r.excludeArtists ?? []).toEqual([]);
    // Un estilo con su lugar y su época se busca en la escena, no palabra por palabra.
    if (want.open === false) expect(premiseOf({ ...EMPTY_CRITERIA, text }, r)).toBeNull();
  });

  it('un nombre propio no se corrige ni se convierte en tema', () => {
    for (const name of ['Sumo', 'Daft Punk', 'Los Prisioneros', 'Rosalía', 'Marea', 'Kortatu', 'no tengo idea']) {
      const r = interpret(name);
      expect(r.fixed, name).toBeUndefined();
      expect(r.themes, name).toBeUndefined();
    }
  });

  it('las canciones que empiezan por «como» no piden un parecido', () => {
    for (const t of ['Como la flor', 'Like a Rolling Stone', 'como la cigarra', 'como agua para chocolate']) expect(interpret(t).likeTo, t).toBeUndefined();
    expect(interpret('como Manu Chao').likeTo).toBe('Manu Chao');
    expect(interpret('tipo Bersuit').likeTo).toBe('Bersuit');
    expect(interpret('estilo Manu Chao').likeTo).toBe('Manu Chao');
  });

  it('lo que no se quiere se entiende como tal', () => {
    expect(interpret('musica antisistema excepto Soda Stereo y Charly García').excludeArtists).toEqual(['soda stereo', 'charly garcia']);
    expect(interpret('musica antisistema excepto Ska-P')).toMatchObject({ excludeArtists: ['ska p'] });
    expect(interpret('musica antisistema excepto Ska-P').genres ?? []).not.toContain('ska');
    expect(interpret('salsa sin Marc Anthony')).toMatchObject({ excludeArtists: ['marc anthony'], genres: ['salsa'], avoid: [] });
    expect(interpret('cumbia que no sea villera')).toMatchObject({ avoid: expect.arrayContaining(['villera']) as string[], open: [] });
    expect(interpret('todo menos cumbia').genres ?? []).not.toContain('cumbia');
    expect(interpret('todo menos cumbia').avoid).toContain('cumbia');
    const r = interpret('rock pero no en inglés');
    expect(r.genres).toContain('rock');
    expect(r.language).toBeUndefined();
    expect(r.area).toMatchObject({ mode: 'except', codes: expect.arrayContaining(['US', 'GB']) as string[] });
    expect(interpret('Sin Bandera').avoid).toEqual([]);
    expect(interpret('canciones sin voces').avoid).toContain('vocal');
  });

  it('erratas cortas y mezclas de idiomas', () => {
    expect(interpret('rok chileno')).toMatchObject({ places: ['CL'], genres: ['rock'] });
    expect(interpret('regaton').genres).toContain('reggaeton');
    expect(interpret('german krautrock')).toMatchObject({ places: ['DE'], genres: ['krautrock'] });
    expect(interpret('music for working out').activity).toBe('correr');
  });

  it('excluir a alguien sigue siendo excluirlo', () => {
    const r = interpret('musica chilena excepto Los Prisioneros');
    expect(r).toMatchObject({ places: ['CL'], rest: [] });
    expect(r.excludeArtists?.map((a) => a.toLowerCase())).toEqual(['los prisioneros']);
  });
});
