/** Recursos del propio atlas. En la web se descargan al usarlos, en Electron viajan en la app. */
export async function localData(which: 'artists' | 'lights'): Promise<string> {
  if (!import.meta.env.ATLAS_WEB) {
    const file = which === 'artists'
      ? await import('@/data/artists.generated.txt?raw')
      : await import('@/data/lights.generated.txt?raw');
    return file.default;
  }
  const { default: url } = which === 'artists'
    ? await import('@/data/artists.generated.txt?url')
    : await import('@/data/lights.generated.txt?url');
  const response = await fetch(url);
  // Después de una actualización un recurso caducado podría devolver la portada de la web.
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
    throw new Error('No se pudieron cargar los datos del atlas.');
  }
  return response.text();
}
