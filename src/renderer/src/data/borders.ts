/**
 * Regiones musicales transfronterizas verificables: muestran dónde un mismo pulso o instrumento
 * atraviesa límites políticos. Sirven para explorar conexiones en el globo con fuente citada.
 */

export interface BorderRegion {
  id: string;
  name: string;
  countries: string[];
  sharedScenes: string[];
  description: string;
  sourceUrl: string;
}

export const BORDER_REGIONS: readonly BorderRegion[] = [
  {
    id: 'llanos',
    name: 'Llanos',
    countries: ['CO', 'VE'],
    sharedScenes: ['Joropo'],
    description: 'Sabanas compartidas por Colombia y Venezuela donde el joropo se toca con arpa, cuatro y maracas a ambos lados del río Arauca y el Orinoco.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Joropo',
  },
  {
    id: 'altiplano',
    name: 'Altiplano andino',
    countries: ['PE', 'BO', 'CL'],
    sharedScenes: ['Huayno', 'Morenada', 'Música andina'],
    description: 'Meseta alta compartida por Perú, Bolivia y el norte de Chile donde zampoñas, quenas y charangos sostienen repertorios comunes de fiestas y carnavales.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Andean_music',
  },
  {
    id: 'rio-de-la-plata',
    name: 'Río de la Plata',
    countries: ['AR', 'UY'],
    sharedScenes: ['Tango', 'Candombe', 'Murga'],
    description: 'Buenos Aires y Montevideo comparten el origen del tango, la murga porteña y montevideana y los tambores de candombe en ambas orillas.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Tango_music',
  },
  {
    id: 'mande',
    name: 'Mandé',
    countries: ['ML', 'SN', 'GN'],
    sharedScenes: ['Wassoulou', 'Orquestas de Guinea', 'Mbalax'],
    description: 'Área cultural de África occidental heredera del imperio de Malí, unida por la tradición de los griots, la kora, el ngoni y el balafón.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Mande_people#Music',
  },
  {
    id: 'punjab',
    name: 'Punjab',
    countries: ['IN', 'PK'],
    sharedScenes: ['Qawwali'],
    description: 'Región dividida en 1947 que conserva una lengua y una tradición devocional y rítmica común, del qawwali sufí al bhangra.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Music_of_Punjab',
  },
  {
    id: 'frontera-mx-us',
    name: 'Frontera México–Estados Unidos',
    countries: ['MX', 'US'],
    sharedScenes: ['Nortec', 'Ranchera', 'Chicano soul'],
    description: 'Corredor urbano y fronterizo entre Tijuana, El Paso, Monterrey y Texas donde el acordeón, los metales y la electrónica conviven desde hace décadas.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Tejano_music',
  },
  {
    id: 'egeo',
    name: 'Egeo',
    countries: ['GR', 'TR'],
    sharedScenes: ['Rebetiko', 'Anatolian rock', 'Laïko'],
    description: 'Las islas griegas y la costa anatolia comparten escalas, instrumentos de cuerda pulsada y el legado musical de Esmirna y El Pireo.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Rebetiko',
  },
  {
    id: 'cuenca-del-congo',
    name: 'Cuenca del Congo',
    countries: ['CD', 'CG', 'AO'],
    sharedScenes: ['Rumba congoleña', 'Soukous', 'Semba'],
    description: 'Kinsasa, Brazzaville y el norte de Angola forman una sola zona de baile y guitarras eléctricas alrededor del curso bajo del río Congo.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Congolese_rumba',
  },
  {
    id: 'balcanes',
    name: 'Balcanes',
    countries: ['RS', 'BA', 'HR', 'BG', 'MK'],
    sharedScenes: ['Trompetas balcánicas', 'Coro búlgaro', 'Klapa'],
    description: 'Encrucijada otomana, eslava y romaní marcada por fanfarrias de metales, ritmos asimétricos y tradiciones vocales polifónicas.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Balkan_music',
  },
  {
    id: 'magreb',
    name: 'Magreb',
    countries: ['MA', 'DZ', 'TN'],
    sharedScenes: ['Raï', 'Gnawa', 'Chaâbi'],
    description: 'El norte de África entre Marruecos, Argelia y Túnez comparte modos andalusíes, cantos chaâbi y tradiciones de trance percusivo.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Music_of_the_Maghreb',
  },
  {
    id: 'caribe-hispano',
    name: 'Caribe hispano',
    countries: ['CU', 'PR', 'DO'],
    sharedScenes: ['Son cubano', 'Bomba y plena', 'Bachata'],
    description: 'Las Antillas Mayores hispanohablantes intercambian clave, percusión afrocaribeña y guitarras desde el son hasta el merengue y la salsa.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Music_of_the_Caribbean',
  },
  {
    id: 'anatolia-caucaso',
    name: 'Anatolia–Cáucaso',
    countries: ['TR', 'AM', 'GE'],
    sharedScenes: ['Música de duduk', 'Polifonía georgiana', 'Anatolian rock'],
    description: 'Entre el este de Turquía, Armenia y Georgia circula una misma familia de lengüetas dobles: el duduk armenio, el mey turco y el duduki georgiano.',
    sourceUrl: 'https://en.wikipedia.org/wiki/Duduk',
  },
];

/** Regiones musicales transfronterizas en las que participa el país indicado. */
export function bordersOfCountry(code: string): BorderRegion[] {
  const upper = code.trim().toUpperCase();
  if (!upper) return [];
  return BORDER_REGIONS.filter((region) => region.countries.includes(upper));
}
