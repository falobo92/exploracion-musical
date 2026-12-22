import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import { BandcampClient, cleanIndieQuery, indieTag, parseIndie, type IndieRelease } from '@shared/bandcamp';
import { parseAudience } from '@shared/ytCore';
import type { Track } from '@shared/types';
import { audienceViews, probeArtistFame } from '@/lib/discovery';
import { findRarities, planFinds } from '@/lib/finds';
import { formatAudience } from '@/lib/format';
import { indieIdentities, indieSong, placeCountry } from '@/lib/indie';
import { releaseFits } from '@/lib/relevance';
import { sortTracks } from '@/lib/sortTracks';
import { cleanYears } from '@shared/searchIntent';

const NOW = Date.parse('2026-12-22T15:00:00Z');
const release = (artist: string, extra: Partial<IndieRelease> = {}): IndieRelease => ({
  artist, title: `Disco de ${artist}`, track: `Tema de ${artist}`, date: '2026-12-10', place: 'Valdivia, Chile', url: `https://${indieTag(artist)}.bandcamp.com/album/x`, ...extra,
});
const song = (artist: string, title: string, extra: Partial<Track> = {}): Track => ({ id: `yt:${artist}:${title}`, videoId: `${artist}${title}`, title, artist, origin: 'ytm-search', kind: 'song', durationSec: 200, ...extra });

describe('Bandcamp: lo que cada artista dice de sí mismo', () => {
  it('lee los discos y separa al artista del sello que lo publica', () => {
    const list = parseIndie({ results: [
      { title: 'Uno', itemUrl: 'https://a.bandcamp.com/album/uno?from=x', bandName: 'La Banda', bandLocation: 'Valdivia, Chile', releaseDate: '2026-12-10 00:00:00 UTC', playerData: { title: 'Tema' } },
      { title: 'Dos', itemUrl: 'https://sello.bandcamp.com/album/dos', bandName: 'Un Sello', albumArtist: 'Otra Banda', bandLocation: 'Berlin, Germany' },
      { title: 'Varios', itemUrl: 'https://sello.bandcamp.com/album/tres', bandName: 'Un Sello', albumArtist: 'Various Artists' },
      { title: 'Sin dirección', bandName: 'Nadie' },
    ] });
    expect(list).toMatchObject([
      { artist: 'La Banda', track: 'Tema', date: '2026-12-10', url: 'https://a.bandcamp.com/album/uno' },
      { artist: 'Otra Banda', label: 'Un Sello' },
    ]);
    expect(list[0].label).toBeUndefined();
    expect(parseIndie(null)).toEqual([]);
  });

  it('no convierte un país desconocido en «todo el mundo»', () => {
    expect(cleanIndieQuery({ countryCode: 'ZZ', tag: 'rock', order: 'top' })).toBeNull();
    expect(cleanIndieQuery({ order: 'top' })).toBeNull();
    expect(cleanIndieQuery({ countryCode: 'cl', tag: 'Post Punk', order: 'otra' })).toEqual({ countryCode: 'CL', tag: 'post-punk', order: 'top' });
  });

  it('reconoce el país escrito y no adivina el dudoso', () => {
    expect(['Valdivia, Chile', 'Glasgow, UK', 'Austin, Texas', 'Montreal, Quebec'].map(placeCountry)).toEqual(['CL', 'GB', 'US', 'CA']);
    expect(placeCountry('Atlanta, Georgia')).toBeUndefined();
    expect(placeCountry(undefined)).toBeUndefined();
  });

  it('recuerda la respuesta y se detiene cuando el sitio pide esperar', async () => {
    const ok = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ results: [] }) }));
    const client = new BandcampClient(ok);
    await client.releases({ countryCode: 'CL', order: 'new' });
    await client.releases({ countryCode: 'CL', order: 'new' });
    expect(ok).toHaveBeenCalledTimes(1);
    const busy = vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) }));
    const paused = new BandcampClient(busy);
    await expect(paused.releases({ countryCode: 'CL', order: 'new' })).rejects.toThrow('429');
    await expect(paused.releases({ countryCode: 'PE', order: 'new' })).rejects.toThrow('esperar');
    expect(busy).toHaveBeenCalledTimes(1);
  });

  it('respeta la época y deja como pista el país de un sello', () => {
    const list = [release('Vieja', { date: '2015-01-01' }), release('Nueva'), release('De sello', { label: 'Un Sello' })];
    const found = indieIdentities([{ tag: 'rock', list }], { countryCode: 'CL', tags: ['rock'], popularity: 'any', released: { from: 2024, to: 2026 } });
    expect(found.map((a) => a.name)).toEqual(['Nueva', 'De sello']);
    expect(found[0]).toMatchObject({ countryCode: 'CL', area: 'Valdivia', source: 'bandcamp' });
    expect(found[1]).toMatchObject({ countryCode: undefined, countryHint: 'CL' });
  });

  it('un tocayo con otra canción no vale', async () => {
    const [artist] = indieIdentities([{ list: [release('Kolumbia')] }], { countryCode: 'CL', tags: [], popularity: 'any' });
    const bridge = (title: string) => ({ ytm: { search: async () => [song('Kolumbia', title, { artistId: 'UC1' })] } }) as unknown as AtlasBridge;
    expect(await indieSong(bridge('Wiklinowe Sny'), artist)).toBeNull();
    expect(await indieSong(bridge('Tema de Kolumbia'), artist)).toMatchObject({ year: '2026', origin: 'bandcamp' });
    expect(artist.youtubeIds).toEqual(['UC1']);
  });
});

