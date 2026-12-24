import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { interpret } from '@/lib/interpret';
import { planTargets, scopeCriteria, EMPTY_CRITERIA } from '@/lib/discovery';
import { askSameYear, sameYear } from '@/lib/sameYear';
import { ERAS } from '@/data/sceneTraits';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';

vi.mock('@/platform/bridge', () => ({ bridge: { ytm: {}, player: {} }, isDesktop: true, hasAccounts: true, errorMessage: String }));

const track: Track = { id: 'a', title: 'T', artist: 'A', year: '1975', countryCode: 'CL' };
const draws = Array.from({ length: 40 }, (_, i) => i / 40);

afterEach(() => vi.unstubAllGlobals());

describe('el mismo año, en otro lugar', () => {
  it('elige un país con escena propia en otro continente, y nunca uno cercano', () => {
    for (const r of draws) {
      const code = sameYear(track, { random: () => r })!.criteria.countryCode;
      expect(SCENES[code].length).toBeGreaterThan(0);
      expect(countryByCode(code)!.continent).not.toBe('SA');
    }
    const fromSpain = draws.map((r) => sameYear(track, { from: 'ES', random: () => r })!.criteria.countryCode);
    expect(fromSpain).not.toContain('MA');
  });

  it('no repite los países elegidos hace poco', () => {
    const recent: string[] = [];
    for (let i = 0; i < 8; i++) recent.push(sameYear(track, { recent, random: () => 0 })!.criteria.countryCode);
    expect(new Set(recent).size).toBe(8);
  });

  it('la frase que escribe usa una escena activa ese año y el intérprete la entiende como tres años', () => {
    const found = sameYear(track, { random: () => 0 })!;
    const country = countryByCode(found.criteria.countryCode)!;
    expect(found.scene).toBeTruthy();
    expect(ERAS[found.scene!]).toBeDefined();
    expect(found.title).toBe(`1975 en ${country.name} · ${found.scene}`);
    const criteria = { ...EMPTY_CRITERIA, ...found.criteria };
    const read = interpret(criteria.text);
    expect(read).toMatchObject({ intent: { released: { from: 1974, to: 1976 } }, places: [], free: false });
    const [first] = planTargets(scopeCriteria(criteria, read), read, () => 0);
    expect(first.countryCode).toBe(found.criteria.countryCode);
  });

  it('no pide años que aún no llegan y si no hay escena en ERAS cae a texto genérico', () => {
    expect(sameYear({ ...track, year: '2026' }, { now: 2026, random: () => 0 })!.criteria.text).toMatch(/de 2025 a 2026$/);
    const old = sameYear({ ...track, year: '1920' }, { now: 2026, random: () => 0 })!;
    expect(old.scene).toBeUndefined();
    expect(old.criteria.text).toBe('música de 1919 a 1921');
  });

  it('con un año solo estimado pide la década', () => {
    const found = sameYear({ ...track, estimatedYear: true }, { random: () => 0 })!;
    expect(found.criteria).toMatchObject({ decade: '1970', text: '' });
    expect(found.title).toMatch(/^Años 70 en /);
  });

  it('sin año o sin país no hay búsqueda', () => {
    expect(sameYear({ ...track, year: undefined })).toBeNull();
    expect(sameYear({ ...track, countryCode: undefined })).toBeNull();
    expect(sameYear({ ...track, year: '1930', estimatedYear: true })).toBeNull();
  });

  it('en el teléfono abre la confirmación sin lanzar la búsqueda', () => {
    vi.stubGlobal('document', { querySelector: () => ({}) });
    const run = vi.fn();
    useExplore.setState({ run });
    expect(askSameYear(track)).toBe(true);
    const asking = useUi.getState().asking!;
    expect(asking.title).toMatch(/^1975 en /);
    expect(asking.text).toMatch(/de 1974 a 1976$/);
    expect(asking.fields).not.toContain('decade');
    expect(useExplore.getState().criteria.countryCode).not.toBe('');
    expect(run).not.toHaveBeenCalled();
  });
});
