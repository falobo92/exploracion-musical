/** Conserva la portada del álbum y usa la miniatura de ese vídeo solo como último recurso. */
export function coverSources(src?: string, videoId?: string): string[] {
  const urls = new Set<string>();
  if (src) {
    const original = src.startsWith('//') ? `https:${src}` : src;
    urls.add(original);
    // YouTube Music sirve la misma imagen con la misma ruta en ambos dominios.
    if (/^https:\/\/yt3\.googleusercontent\.com\//i.test(original)) {
      urls.add(original.replace(/^https:\/\/yt3\./i, 'https://lh3.'));
    }
  }
  if (videoId && /^[\w-]{11}$/.test(videoId)) urls.add(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
  return [...urls];
}
