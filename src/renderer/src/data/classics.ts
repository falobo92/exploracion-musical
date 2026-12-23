/**
 * Canciones con las que un lugar se presenta solo. Aquí va únicamente lo que las identifica: la carátula, el
 * disco y la grabación se piden a YouTube Music, y si no aparece la canción exacta, no se muestra ninguna.
 */
export interface Classic {
  artist: string;
  title: string;
  countryCode: string;
  /** Como la escribe el catálogo de ciudades. */
  city?: string;
  style: string;
}

export const CLASSICS: Classic[] = [
  { artist: 'Mulatu Astatke', title: 'Yekermo Sew', countryCode: 'ET', city: 'Addis Ababa', style: 'Ethio-jazz' },
  { artist: 'Mariya Takeuchi', title: 'Plastic Love', countryCode: 'JP', city: 'Tokyo', style: 'City pop' },
  { artist: 'Os Mutantes', title: 'A Minha Menina', countryCode: 'BR', city: 'São Paulo', style: 'Tropicália' },
  { artist: 'Fela Kuti', title: 'Water No Get Enemy', countryCode: 'NG', city: 'Lagos', style: 'Afrobeat' },
  { artist: 'Cesária Évora', title: 'Sodade', countryCode: 'CV', city: 'Mindelo', style: 'Morna' },
  { artist: 'Los Jaivas', title: 'Todos Juntos', countryCode: 'CL', city: 'Viña del Mar', style: 'Rock andino' },
  { artist: 'Barış Manço', title: 'Dağlar Dağlar', countryCode: 'TR', city: 'Istanbul', style: 'Rock anatolio' },
  { artist: 'Ali Farka Touré', title: 'Ai Du', countryCode: 'ML', style: 'Blues del desierto' },
  { artist: 'Los Destellos', title: 'Elsa', countryCode: 'PE', city: 'Lima', style: 'Cumbia psicodélica' },
  { artist: 'Astor Piazzolla', title: 'Libertango', countryCode: 'AR', city: 'Buenos Aires', style: 'Tango' },
  { artist: 'Buena Vista Social Club', title: 'Chan Chan', countryCode: 'CU', city: 'Havana', style: 'Son cubano' },
  { artist: 'Toots and the Maytals', title: 'Pressure Drop', countryCode: 'JM', city: 'Kingston', style: 'Reggae' },
  { artist: 'Miriam Makeba', title: 'Pata Pata', countryCode: 'ZA', city: 'Johannesburg', style: 'Jazz sudafricano' },
  { artist: 'Umm Kulthum', title: 'Enta Omri', countryCode: 'EG', city: 'Cairo', style: 'Canción árabe' },
  { artist: 'Asha Bhosle', title: 'Dum Maro Dum', countryCode: 'IN', city: 'Mumbai', style: 'Bollywood' },
  { artist: 'Amália Rodrigues', title: 'Estranha Forma de Vida', countryCode: 'PT', city: 'Lisbon', style: 'Fado' },
  { artist: 'NEU!', title: 'Hallogallo', countryCode: 'DE', city: 'Düsseldorf', style: 'Krautrock' },
  { artist: 'Françoise Hardy', title: 'Tous les garçons et les filles', countryCode: 'FR', city: 'Paris', style: 'Yé-yé' },
  { artist: 'Björk', title: 'Jóga', countryCode: 'IS', city: 'Reykjavík', style: 'Electrónica' },
  { artist: 'Totó la Momposina', title: 'El Pescador', countryCode: 'CO', style: 'Cumbia' },
  { artist: 'Chavela Vargas', title: 'La Llorona', countryCode: 'MX', city: 'Mexico City', style: 'Ranchera' },
  { artist: 'Yothu Yindi', title: 'Treaty', countryCode: 'AU', style: 'Rock aborigen' },
  { artist: 'The HU', title: 'Yuve Yuve Yu', countryCode: 'MN', city: 'Ulan Bator', style: 'Folk metal' },
  { artist: 'The Meters', title: 'Cissy Strut', countryCode: 'US', city: 'New Orleans', style: 'Funk' },
];
