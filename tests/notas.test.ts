import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_LIBRARY, mergeLibrary, normalizeLibrary } from '@/lib/librarySync';
import { libraryData, useLibrary, type LibraryData } from '@/stores/library';

const BASE_TIME = 1_800_000_000_000;

describe('notas personales en biblioteca', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: BASE_TIME });
    useLibrary.setState({ ...EMPTY_LIBRARY, notes: {} });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('una nota borrada en otro equipo desaparece al reemplazar los datos', () => {
    useLibrary.getState().setNote('track:x', 'Borrada en otro equipo');
    useLibrary.getState().replaceData(mergeLibrary(EMPTY_LIBRARY, EMPTY_LIBRARY));
    expect(useLibrary.getState().notes).toEqual({});
  });

  it('guarda una nota recortando espacios y limitándola a 400 caracteres', () => {
    const oversized = `  ${'a'.repeat(460)}  `;
    useLibrary.getState().setNote('track:abc', oversized);

    const saved = useLibrary.getState().notes?.['track:abc'];
    expect(saved?.text).toHaveLength(400);
    expect(saved?.updatedAt).toBe(BASE_TIME);
    expect(useLibrary.getState().stamps['note:track:abc']).toBe(BASE_TIME);
  });

  it('elimina la nota si se guarda vacía o solo con espacios', () => {
    useLibrary.getState().setNote('place:CO', 'Escuchar cumbia en Cartagena');
    vi.advanceTimersByTime(500);
    useLibrary.getState().setNote('place:CO', '   \n\t  ');

    expect(useLibrary.getState().notes?.['place:CO']).toBeUndefined();
    expect(useLibrary.getState().removed['note:place:CO']).toBeGreaterThanOrEqual(BASE_TIME + 500);
  });

  it('removeNote borra la nota y deja marca para sincronización', () => {
    useLibrary.getState().setNote('track:x', 'Dato importante');
    vi.advanceTimersByTime(1000);
    useLibrary.getState().removeNote('track:x');

    expect(useLibrary.getState().notes?.['track:x']).toBeUndefined();
    expect(useLibrary.getState().removed['note:track:x']).toBe(BASE_TIME + 1000);
  });

  it('mergeLibrary conserva la edición más reciente cuando ambos dispositivos editan la misma nota', () => {
    const local: Partial<LibraryData> = {
      notes: {
        'track:1': { text: 'Versión antigua', updatedAt: BASE_TIME },
        'place:PE': { text: 'Nota local más nueva', updatedAt: BASE_TIME + 5000 },
      },
      stamps: { 'note:track:1': BASE_TIME, 'note:place:PE': BASE_TIME + 5000 },
    };
    const remote: Partial<LibraryData> = {
      notes: {
        'track:1': { text: 'Versión más reciente', updatedAt: BASE_TIME + 2000 },
        'place:PE': { text: 'Nota remota antigua', updatedAt: BASE_TIME + 1000 },
      },
      stamps: { 'note:track:1': BASE_TIME + 2000, 'note:place:PE': BASE_TIME + 1000 },
    };

    const merged = mergeLibrary(local, remote, BASE_TIME + 6000);
    expect(merged.notes?.['track:1']?.text).toBe('Versión más reciente');
    expect(merged.notes?.['place:PE']?.text).toBe('Nota local más nueva');
  });

  it('mergeLibrary respeta el borrado en cualquiera de las copias y permite recrear después', () => {
    const withNote: Partial<LibraryData> = {
      notes: { 'track:7': { text: 'Hallazgo', updatedAt: BASE_TIME } },
      stamps: { 'note:track:7': BASE_TIME },
    };
    const deleted: Partial<LibraryData> = {
      removed: { 'note:track:7': BASE_TIME + 1000 },
    };

    const mergedDeleted = mergeLibrary(withNote, deleted, BASE_TIME + 2000);
    expect(mergedDeleted.notes?.['track:7']).toBeUndefined();
    expect(mergedDeleted.removed['note:track:7']).toBe(BASE_TIME + 1000);

    // Si se vuelve a escribir después (incluso frente a un reloj remoto adelantado), la nota nueva gana.
    const aheadDelete: Partial<LibraryData> = {
      removed: { 'note:track:7': BASE_TIME + 60_000 },
    };
    useLibrary.getState().replaceData(mergeLibrary(libraryData(), aheadDelete, BASE_TIME + 2000));
    useLibrary.getState().setNote('track:7', 'Nota restaurada');
    const mergedRecreated = mergeLibrary(libraryData(), aheadDelete, BASE_TIME + 2000);
    expect(mergedRecreated.notes?.['track:7']?.text).toBe('Nota restaurada');
  });

  it('normalizeLibrary descarta notas vacías o inválidas y trunca textos largos', () => {
    const normalized = normalizeLibrary({
      notes: {
        'track:ok': { text: `  ${'z'.repeat(450)} `, updatedAt: BASE_TIME },
        'track:empty': { text: '   ', updatedAt: BASE_TIME },
        '__proto__': { text: 'maliciosa', updatedAt: BASE_TIME },
      } as unknown as LibraryData['notes'],
    });

    expect(normalized.notes?.['track:ok']?.text).toHaveLength(400);
    expect(normalized.notes?.['track:empty']).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(normalized.notes, '__proto__')).toBe(false);
  });
});
