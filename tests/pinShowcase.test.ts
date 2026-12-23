import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { Track } from '@shared/types';
import { withCache } from '@/lib/cache';
import { buildShowcaseTracks } from '@/lib/globeShowcase';
import { classicsOfDay, pickRecording } from '@/lib/classics';

const track = (id: string, artist: string, countryCode: string, thumbnail = 'https://example.com/a.jpg'): Track => ({
  id: `yt:${id}`,
  videoId: id,
  artist,
  title: `Tema ${id}`,
  countryCode,
  thumbnail,
  origin: 'ytm-search',
});

describe('Globo de escritorio: vitrina de pines y caché Bandcamp', () => {
  it('sin nada que mostrar no inventa discos, y sin carátula no entra ninguno', () => {
    expect(buildShowcaseTracks({ finds: [], favorites: [], history: [] })).toEqual([]);
    expect(buildShowcaseTracks({ finds: [], favorites: [track('1', 'Minyo', 'JP', '')], history: [], classics: [track('2', 'Mulatu Astatke', 'ET', '')] })).toEqual([]);
  });

  it('completa con clásicos sin repetir país, y lo propio ocupa como mucho cuatro lugares', () => {
    const favorites = ['CL', 'AR', 'PE', 'BR', 'UY', 'BO'].map((code, i) => track(`f${i}`, `Artista ${i}`, code));
    const list = buildShowcaseTracks({ finds: [], favorites, history: [], classics: [track('c1', 'Os Mutantes', 'BR'), track('c2', 'Mulatu Astatke', 'ET')] });
    expect(list.map((t) => t.countryCode)).toEqual(['CL', 'AR', 'PE', 'BR', 'ET']);
  });

  it('un clásico solo vale si es esa canción, de ese artista y con carátula', () => {
    const classic = { artist: 'Mulatu Astatke', title: 'Yekermo Sew', countryCode: 'ET', city: 'Addis Ababa', style: 'Ethio-jazz' };
    const song = (artist: string, title: string, thumbnail = 'https://example.com/a.jpg'): Track => ({ ...track('x', artist, 'US', thumbnail), title });
    expect(pickRecording(classic, [song('Otra banda', 'Yekermo Sew'), song('Mulatu Astatke', 'Tezeta'), song('Mulatu Astatke', 'Yekermo Sew', '')])).toBeNull();
    expect(pickRecording(classic, [song('Mulatu Astatke', 'Yèkèrmo Sèw')])).toMatchObject({ countryCode: 'ET', city: 'Addis Ababa', style: 'Ethio-jazz' });
  });

  it('los clásicos del día cambian y no se repiten', () => {
    const day = 24 * 3600_000;
    const today = classicsOfDay(day * 100);
    expect(new Set(today.map((c) => c.countryCode)).size).toBe(today.length);
    expect(classicsOfDay(day * 101)).not.toEqual(today);
  });

  it('prioriza hallazgos y favoritas sin repetir país ni artista', () => {
    const list = buildShowcaseTracks({
      finds: [{ kind: 'cross', why: 'Cumbia en Japón', track: track('1', 'Minyo', 'JP') }],
      favorites: [track('2', 'Minyo', 'JP'), track('3', 'Os Mutantes', 'BR')],
      history: [{ track: track('4', 'Los Jaivas', 'CL') }],
    });
    expect(list[0].id).toBe('yt:1');
    expect(list[0].note).toBe('Cumbia en Japón');
    expect(list.some((t) => t.id === 'yt:3')).toBe(true);
    expect(list.some((t) => t.id === 'yt:4')).toBe(true);
    expect(new Set(list.map((t) => t.countryCode)).size).toBe(list.length);
  });

  it('cachea y une llamadas concurrentes de bridge.indie.releases', async () => {
    const releases = vi.fn(async () => [
      { artist: 'Banda Indie', title: 'Disco', url: 'https://banda.bandcamp.com/album/disco' },
    ]);
    const wrapped = withCache({ indie: { releases }, ytm: {}, spotify: {}, musicbrainz: {}, knowledge: {} } as unknown as AtlasBridge);
    const [a, b] = await Promise.all([
      wrapped.indie!.releases({ countryCode: 'CL', order: 'new' }),
      wrapped.indie!.releases({ countryCode: 'CL', order: 'new' }),
    ]);
    const c = await wrapped.indie!.releases({ countryCode: 'CL', order: 'new' });
    expect(releases).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(c).toEqual(a);
  });
});
