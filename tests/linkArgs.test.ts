import { describe, expect, it, vi } from 'vitest';
import { LINK_CHANNELS, LINK_WINDOW_CHANNELS, type LinkChannel } from '@shared/link';
import { LINK_ARGS, cleanLinkArgs, guardLink } from '@shared/linkArgs';
import { EMPTY_LIBRARY } from '@/lib/librarySync';
import type { Track } from '@shared/types';

const track: Track = {
  id: 'yt:abc', title: 'Canción', artist: 'Artista', artistId: 'UC1', nameShared: true, album: 'Disco', year: '1975',
  estimatedYear: true, durationSec: 201, thumbnail: 'https://i/x.jpg', videoId: 'abc', kind: 'song', spotifyUri: 'spotify:track:1',
  countryCode: 'CL', countrySource: 'youtube', city: 'Valdivia', countryHint: 'CL', style: 'cueca', genreSource: 'wikipedia',
  titleSays: 'style', note: 'nota', about: 'grupo', aboutSource: 'ai', aboutUrl: 'https://a', origin: 'ytm-radio', certainty: 'alta',
  unheard: true, views: 1200, audience: { count: 3, kind: 'monthly' }, artistSince: 1970, popularityUnchecked: true,
  countryUnchecked: true, kept: true, bpm: 120, bpmSource: 'ai', instruments: ['guitarra'], instrumentsSource: 'verified',
  match: { tier: 'strong', why: ['a'], near: 'b' },
  evidence: {
    premise: 'p', claim: 'c', context: 'x', status: 'verified', auto: true, checkedAt: 1,
    sources: [{ label: 'l', url: 'https://u', says: 's', quote: 'q' }],
    match: { asked: { artist: 'a', title: 't' }, found: { artist: 'a', title: 't', album: 'd' }, kind: 'exact' },
  },
};
const catalog = { groupsOnly: true, countryCode: 'CL', countries: ['CL'], region: 'r', fame: 'low', tags: ['folk'], beginFrom: 1960, beginTo: 1970, limit: 20, offset: 0 };
const criteria = { text: '', countryCode: 'CL', scene: '', decade: '1970', popularity: 'any', count: 20 };
const data = {
  favorites: [track], history: [{ track, playedAt: 5 }], saved: [{ id: 'exp-1', name: 'L', createdAt: 2, criteria, tracks: [track] }],
  artistCountry: { constructor: 'CL', otro: '' }, stamps: { 'fav:yt:abc': 3 }, removed: { 'saved:x': 4 }, historyClearedAt: 0,
};

const VALID: Record<LinkChannel, unknown[]> = {
  'accounts.get': [],
  'ytm.search': ['cueca', { limit: 8, kinds: ['song', 'video'] }],
  'ytm.searchPlaylists': ['cueca', 6],
  'ytm.playlistTracks': ['PL1', 300],
  'ytm.radio': ['abc'],
  'ytm.artistSongs': ['Los Jaivas', 20, undefined, { from: 1970, to: 1979 }],
  'ytm.artists': [''],
  'ytm.artistPage': ['Los Jaivas', 'UC1'],
  'ytm.album': ['MPRE1'],
  'ytm.suggestions': ['cue'],
  'ytm.myPlaylists': [],
  'ytm.likedSongs': [500],
  'ytm.createPlaylist': ['Título', '', ['abc', 'def']],
  'ytm.rate': ['abc', 'none'],
  'spotify.search': ['q', 6],
  'spotify.searchPlaylists': ['q'],
  'spotify.myPlaylists': [],
  'spotify.playlistTracks': ['37i9dQZF1DXcBWIGoYBM5M', 50],
  'spotify.createPlaylist': ['Nombre', 'd', [track]],
  'musicbrainz.artists': [catalog],
  'musicbrainz.recordings': [['a'], { from: 1970, to: 1980 }],
  'musicbrainz.locate': ['Congreso'],
  'musicbrainz.identify': [['Congreso'], { background: true }],
  'musicbrainz.areaCountries': [['a']],
  'musicbrainz.status': [],
  'musicbrainz.credits': ['a', 't'],
  'musicbrainz.labelReleases': ['Sublime Frequencies', 20],
  'musicbrainz.archivalReleases': [{ countryCode: 'ET', tag: 'ethio-jazz', label: 'Amha', yearFrom: 1969, yearTo: 1975, limit: 20 }],
  'wikidata.artists': [catalog],
  'wikidata.identify': [[{ name: 'Congreso', wikidataId: 'Q1', youtubeId: 'UC1' }]],
  'indie.releases': [{ countryCode: 'CL', tag: 'folk', order: 'rand' }],
  'crates.info': [],
  'crates.dig': [{ countryCode: 'CL', countries: ['CL'], tags: ['folk'], years: { from: 1970, to: 1980 }, guesses: true, limit: 40 }],
  'crates.alive': ['abc'],
  'crates.past': [['Congreso']],
  'crates.discs': ['Congreso'],
  'crates.byLabel': ['Fania', 25],
  'crates.archaeology': [{ countryCode: 'PE', tags: ['cumbia'], years: { from: 1968, to: 1978 }, limit: 20 }],
  'archive.search': [{ query: 'cumbia', country: 'PE', yearFrom: 1950, yearTo: 1975, collections: ['78rpm'], rows: 20, page: 1 }],
  'archive.item': ['78_sample-item'],
  'radio.stations': [{ countryCode: 'CL', tag: 'jazz', name: 'Radio', limit: 20 }],
  'ai.status': [],
  'ai.run': [{ task: 'leads', input: { text: 'cine', count: 20 } }, 'claude', { model: 'm', effort: 'low' }, 'tarea-1'],
  'ai.cancel': ['tarea-1'],
  'ai.limits': ['claude'],
  'ai.keyStatus': ['groq'],
  'knowledge.summary': ['Cueca', { lang: 'es', kind: 'music', hint: 'Chile' }],
  'knowledge.scene': [{ countryCode: 'CL', genre: 'folk', formedFrom: 1960, formedTo: 1970 }],
  'knowledge.pages': [{ lang: 'es', titles: ['Cueca'], namespace: 0, limit: 20, offset: 0, text: true }],
  'knowledge.tagged': [{ tags: ['folk'], all: true, limit: 50 }],
  'knowledge.tempos': [[{ artist: 'Soda Stereo', title: 'De música ligera' }]],
  'library.sync': [data],
  'desk.play': [{ tracks: [track], index: 0, position: 73, title: 'Lista' }],
};

