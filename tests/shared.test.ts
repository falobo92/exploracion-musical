import { describe, expect, it } from 'vitest';
import { buildArtistQuery } from '@shared/musicbrainz';
import { formatDuration, normalize, overlap, shuffle, splitArtistTitle, trackKey } from '@shared/text';
import { decodeBridgeError, encodeBridgeError } from '@shared/bridge';

describe('texto', () => {
  it('normaliza tildes, mayúsculas y espacios', () => {
    expect(normalize('  Café   TACVBA ')).toBe('cafe tacvba');
    expect(trackKey('Los Mirlos', 'La Danza del Petrolero')).toBe('q:los-mirlos::la-danza-del-petrolero');
  });

  it('mide coincidencia de palabras', () => {
    expect(overlap('Los Destellos', 'los destellos - constelación')).toBe(1);
    expect(overlap('Chacalón', 'Los Shapis')).toBe(0);
  });

  it('separa artista y título de vídeos de YouTube', () => {
    expect(splitArtistTitle('Los Mirlos - La Danza del Petrolero (Official Video)')).toEqual({ artist: 'Los Mirlos', title: 'La Danza del Petrolero' });
    expect(splitArtistTitle('Cumbia del Sol [Audio]')).toEqual({ title: 'Cumbia del Sol' });
  });

  it('formatea duraciones', () => {
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3723)).toBe('1:02:03');
    expect(formatDuration(undefined)).toBe('');
  });

  it('baraja sin perder elementos', () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const items = [1, 2, 3, 4, 5, 6];
    const out = shuffle(items, random);
    expect([...out].sort()).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('MusicBrainz', () => {
  it('arma consultas por país, etiqueta y época', () => {
    const q = buildArtistQuery({ countryCode: 'cl', tags: ['post-punk'], beginFrom: 1975, beginTo: 1989 });
    expect(q).toBe('country:CL AND tag:"post\\-punk" AND begin:[1975 TO 1989] AND (type:group OR type:person)');
  });

  it('combina varias etiquetas con OR', () => {
    expect(buildArtistQuery({ tags: ['cumbia', 'psychedelic'] })).toContain('(tag:"cumbia" OR tag:"psychedelic")');
  });
});

describe('errores del puente', () => {
  it('conserva el código a través del IPC', () => {
    const err = new Error(`Error invoking remote method: ${encodeBridgeError('NOT_LOGGED_IN', 'Conecta Spotify')}`);
    expect(decodeBridgeError(err)).toEqual({ code: 'NOT_LOGGED_IN', message: 'Conecta Spotify' });
  });
});

describe('cliente de MusicBrainz', () => {
  it('reintenta cuando el servicio está ocupado', async () => {
    const { MusicBrainzClient } = await import('@shared/musicbrainz');
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      if (calls === 1) return new Response('', { status: 503 });
      return new Response(JSON.stringify({ artists: [{ id: '1', name: 'Los Destellos', country: 'PE', score: 100, tags: [{ name: 'cumbia', count: 3 }] }] }), { status: 200 });
    };
    const client = new MusicBrainzClient(fetchFn as unknown as typeof fetch);
    const found = await client.locate('Los Destellos');
    expect(calls).toBe(2);
    expect(found).toMatchObject({ countryCode: 'PE', tags: ['cumbia'] });
  }, 10000);
});
