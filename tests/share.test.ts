import { afterEach, describe, expect, it, vi } from 'vitest';
import { canSharePicture, musicLink, shareLink, sharePicture } from '@/lib/share';

const blob = new Blob(['png'], { type: 'image/png' });
const abort = Object.assign(new Error('cerrada'), { name: 'AbortError' });
const track = { artist: 'WITCH', title: 'Living', videoId: 'abc' };

/** Lo mínimo de la página para una descarga. */
function fakeDownload() {
  const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } });
  return link;
}

afterEach(() => vi.unstubAllGlobals());

describe('compartir', () => {
  it('abre la hoja con la imagen dentro del mismo toque, sin esperas previas', async () => {
    const share = vi.fn(async (_data: ShareData) => {});
    vi.stubGlobal('navigator', { share, canShare: () => true });
    const done = sharePicture(blob, 'postal.png', 'WITCH, Living', 'https://x.test');
    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0].files![0].name).toBe('postal.png');
    expect(await done).toBe('shared');
    expect(canSharePicture()).toBe(true);
  });

  it('cerrar la hoja no es un error ni descarga nada', async () => {
    const link = fakeDownload();
    vi.stubGlobal('navigator', { share: async () => Promise.reject(abort), canShare: () => true });
    expect(await sharePicture(blob, 'p.png', 't', 'u')).toBe('cancelled');
    expect(link.click).not.toHaveBeenCalled();
  });

  it('donde no se pueden compartir archivos, la guarda', async () => {
    const link = fakeDownload();
    const share = vi.fn();
    vi.stubGlobal('navigator', { share, canShare: () => false });
    expect(canSharePicture()).toBe(false);
    expect(await sharePicture(blob, 'p.png', 't', 'u')).toBe('saved');
    expect(link.download).toBe('p.png');
    expect(link.click).toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
  });

  it('el enlace es siempre de YouTube Music', () => {
    expect(musicLink(track)).toBe('https://music.youtube.com/watch?v=abc');
    expect(musicLink({ artist: 'A B', title: 'C' })).toBe('https://music.youtube.com/search?q=A%20B%20C');
  });

  it('sin hoja del sistema copia el enlace', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await shareLink(track)).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('https://music.youtube.com/watch?v=abc');
  });

  it('si la persona cierra la hoja del enlace, no lo copia a escondidas', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { share: async () => Promise.reject(abort), clipboard: { writeText } });
    expect(await shareLink(track)).toBe('cancelled');
    expect(writeText).not.toHaveBeenCalled();
  });
});
