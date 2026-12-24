/**
 * Los estilos en que se comparte una canción y el pasaporte. Aquí solo van sus nombres: los dibujos
 * (`songs.ts`, `passports.ts`) se cargan cuando alguien va a compartir.
 */

export type PictureFormat = '4:5' | '9:16';
export const PICTURE_SIZE: Record<PictureFormat, { width: number; height: number }> = {
  '4:5': { width: 1080, height: 1350 },
  '9:16': { width: 1080, height: 1920 },
};
export const PICTURE_FORMATS = Object.keys(PICTURE_SIZE) as PictureFormat[];

export const SONG_STYLES = [
  { id: 'eclipse', name: 'Eclipse' },
  { id: 'sleeve', name: 'Funda' },
  { id: 'obi', name: 'Obi' },
  { id: 'label', name: 'Etiqueta' },
  { id: 'boarding', name: 'Embarque' },
] as const;
export type SongStyle = (typeof SONG_STYLES)[number]['id'];

export const PASSPORT_STYLES = [
  { id: 'booklet', name: 'Libreta' },
  { id: 'planisphere', name: 'Planisferio' },
  { id: 'disc', name: 'Disco' },
  { id: 'stamps', name: 'Sellos' },
  { id: 'poster', name: 'Cartel' },
] as const;
export type PassportStyle = (typeof PASSPORT_STYLES)[number]['id'];
