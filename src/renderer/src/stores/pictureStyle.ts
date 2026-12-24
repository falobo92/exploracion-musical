import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { PASSPORT_STYLES, PICTURE_FORMATS, SONG_STYLES, type PassportStyle, type PictureFormat, type SongStyle } from '@/lib/print/styles';

/** Con qué estilo y formato compartiste la última vez: la próxima empieza por ahí. */
interface PictureStyleStore {
  song: SongStyle;
  passport: PassportStyle;
  format: PictureFormat;
}

const has = <T extends string>(all: readonly { id: T }[], id: unknown): id is T => all.some((style) => style.id === id);

export const usePictureStyle = create<PictureStyleStore>()(
  persist((): PictureStyleStore => ({ song: 'eclipse', passport: 'booklet', format: '4:5' }), {
    name: 'atlas.pictures.v1',
    // Un estilo guardado por otra versión puede ya no existir.
    merge: (saved, now) => {
      const { song, passport, format } = (saved ?? {}) as Partial<PictureStyleStore>;
      return {
        song: has(SONG_STYLES, song) ? song : now.song,
        passport: has(PASSPORT_STYLES, passport) ? passport : now.passport,
        format: format && PICTURE_FORMATS.includes(format) ? format : now.format,
      };
    },
  }),
);
