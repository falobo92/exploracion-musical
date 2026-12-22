import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { ArtistIdentity, Track } from '@shared/types';
import { cityName } from '@shared/cities';
import { artistLookupKey, buildArtistQuery } from '@shared/musicbrainz';
import { inRegion, regionById, regionIn } from '@shared/regions';
import { leadArtist } from '@shared/trackMatch';
import { EMPTY_CRITERIA, discover, mergeResults, namesOtherCountry, planTargets } from '@/lib/discovery';
import { chooseIdentity, chooseTrackIdentity, identifyArtists } from '@/lib/identity';
import { interpret } from '@/lib/interpret';
import { isSingleTrack, isUsefulList, listFitsExclusion } from '@/lib/quality';
import { rankTracks } from '@/lib/ranking';
import { genreStrength, matchesGenre, searchedArtist } from '@/lib/relevance';
import { canonicalQuery, searchKey } from '@/lib/searchQuery';

const song = (artist: string, title: string, extra: Partial<Track> = {}): Track => ({ id: `yt:${artist}-${title}`, videoId: `${artist}-${title}`, artist, title, durationSec: 200, kind: 'song', ...extra });
const who = (name: string, extra: Partial<ArtistIdentity> = {}): ArtistIdentity => ({ name, tags: [], score: 100, type: 'Group', ...extra });
const accounts = { youtube: { connected: false }, spotify: { connected: false } };

describe('regiones: Escocia no es «Reino Unido»', () => {
  const scotland = regionById('scotland')!;

  it('la frase, la etiqueta visible y la consulta guardada hablan de la región', () => {
    const r = interpret('punk escocés');
    expect(r.regionId).toBe('scotland');
    expect(r.chips).toContain('Escocia');
    expect(r.summary).toContain('de Escocia');
    expect(r.summary).not.toContain('Reino Unido');
    // Escrito de otra forma es la misma búsqueda, y no la de todo el país.
    const key = (text: string) => searchKey(canonicalQuery({ ...EMPTY_CRITERIA, text }, interpret(text)));
    expect(key('punk de Escocia')).toBe(key('punk escocés'));
    expect(key('punk británico')).not.toBe(key('punk escocés'));
    expect(interpret('rock de Gran Bretaña').regionId).toBeUndefined();
    expect(regionIn('gran bretana')).toBeUndefined();
  });

  it('un nombre propio no se vuelve región', () => {
    expect(interpret('Vasco Rossi').regionId).toBeUndefined();
  });

  it('las islas y regiones con música propia se entienden por su nombre o su gentilicio', () => {
    const asked: Record<string, string> = {
      'música rapa nui': 'rapa-nui', 'música de Isla de Pascua': 'rapa-nui', 'canto pascuense': 'rapa-nui', 'canto difónico de Tuvá': 'tuva', 'taarab de Zanzíbar': 'zanzibar',
      'gamelán balinés': 'bali', 'canciones de Okinawa': 'okinawa', 'vals chilote': 'chiloe', 'folclore de las Azores': 'azores', 'bailinho da Madeira': 'madeira',
    };
    for (const [text, id] of Object.entries(asked)) expect(interpret(text).regionId, text).toBe(id);
    // Sonar parecido no basta.
    for (const text of ['baladas para bailar', 'rock balcánico', 'chilena de Oaxaca']) expect(interpret(text).regionId, text).toBeUndefined();
  });

  it('se comprueba por la ciudad o la etiqueta, nunca solo por el país', () => {
    expect(inRegion(who('The Exploited', { countryCode: 'GB', area: 'Edinburgh' }), scotland)).toBe('yes');
    expect(inRegion(who('The Skids', { places: ['Dunfermline'] }), scotland)).toBe('yes');
    expect(inRegion(who('X', { countryCode: 'GB', tags: ['scottish punk'] }), scotland)).toBe('yes');
    expect(inRegion(who('The Clash', { countryCode: 'GB', area: 'London' }), scotland)).toBe('no');
    expect(inRegion(who('Y', { countryCode: 'GB', area: 'United Kingdom' }), scotland)).toBe('unknown');
    // Hay un Perth en Australia.
    expect(inRegion(who('Z', { countryCode: 'AU', area: 'Perth' }), scotland)).toBe('no');
  });

  it('MusicBrainz se consulta por sus ciudades', () => {
    const query = buildArtistQuery({ countryCode: 'GB', region: 'scotland', tags: ['punk'] });
    expect(query).toContain('area:("Scotland" OR "Glasgow"');
    expect(query).not.toContain('country:');
  });

  it('discover deja fuera a los ingleses en «punk escocés»', async () => {
    const people: Record<string, ArtistIdentity> = {
      'the exploited': who('The Exploited', { countryCode: 'GB', area: 'Edinburgh', tags: ['punk'] }),
      'the clash': who('The Clash', { countryCode: 'GB', area: 'London', tags: ['punk'] }),
      'solo pais': who('Solo Pais', { countryCode: 'GB', tags: ['punk'] }),
    };
    const bridge = {
      platform: 'desktop',
      ytm: {
        search: async () => [song('The Clash', 'London Calling'), song('The Exploited', 'Dogs of War'), song('Solo Pais', 'Tema')],
        searchPlaylists: async () => [], playlistTracks: async () => [], radio: async () => [],
      },
      musicbrainz: {
        artists: async () => [], recordings: async () => [], areaCountries: async () => ({}),
        identify: async (names: string[]) => Object.fromEntries(names.map((n) => [artistLookupKey(n), [people[artistLookupKey(n)]].filter(Boolean)])),
      },
    } as unknown as AtlasBridge;
    const { tracks, log } = await discover({ ...EMPTY_CRITERIA, text: 'punk escocés', popularity: 'any', count: 5 }, { bridge, accounts });
    expect(tracks.map((t) => t.artist)).toEqual(['The Exploited']);
    expect(log.place).toBe('Escocia');
    expect(log.selection).not.toContain('Reino Unido comprobado');
  });
});

