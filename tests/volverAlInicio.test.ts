import { beforeEach, expect, it, vi } from 'vitest';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import type { Track } from '@shared/types';

vi.mock('@/platform/bridge', () => ({
  bridge: { platform: 'desktop', ai: { onDelta: () => () => undefined }, musicbrainz: { artists: async () => [], identify: async () => ({}) }, knowledge: { summary: async () => null }, ytm: { search: async () => [] } },
  errorMessage: String,
  isLoginError: () => false,
}));
const { useExplore } = await import('@/stores/explore');

const zambia = { ...EMPTY_CRITERIA, countryCode: 'ZM', scene: 'Zamrock', count: 30 };
const list: Track[] = [{ id: 'a', title: 'A', artist: 'Uno', countryCode: 'ZM', countrySource: 'wikidata' }];

beforeEach(() => {
  useExplore.getState().clear();
  useExplore.setState({ results: list, status: 'done', criteria: zambia });
});

it('en el inicio no queda puesto el país de la búsqueda anterior', () => {
  useExplore.getState().leaveResults();
  expect(useExplore.getState().criteria).toEqual({ ...EMPTY_CRITERIA, count: 30 });
});

it('al volver a la lista, sus filtros vuelven con ella', () => {
  useExplore.getState().leaveResults();
  useExplore.getState().leaveResults();
  useExplore.getState().returnToResults();
  expect(useExplore.getState().criteria).toEqual(zambia);
});

it('una lista nueva no hereda los filtros que esperaban por la anterior', () => {
  useExplore.getState().leaveResults();
  useExplore.getState().showTracks(list, 'Mis favoritas');
  const own = useExplore.getState().criteria;
  useExplore.getState().returnToResults();
  expect(useExplore.getState().criteria).toEqual(own);
  expect(own.countryCode).toBe('');
});

it('mientras se busca, los filtros no se tocan', () => {
  useExplore.setState({ status: 'running' });
  useExplore.getState().leaveResults();
  expect(useExplore.getState().criteria).toEqual(zambia);
});