const channels = [...LINK_CHANNELS, ...LINK_WINDOW_CHANNELS];

describe('argumentos que llegan del teléfono', () => {
  it('la tabla cubre exactamente los canales del enlace', () => {
    expect(Object.keys(LINK_ARGS).sort()).toEqual([...channels].sort());
  });

  it.each(channels)('%s: una llamada válida pasa sin cambiar', (channel) => {
    const wire = JSON.parse(JSON.stringify(VALID[channel])) as unknown[];
    expect(cleanLinkArgs(channel, VALID[channel])).toEqual(VALID[channel]);
    // Por la red los huecos llegan como `null`.
    expect(cleanLinkArgs(channel, wire)).toEqual(VALID[channel]);
  });

  it('los opcionales vacíos valen, y lo que sobra se descarta', () => {
    expect(cleanLinkArgs('ytm.search', ['q', null])).toEqual(['q']);
    expect(cleanLinkArgs('ytm.likedSongs', [])).toEqual([]);
    expect(cleanLinkArgs('knowledge.summary', ['t', 'es'])).toEqual(['t', 'es']);
    expect(cleanLinkArgs('ytm.radio', ['a', 5, 'sobra'])).toEqual(['a', 5]);
    expect(cleanLinkArgs('accounts.get', ['sobra'])).toEqual([]);
    expect(cleanLinkArgs('ytm.search', ['q', { limit: 2, otro: 1 }])).toEqual(['q', { limit: 2 }]);
  });

  it('la biblioteca conserva todos sus campos', () => {
    const [out] = cleanLinkArgs('library.sync', [EMPTY_LIBRARY])!;
    expect(Object.keys(out as object).sort()).toEqual(Object.keys(EMPTY_LIBRARY).sort());
  });

  const proto = JSON.parse('{"__proto__":{"x":1},"order":"new","tags":[]}') as unknown;
  const bad: Array<[string, unknown]> = [
    ['ytm.search', [3]],
    ['ytm.search', []],
    ['ytm.search', ['x'.repeat(100_000)]],
    ['ytm.radio', ['a', NaN]],
    ['ytm.radio', ['a', -1]],
    ['ytm.radio', ['a', '5']],
    ['ytm.rate', ['a', 'love']],
    ['ytm.createPlaylist', ['t', 'd', Array(20_000).fill('a')]],
    ['musicbrainz.identify', [Array(5000).fill('a')]],
    ['musicbrainz.identify', [['a', 1]]],
    ['musicbrainz.artists', [{ limit: Infinity }]],
    ['indie.releases', [proto]],
    ['knowledge.tagged', [proto]],
    ['ai.run', [{ task: 'borrar-todo' }, 'claude']],
    ['ai.run', [{ task: 'leads', input: { text: 'x' } }, 'otra']],
    ['ai.keyStatus', ['claude']],
    ['library.sync', ['x']],
    ['library.sync', [{ favorites: Array(60_000).fill(track) }]],
    ['library.sync', [{ historyClearedAt: 'ayer' }]],
    ['desk.play', [{ tracks: 'nada' }]],
    ['desk.play', []],
    ['system.reset', []],
    ['__proto__', []],
    ['constructor', []],
    ['ytm.search', 'q'],
    ['spotify.playlistTracks', ['../../me', 10]],
    ['spotify.playlistTracks', ['pl/tracks?x=1']],
    ['spotify.playlistTracks', ['ab']],
  ];
  it.each(bad)('rechaza %s (%#)', (channel, args) => {
    expect(cleanLinkArgs(channel, args)).toBeNull();
  });

  it('una canción dañada se salta sin tumbar la biblioteca, y un dato raro se descarta', () => {
    const odd = { id: 'a', title: 't', artist: 'b', views: null, kind: 'otra', evidence: { premise: 1 }, extra: 1 };
    const [out] = cleanLinkArgs('library.sync', [{ favorites: [odd, { id: 1 }, 'x'] }])!;
    expect(out).toEqual({ favorites: [{ id: 'a', title: 't', artist: 'b' }] });
  });

  it('nada se ejecuta si no pasa, y el error no repite lo recibido', async () => {
    const call = vi.fn(async () => 'hecho');
    const guarded = guardLink(call);
    await expect(guarded('ytm.search', [{ secreto: 'abc' }])).rejects.toThrow(/^\[UNSUPPORTED\] Petición inválida\.$/);
    expect(call).not.toHaveBeenCalled();
    await expect(guarded('ytm.search', ['q', null, 'x'])).resolves.toBe('hecho');
    expect(call).toHaveBeenCalledWith('ytm.search', ['q']);
  });
});