describe('qué cuenta como canción', () => {
  it('fuera música de catálogo, partituras, versiones y letras traducidas', () => {
    for (const [artist, title] of [
      ['ElectroAnimals', 'Upbeat Funky Groovy'], ['WavebeatsMusic', 'Happy Days'], ['X', 'Upbeat Corporate Background'], ['X', 'Bohemian Rhapsody (Piano Cover)'],
      ['X', 'Here Comes the Sun PARTITURA'], ['X', 'Creep (Sub Español)'], ['X', 'Zombie - subtitulada'], ['X', 'Dark Type Beat'], ['X', 'Boom Bap 90 BPM'],
    ]) expect(isSingleTrack(song(artist, title)), `${artist} — ${title}`).toBe(false);
  });
  it('sin llevarse canciones de verdad', () => {
    for (const [artist, title] of [
      ['Roxy Music', 'Virginia Plain'], ['The Beatles', 'Something'], ['Kool & The Gang', 'Get Down on It'], ['Funkadelic', 'Good Vibes'],
      ['Los Prisioneros', 'El baile de los que sobran'], ['Fugees', 'Ready or Not'], ['Undercover Agents', 'Undercover'],
    ]) expect(isSingleTrack(song(artist, title)), `${artist} — ${title}`).toBe(true);
    expect(isSingleTrack(song('X', 'Y (cover)'), { allowCovers: true })).toBe(true);
  });
  it('no abre listas de karaoke ni de música sin derechos', () => {
    expect(isUsefulList('No Copyright Background Music')).toBe(false);
    expect(isUsefulList('Karaoke de los 80')).toBe(false);
    expect(isUsefulList('Punk chileno esencial')).toBe(true);
  });
  it('una remasterización no es otra canción', () => {
    const list = [song('A', 'Tema'), song('A', 'Tema (Remastered 2009)'), song('A', 'Otro')];
    expect(mergeResults([list], 10, 3).map((t) => t.title)).toEqual(['Tema', 'Otro']);
  });
});