describe('Popularidad según el público del artista', () => {
  it('lee oyentes y suscriptores, y los dice con su nombre', () => {
    expect(formatAudience({ count: 70_000, kind: 'monthly' })).toBe('70 mil oyentes al mes');
    expect(formatAudience({ count: 159, kind: 'subscribers' })).toBe('159 suscriptores');
    expect(parseAudience('sin cifras')).toBeUndefined();
  });

  it('la cifra del artista manda sobre un vídeo ajeno muy visto', async () => {
    const search = vi.fn(async () => [song('Hesse Kasselito', 'En vivo', { kind: 'video', views: 101_000_000 })]);
    const audience = { count: 7120, kind: 'subscribers' as const };
    const bridge = { ytm: { search, artists: async () => [{ id: 'UC9', name: 'Hesse Kasselito', audience }] } } as unknown as AtlasBridge;
    const fame = await probeArtistFame(bridge, ['Hesse Kasselito']);
    expect([...fame.values()]).toEqual([audienceViews(audience)]);
    expect(search).not.toHaveBeenCalled();
  });

  it('ordena de menos a más conocido, con lo desconocido al final', () => {
    const list = [song('C', '1'), song('B', '2', { audience: { count: 900_000, kind: 'monthly' } }), song('A', '3', { audience: { count: 50, kind: 'subscribers' } })];
    expect(sortTracks(list, 'audience-asc').map((t) => t.artist)).toEqual(['A', 'B', 'C']);
  });
});

describe('Época de cada canción', () => {
  const nineties = { from: 1990, to: 1999 };
  it.each([
    ['イッサイガッサイ ～2019 Ver.～', false], ['THE RED MAGIC (Live at Hall, 2024)', false], ['Tema - 2021 Mix', false],
    ['Urban Grammar (1998)', true], ['Just Like Eddy (2001 Digital Remaster)', true], ['2001', true], ['Tema (con 50 Cent)', true],
  ])('«%s» en los 90: %s', (title, fits) => {
    expect(releaseFits(song('X', title), nineties, true)).toBe(fits);
  });

  it('un período mal escrito se ignora', () => {
    expect(cleanYears({ from: 1990, to: 1999 })).toEqual(nineties);
    expect([cleanYears(undefined), cleanYears({ from: 'a', to: 3 }), cleanYears({ from: 2000, to: 1990 })]).toEqual([undefined, undefined, undefined]);
  });
});

describe('Hallazgos de hoy', () => {
  it('no repite país y busca cada estilo lejos de su casa', () => {
    for (let n = 0; n < 30; n++) {
      const plans = planFinds({ heard: new Set(['CL']) }).flat();
      expect(new Set(plans.map((p) => p.countryCode)).size).toBe(plans.length);
      expect(plans.some((p) => p.style?.tag === 'cumbia' && ['CO', 'CL', 'PE', 'MX', 'AR'].includes(p.countryCode))).toBe(false);
    }
  });

  const bridgeOf = (list: IndieRelease[]) => ({
    indie: { releases: async () => list },
    ytm: {
      search: async (q: string) => list.filter((r) => q.startsWith(r.artist)).map((r) => song(r.artist, r.track!, { artistId: `UC${r.artist}` })),
      artists: async (name: string) => [{ id: `UC${name}`, name, audience: { count: 40, kind: 'subscribers' } }],
    },
  }) as unknown as AtlasBridge;

  it('cada porqué dice solo lo comprobado, y lo ya conocido no cuenta como hallazgo', async () => {
    const found = await findRarities(bridgeOf([release('Banda Conocida'), release('Banda Secreta')]), { heard: new Set(), known: new Set(['banda conocida']), now: NOW });
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((f) => f.track.artist === 'Banda Secreta')).toBe(true);
    expect(found.find((f) => f.kind === 'new')?.why).toMatch(/^Salió el 10 de diciembre en /);
    expect(found.find((f) => f.kind === 'deep')?.why).toMatch(/^Solo 40 suscriptores/);
  });

  it('un disco viejo o con fecha futura no se presenta como recién salido', async () => {
    const found = await findRarities(bridgeOf([release('Vieja', { date: '2020-01-01' }), release('Futura', { date: '2027-03-01' })]), { heard: new Set(), known: new Set(), now: NOW });
    expect(found.some((f) => f.kind === 'new')).toBe(false);
  });

  it('sin Bandcamp o sin respuesta no inventa nada', async () => {
    expect(await findRarities({ ytm: {} } as unknown as AtlasBridge, { heard: new Set(), known: new Set() })).toEqual([]);
    expect(await findRarities(bridgeOf([]), { heard: new Set(), known: new Set() })).toEqual([]);
  });
});
