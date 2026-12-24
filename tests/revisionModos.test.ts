import { describe, expect, it, vi } from 'vitest';
import type { ArchiveSummary } from '@shared/archiveOrg';
import { mergeItems, type ArchaeologyBridge, type ArchaeologyItem } from '@/lib/archaeology';
import { queryParts, readAs, readMuseumQuery, searchMuseum } from '@/lib/museumSearch';
import { onlyDuring } from '@/lib/relevance';

const entry = (id: string, title: string, more: Partial<ArchiveSummary> = {}): ArchiveSummary => ({
  id, title, artist: 'Alguien', year: 1926, collection: 'georgeblood', detailsUrl: `https://archive.org/details/${id}`, imageUrl: '', ...more,
});
const archive = (list: ArchiveSummary[]) => ({ archive: { search: vi.fn(async () => list) } }) as unknown as ArchaeologyBridge;

describe('el museo no afirma países que no constan', () => {
  it.each([
    ['india', entry('hopi', 'Chant of the Snake Dance', { subject: ['Hopi Indian Chanters', 'American Indian music'] })],
    ['india', entry('red', 'Red Wing: Indian intermezzo music')],
    ['guinea', entry('png', 'Music From South New Guinea')],
    ['méxico', entry('nm', 'Folk music of New Mexico')],
    ['georgia', entry('ga', 'Folk songs from Atlanta, Georgia')],
  ])('«%s»', async (text, card) => {
    expect(await searchMuseum(readMuseumQuery(text), archive([card]))).toEqual([]);
  });

  it('y sigue encontrando lo que sí consta', async () => {
    expect(await searchMuseum(readMuseumQuery('india'), archive([entry('raga', 'Raga Bhairavi', { subject: ['Indian classical'] })]))).toHaveLength(1);
    expect(await searchMuseum(readMuseumQuery('guinea'), archive([entry('gn', 'Music of Guinea')]))).toHaveLength(1);
  });

  it('dónde se editó no pasa a ser de dónde es', () => {
    const base = { title: 'Uno', artist: 'Dos', year: 1960, evidence: [], rarityScore: 0 };
    const [one] = mergeItems([
      { ...base, id: 'a', playable: { kind: 'archive' } },
      { ...base, id: 'b', playable: null, countryCode: 'US', editedThere: true },
    ] as unknown as ArchaeologyItem[]);
    expect(one).toMatchObject({ countryCode: 'US', editedThere: true });
  });
});

describe('frases que se leían mal', () => {
  it('el son jarocho no es son cubano', () => {
    expect(readMuseumQuery('son jarocho').room).toBeUndefined();
    expect(readMuseumQuery('son cubano').room).toBe('cuba');
  });
  it('los 2000 son una década, y nunca se busca sin decir qué', () => {
    expect(readMuseumQuery('los 2000').years).toEqual({ from: 2000, to: 2009 });
    for (const text of ['música disco 70', 'discos', 'vinilos']) expect(queryParts(readMuseumQuery(text)), text).not.toEqual([]);
  });
  it('un apellido que es un país se busca como nombre si del país no hay nada', async () => {
    const query = readMuseumQuery('Louis Jordan');
    const found = await searchMuseum(query, archive([entry('lj', 'Caldonia', { artist: 'Louis Jordan' })]));
    expect(found).toHaveLength(1);
    expect(readAs(query, found)).toEqual({ countries: [], words: 'louis jordan' });
  });
});

describe('sin fecha, solo vale una carrera de entonces', () => {
  const years = { from: 1964, to: 1972 };
  it('quien empezó cuarenta años antes pudo grabarla antes', () => {
    expect(onlyDuring({ type: 'Person', begin: '1901', end: '1971' }, years)).toBe(false);
    expect(onlyDuring({ type: 'Group', begin: '1962', end: '1970' }, years)).toBe(true);
    expect(onlyDuring({ type: 'Group', begin: '1968' }, years)).toBe(false);
  });
});