describe('género y artista principal', () => {
  it('«post-punk» no acredita punk, pero sí rock', () => {
    expect(matchesGenre(['post-punk'], ['punk'])).toBe(false);
    expect(matchesGenre(['punk rock'], ['punk'])).toBe(true);
    expect(matchesGenre(['post-punk'], ['rock'])).toBe(true);
    expect(matchesGenre(['post-punk'], ['post-punk'])).toBe(true);
  });
  it('quien hace sobre todo rap pesa más que quien lo roza', () => {
    const rapper = genreStrength(['hip hop', 'japanese hip hop', 'rap'], ['hip hop', 'rap']);
    const idol = genreStrength(['j-pop', 'dance-pop', 'pop', 'r&b', 'hip hop'], ['hip hop', 'rap']);
    expect(rapper).toBeGreaterThan(0.9);
    expect(idol).toBeLessThan(0.35);
  });
  it('un invitado no trae la canción de otro', () => {
    expect(leadArtist('Dj Honda', 'Bebeshito, Dj Honda')).toBe(false);
    expect(leadArtist('Dj Honda', 'Dj Honda, KRS-One')).toBe(true);
    expect(leadArtist('Kool & The Gang', 'Kool & The Gang')).toBe(true);
  });
  it('una actividad no consulta el catálogo por estilos que nadie pidió', () => {
    const text = 'música para hacer aseo';
    expect(planTargets({ ...EMPTY_CRITERIA, text }, interpret(text)).every((t) => t.tags.length === 0)).toBe(true);
  });
});

describe('orden final', () => {
  it('comprobadas primero, sin repetir artista antes de tiempo y con el género claro delante', () => {
    const strength: Record<string, number> = { Rapera: 1, Idol: 0.2, Dudosa: 1 };
    const list = [song('Idol', '1'), song('Dudosa', '1', { countryUnchecked: true }), song('Rapera', '1'), song('Rapera', '2')];
    const out = rankTracks(list, { strength: (t) => strength[t.artist], needsCountry: true });
    expect(out.map((t) => `${t.artist} ${t.title}`)).toEqual(['Rapera 1', 'Idol 1', 'Rapera 2', 'Dudosa 1']);
  });
  it('con período, una canción fechada va antes que una sin año', () => {
    const out = rankTracks([song('A', '1'), song('B', '1', { year: '1974' }), song('C', '1', { year: '1975', estimatedYear: true })], { needsYear: true });
    expect(out.map((t) => t.artist)).toEqual(['B', 'A', 'C']);
  });
});

