import type { Track } from '@shared/types';

/**
 * Compartir con la hoja del sistema y, donde no la hay, guardar o copiar.
 * Safari solo abre la hoja dentro del toque de la persona: por eso estas funciones reciben todo ya hecho y
 * llaman a `navigator.share` sin esperar nada antes.
 */

export type Shared = 'shared' | 'cancelled' | 'saved' | 'copied' | 'failed';

/** La persona cerró la hoja: no es un error. */
const dismissed = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';

const pictureData = (blob: Blob, name: string, text: string, url?: string): ShareData => ({
  files: [new File([blob], name, { type: blob.type || 'image/png' })],
  title: text,
  // La dirección va en el texto: junto a un archivo, iOS descarta a veces el uno o el otro.
  text: url ? `${text}\n${url}` : text,
});

/** ¿La hoja del sistema admite una imagen? */
export function canSharePicture(): boolean {
  if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return false;
  return navigator.canShare({ files: [new File([], 'postal.png', { type: 'image/png' })] });
}

export function savePicture(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari empieza la descarga después del clic: revocar en el acto la dejaría vacía.
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
}

export async function sharePicture(blob: Blob, name: string, text: string, url?: string): Promise<Shared> {
  const data = pictureData(blob, name, text, url);
  if (!navigator.share || !navigator.canShare?.(data)) {
    savePicture(blob, name);
    return 'saved';
  }
  try {
    await navigator.share(data);
    return 'shared';
  } catch (error) {
    return dismissed(error) ? 'cancelled' : 'failed';
  }
}

/** El enlace que se manda: siempre YouTube Music, que se abre sin cuenta. */
export function musicLink(track: Pick<Track, 'videoId' | 'artist' | 'title'>): string {
  return track.videoId
    ? `https://music.youtube.com/watch?v=${encodeURIComponent(track.videoId)}`
    : `https://music.youtube.com/search?q=${encodeURIComponent(`${track.artist} ${track.title}`)}`;
}

export async function copyLink(url: string): Promise<Shared> {
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}

export async function shareLink(track: Pick<Track, 'videoId' | 'artist' | 'title'>): Promise<Shared> {
  const url = musicLink(track);
  if (!navigator.share) return copyLink(url);
  try {
    await navigator.share({ title: `${track.artist}, ${track.title}`, url });
    return 'shared';
  } catch (error) {
    return dismissed(error) ? 'cancelled' : copyLink(url);
  }
}
