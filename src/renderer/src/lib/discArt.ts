/** La carátula del disco, en Apple, para una canción de la que solo hay fotograma de vídeo. */
import { createPreviewFinder, type Wanted } from '@shared/previews';
import { cached } from './cache';

/** Uno solo para toda la app: la cuota de Apple se cuenta aquí. */
export const findPreview = createPreviewFinder();

/** `null`: no hay, o no se pudo preguntar. La comparación estricta de artista y título es la del buscador. */
export function discArt(song: Wanted): Promise<string | null> {
  const key = JSON.stringify(['art.v1', song.artist.trim().toLowerCase(), song.title.trim().toLowerCase()]);
  // Los «no está» ya los recuerda el buscador, por menos tiempo.
  return cached(key, 30 * 86_400_000, async () => (await findPreview(song))?.art ?? null, Boolean).catch(() => null);
}
