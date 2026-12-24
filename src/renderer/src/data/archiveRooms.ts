/**
 * Las salas de discos de 78 del museo. Cada una nombra a quienes la tocan, no un estilo: buscar «blues» o «tango» en
 * Internet Archive trae fichas que solo mencionan la palabra. Con los nombres, además, el país es cierto.
 * Se comprobó en diciembre de 2026 que cada una tiene al menos doce discos digitalizados.
 */
export interface ArchiveRoom {
  id: string;
  name: string;
  /** Lo que se lee al entrar. */
  about: string;
  code: string;
  artists: readonly string[];
}

export const ARCHIVE_ROOMS: readonly ArchiveRoom[] = [
  { id: 'tango', name: 'Tango', code: 'AR', about: 'Buenos Aires antes de la radio: orquestas típicas y las primeras voces.', artists: ['Carlos Gardel', 'Francisco Canaro', 'Roberto Firpo', 'Francisco Lomuto', 'Osvaldo Fresedo', 'Carlos Di Sarli', 'Aníbal Troilo', 'Agustín Magaldi', 'Julio De Caro'] },
  { id: 'blues', name: 'Blues', code: 'US', about: 'Una voz, una guitarra y una sola toma. Mucho de lo que vino después sale de aquí.', artists: ['Memphis Minnie', 'Blind Lemon Jefferson', 'Charley Patton', 'Bessie Smith', 'Mamie Smith', 'Ma Rainey', 'Leroy Carr', 'Lonnie Johnson', 'Tampa Red'] },
  { id: 'cuba', name: 'Son y mambo', code: 'CU', about: 'De los tríos de Santiago a las grandes orquestas de La Habana.', artists: ['Trio Matamoros', 'Septeto Nacional', 'Arsenio Rodríguez', 'Pérez Prado', 'Casino de la Playa', 'Lecuona Cuban Boys', 'Sexteto Habanero', 'Celia Cruz', 'Sonora Matancera'] },
  { id: 'irlanda', name: 'Violín irlandés', code: 'IE', about: 'Reels y jigs de Sligo que los emigrantes grabaron en Nueva York.', artists: ['Paddy Killoran', 'Michael Coleman', 'James Morrison', 'John McKenna', 'Packie Dolan'] },
  { id: 'rebetiko', name: 'Rebético', code: 'GR', about: 'El canto de los puertos griegos, de cárceles y tabernas.', artists: ['Abatzi', 'Eskenazi', 'Vamvakaris', 'Tsitsanis', 'Papagika', 'Katsaros'] },
  { id: 'calipso', name: 'Calipso', code: 'TT', about: 'Noticias, chismes y política de Trinidad, en verso y con humor.', artists: ['Wilmoth Houdini', 'Lord Invader', 'Attila The Hun', 'Growling Tiger', 'Duke of Iron', 'Lord Beginner', 'Lord Kitchener'] },
  { id: 'gospel', name: 'Góspel', code: 'US', about: 'Cuartetos y solistas que enseñaron a cantar al soul.', artists: ['Golden Gate Quartet', 'Rosetta Tharpe', 'Soul Stirrers', 'Mahalia Jackson', 'Dixie Hummingbirds', 'Blind Willie Johnson', 'Swan Silvertones'] },
  { id: 'ranchera', name: 'Ranchera', code: 'MX', about: 'Las voces del cine de oro, cuando el mariachi llegó a la ciudad.', artists: ['Jorge Negrete', 'Pedro Infante', 'Lucha Reyes', 'Trio Calaveras', 'Mariachi Vargas', 'Lola Beltrán'] },
  { id: 'andes', name: 'Andes', code: 'PE', about: 'Huaynos y yaravíes de Moisés Vivanco y su conjunto.', artists: ['Vivanco', 'Yma Sumac'] },
  { id: 'swing', name: 'Jazz gitano', code: 'FR', about: 'París, dos guitarras de acompañamiento y Django con dos dedos menos.', artists: ['Django Reinhardt', 'Quintette du Hot Club'] },
  { id: 'jazz', name: 'Primer jazz', code: 'US', about: 'Nueva Orleans y Chicago, cuando todavía se improvisaba entre todos.', artists: ['Jelly Roll Morton', 'King Oliver', 'Sidney Bechet', 'Fletcher Henderson', 'Louis Armstrong', 'Bix Beiderbecke'] },
];

export const roomById = (id: string | undefined): ArchiveRoom | undefined => ARCHIVE_ROOMS.find((r) => r.id === id);
export const roomOfCountry = (code: string): ArchiveRoom | undefined => ARCHIVE_ROOMS.find((r) => r.code === code);
/** Cada día se abre por una distinta. */
export const roomOfDay = (now: Date = new Date()): ArchiveRoom => ARCHIVE_ROOMS[Math.floor(now.getTime() / 86_400_000) % ARCHIVE_ROOMS.length];