describe('la nota cuando buscas a un artista', () => {
  const by = (artist: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${artist}${i}`, artist, title: `Tema ${i}` }) as Track);

  it('«Daft Punk» es un artista, no una búsqueda de punk', () => {
    expect(searchedArtist('daft punk', [...by('Daft Punk', 8), ...by('Justice', 1)])).toBe('Daft Punk');
  });

  it('un género no se confunde con un artista que se llama igual', () => {
    expect(searchedArtist('tropicália', [...by('Tropicália', 1), ...by('Os Mutantes', 6)])).toBeUndefined();
    expect(searchedArtist('', by('Daft Punk', 8))).toBeUndefined();
  });
});

describe('no se afirma lo que no consta', () => {
  it('las ciudades se leen en español y las demás quedan como están', () => {
    expect([cityName('Edinburgh'), cityName('Addis Ababa'), cityName('Niafunké'), cityName(undefined)]).toEqual(['Edimburgo', 'Adís Abeba', 'Niafunké', undefined]);
  });

  it('un nombre compartido no acredita el país, salvo que el canal esté enlazado', () => {
    const channel = 'UCYvK6UYKyaf0ykPLh7lWwBw';
    const juice: ArtistIdentity = { name: 'Juice', source: 'wikidata', countryCode: 'JP', tags: ['hip hop'], score: 100 };
    expect(chooseTrackIdentity([juice], {}, ['JP'])).toMatchObject({ certain: true });
    expect(chooseTrackIdentity([juice], { nameShared: true }, ['JP'])).toMatchObject({ certain: false, ambiguous: true });
    expect(chooseTrackIdentity([{ ...juice, youtubeIds: [channel] }], { nameShared: true, artistId: channel }, ['JP'])).toMatchObject({ certain: true });
  });

  it('un homónimo de una ciudad sin país conocido impide afirmar el país del otro', () => {
    const cornish: ArtistIdentity = { name: "Fisherman's Friends", area: 'Port Isaac', tags: [], score: 100 };
    const german: ArtistIdentity = { name: "Fisherman's Friends", countryCode: 'DE', tags: [], score: 90 };
    expect(chooseIdentity([cornish, german], ['GB'])).toMatchObject({ certain: false, ambiguous: true });
    expect(chooseIdentity([cornish, german], ['DE'])).toMatchObject({ certain: true, identity: german });
  });

  it('otro canal de YouTube solo pone en duda a quien lleva un nombre corriente y no es del país buscado', () => {
    const track = { artistId: 'UCYvK6UYKyaf0ykPLh7lWwBw' };
    const of = (name: string): ArtistIdentity => ({ name, source: 'wikidata', countryCode: 'GB', tags: [], score: 100, youtubeIds: [`UC${'x'.repeat(22)}`] });
    expect(chooseTrackIdentity([of('Mogwai')], track)).toMatchObject({ certain: false });
    expect(chooseTrackIdentity([of('Mogwai')], track, ['GB'])).toMatchObject({ certain: true });
    expect(chooseTrackIdentity([of('Death Cab for Cutie')], track)).toMatchObject({ certain: true });
  });

  it('una búsqueda no espera a MusicBrainz cuando Wikidata ya contestó', async () => {
    vi.useFakeTimers();
    try {
      const known: ArtistIdentity = { name: 'Banda Sabida', source: 'wikidata', countryCode: 'PE', tags: [], score: 100 };
      const bridge = {
        wikidata: { identify: async () => ({ 'banda sabida': [known] }) },
        musicbrainz: { identify: () => new Promise(() => {}) },
      } as unknown as AtlasBridge;
      let first: unknown;
      void identifyArtists(bridge, ['Banda Sabida']).then((r) => { first = r.get('banda sabida'); });
      await vi.advanceTimersByTimeAsync(1);
      expect(first).toEqual([known]);
      let second: unknown = 'esperando';
      const onError = vi.fn();
      void identifyArtists(bridge, ['Banda Ignota'], { onError }).then((r) => { second = r.get('banda ignota'); });
      await vi.advanceTimersByTimeAsync(1000);
      expect(second).toBe('esperando');
      await vi.advanceTimersByTimeAsync(300);
      // Sin respuesta queda pendiente, no como «no existe».
      expect(second).toBeNull();
      expect(onError).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sin catálogos, un título que nombra otro país se descarta', () => {
    expect(namesOtherCountry('South African Blues', ['ML'])).toBe(true);
    expect(namesOtherCountry('Música de Mali', ['ML'])).toBe(false);
    expect(namesOtherCountry('Alghafiat', ['ML'])).toBe(false);
  });

  it('al excluir un sonido no se usan listas que no dicen nada de él', () => {
    expect(listFitsExclusion('Las 100 mejores canciones de rock', ['guitar', 'guitarra'])).toBe(false);
    expect(listFitsExclusion('Synth rock esencial', ['guitar', 'guitarra'])).toBe(true);
    expect(listFitsExclusion('Fiesta latina', ['reggaeton'])).toBe(true);
    expect(isSingleTrack(song('🎹 TUTORIAL de "Silencio"', 'Los Tipitos'))).toBe(false);
    expect(isSingleTrack(song('Crimen', 'Gustavo Cerati | Piano para cantar 🎹'))).toBe(false);
    expect(isSingleTrack(song('Little Mix', 'Touch'))).toBe(true);
  });
});
