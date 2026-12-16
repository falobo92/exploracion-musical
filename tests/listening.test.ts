import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { SCENES } from '@/data/scenes';
import { mergeLibrary } from '@/lib/librarySync';
import { countryListening, coverage, heatBreaks, heatLevel, knownMusic, nextDestinations, type ListeningInput } from '@/lib/listening';

const t = (id: string, artist: string, countryCode?: string): Track => ({ id, title: id, artist, countryCode });

const input = (patch: Partial<ListeningInput>): ListeningInput => ({ history: [], favorites: [], saved: [], liked: [], playlists: [], artistCountry: {}, ...patch });

describe('mapa de calor', () => {
  it('suma escuchas, favoritas y Me gusta por país con sus pesos', () => {
    const stats = countryListening(
      input({
        history: [{ track: t('a', 'Los Jaivas', 'CL'), playedAt: 1 }, { track: t('b', 'Los Jaivas', 'CL'), playedAt: 2 }],
        favorites: [t('a', 'Los Jaivas', 'CL')],
        liked: [t('c', 'Mulatu Astatke', 'ET')],
        playlists: [t('d', 'Desconocido')],
      }),
    );
    expect(stats.get('CL')).toMatchObject({ plays: 2, favorites: 1, score: 5 });
    expect(stats.get('ET')).toMatchObject({ liked: 1, score: 2 });
    expect(stats.size).toBe(2);
  });

  it('usa el país del artista cuando la canción no lo trae', () => {
    const stats = countryListening(input({ history: [{ track: t('x', 'Mdou Moctar'), playedAt: 1 }], artistCountry: { 'mdou moctar': 'NE' } }));
    expect([...stats.keys()]).toEqual(['NE']);
  });

  it('los tramos crecen con el puntaje y 0 queda sin pintar', () => {
    expect(heatLevel(0, 50)).toBe(0);
    const levels = [1, 3, 8, 20, 50].map((s) => heatLevel(s, 50));
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(levels[0]).toBeGreaterThanOrEqual(1);
    expect(levels.at(-1)).toBe(5);
    const breaks = heatBreaks(50);
    expect(breaks).toHaveLength(5);
    expect(breaks.at(-1)).toBe(50);
  });

  it('cuenta países y continentes recorridos (sin la Antártida)', () => {
    const stats = countryListening(input({ history: [{ track: t('a', 'x', 'CL'), playedAt: 1 }, { track: t('b', 'y', 'JP'), playedAt: 1 }] }));
    const cov = coverage(stats);
    expect(cov.heard).toBe(2);
    expect(cov.byContinent.some((c) => c.code === 'AN')).toBe(false);
    expect(cov.byContinent.find((c) => c.code === 'SA')?.heard).toBe(1);
  });
});

describe('absolutamente nuevo', () => {
  it('propone países con escenas que nunca escuchaste', () => {
    const heard = Object.keys(SCENES).slice(0, 10);
    const stats = countryListening(input({ history: heard.map((code, i) => ({ track: t(String(i), `a${i}`, code), playedAt: i })) }));
    const picks = nextDestinations(stats, 3, () => 0.5);
    expect(picks).toHaveLength(3);
    for (const code of picks) {
      expect(heard).not.toContain(code);
      expect(SCENES[code]).toBeTruthy();
    }
  });

  it('reúne los artistas que ya conoces (sin repetir)', () => {
    const known = knownMusic(input({ history: [{ track: t('a', 'Los Jaivas, Otro'), playedAt: 1 }], favorites: [t('b', 'los jaivas')], liked: [t('c', 'Bombino')] }));
    expect(known.names).toEqual(['Los Jaivas', 'Bombino']);
    expect(known.ids.has('c')).toBe(true);
  });
});

describe('sincronización de la biblioteca', () => {
  it('une favoritas e historial de dos dispositivos', () => {
    const merged = mergeLibrary(
      { favorites: [t('a', 'A')], stamps: { 'fav:a': 10 }, history: [{ track: t('a', 'A'), playedAt: 5 }] },
      { favorites: [t('b', 'B')], stamps: { 'fav:b': 20 }, history: [{ track: t('b', 'B'), playedAt: 6 }, { track: t('a', 'A'), playedAt: 5 }] },
    );
    expect(merged.favorites.map((x) => x.id)).toEqual(['b', 'a']);
    expect(merged.history.map((h) => h.track.id)).toEqual(['b', 'a']);
  });

  it('respeta lo que borraste en otro dispositivo', () => {
    const merged = mergeLibrary(
      { favorites: [t('a', 'A')], stamps: { 'fav:a': 10 } },
      { favorites: [], stamps: { 'fav:a': 10 }, removed: { 'fav:a': 15 }, historyClearedAt: 100 },
      1000,
    );
    expect(merged.favorites).toEqual([]);
    const again = mergeLibrary(merged, { history: [{ track: t('x', 'X'), playedAt: 50 }, { track: t('y', 'Y'), playedAt: 150 }] }, 1000);
    expect(again.history.map((h) => h.track.id)).toEqual(['y']);
  });

  it('si vuelves a marcar una favorita después de quitarla, gana la marca nueva', () => {
    const merged = mergeLibrary({ favorites: [t('a', 'A')], stamps: { 'fav:a': 30 } }, { removed: { 'fav:a': 20 } }, 1000);
    expect(merged.favorites.map((x) => x.id)).toEqual(['a']);
  });
});
