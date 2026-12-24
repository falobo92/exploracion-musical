import { normalize } from '@shared/text';

/**
 * Rutas históricas verificables de influencia musical entre escenas y países.
 * Son referencias curatoriales con fuente enciclopédica para trazar arcos sobre el globo;
 * no constituyen prueba de una canción concreta.
 */

export interface GenealogyEndpoint {
  countryCode: string;
  label: string;
}

export interface GenealogyLink {
  id: string;
  from: GenealogyEndpoint;
  to: GenealogyEndpoint;
  reason: string;
  era: string;
  sourceUrl: string;
}

export const GENEALOGY_LINKS: readonly GenealogyLink[] = [
  {
    id: 'son-rumba-congolena',
    from: { countryCode: 'CU', label: 'Son cubano' },
    to: { countryCode: 'CD', label: 'Rumba congoleña' },
    reason: 'La difusión en radio y discos GV de son cubano en Leopoldville inspiró las primeras bandas eléctricas de rumba congoleña.',
    era: '1930–1955',
    sourceUrl: 'https://en.wikipedia.org/wiki/Congolese_rumba',
  },
  {
    id: 'rumba-congolena-soukous',
    from: { countryCode: 'CD', label: 'Rumba congoleña' },
    to: { countryCode: 'CD', label: 'Soukous' },
    reason: 'El desarrollo eléctrico del sebene y la emigración de músicos hacia Europa aceleraron la rumba hasta convertirla en soukous.',
    era: '1966–1985',
    sourceUrl: 'https://en.wikipedia.org/wiki/Soukous',
  },
  {
    id: 'son-afrocubano-senegales',
    from: { countryCode: 'CU', label: 'Son cubano' },
    to: { countryCode: 'SN', label: 'Afro-cubano senegalés' },
    reason: 'En los clubes de Dakar, orquestas como Orchestra Baobab adoptaron el repertorio caribeño y lo cruzaron con tradiciones wolof y mandé.',
    era: '1955–1975',
    sourceUrl: 'https://en.wikipedia.org/wiki/Orchestra_Baobab',
  },
  {
    id: 'highlife-afrobeat',
    from: { countryCode: 'GH', label: 'Highlife' },
    to: { countryCode: 'NG', label: 'Afrobeat' },
    reason: 'Fela Kuti combinó estructuras de highlife ghanés con jazz, funk estadounidense y polirritmias yoruba en Lagos.',
    era: '1967–1979',
    sourceUrl: 'https://en.wikipedia.org/wiki/Afrobeat',
  },
  {
    id: 'highlife-burger-highlife',
    from: { countryCode: 'GH', label: 'Highlife' },
    to: { countryCode: 'GH', label: 'Burger-highlife' },
    reason: 'Músicos ghaneses emigrados a Alemania mezclaron el highlife tradicional con sintetizadores, disco y funk europeo.',
    era: '1977–1992',
    sourceUrl: 'https://en.wikipedia.org/wiki/Burger-highlife',
  },
  {
    id: 'ska-rocksteady',
    from: { countryCode: 'JM', label: 'Ska' },
    to: { countryCode: 'JM', label: 'Rocksteady' },
    reason: 'En el verano de 1966 en Kingston el pulso se ralentizó y el bajo eléctrico pasó a llevar el peso melódico.',
    era: '1966–1968',
    sourceUrl: 'https://en.wikipedia.org/wiki/Rocksteady',
  },
  {
    id: 'rocksteady-dub',
    from: { countryCode: 'JM', label: 'Rocksteady' },
    to: { countryCode: 'JM', label: 'Dub' },
    reason: 'Ingenieros como King Tubby y Lee Perry desarmaron pistas instrumentales de rocksteady y reggae con eco, reverberación y cortes en consola.',
    era: '1969–1978',
    sourceUrl: 'https://en.wikipedia.org/wiki/Dub_music',
  },
  {
    id: 'dub-jungle',
    from: { countryCode: 'JM', label: 'Dub' },
    to: { countryCode: 'GB', label: 'Jungle' },
    reason: 'La cultura de sound system jamaicana en Londres aportó subgraves y ecos que se cruzaron con breakbeats acelerados.',
    era: '1990–1995',
    sourceUrl: 'https://en.wikipedia.org/wiki/Jungle_music',
  },
  {
    id: 'reggae-espanol-panama',
    from: { countryCode: 'JM', label: 'Reggae' },
    to: { countryCode: 'PA', label: 'Reggae en español' },
    reason: 'La comunidad afroantillana en Panamá tradujo y adaptó los ritmos de reggae y dancehall jamaicanos al español.',
    era: '1978–1992',
    sourceUrl: 'https://en.wikipedia.org/wiki/Reggae_en_Espa%C3%B1ol',
  },
  {
    id: 'cumbia-chicha',
    from: { countryCode: 'CO', label: 'Cumbia colombiana' },
    to: { countryCode: 'PE', label: 'Chicha' },
    reason: 'La llegada de la cumbia costeña colombiana a Lima y los Andes se fusionó con huayno y guitarras eléctricas psicodélicas.',
    era: '1966–1982',
    sourceUrl: 'https://en.wikipedia.org/wiki/Peruvian_cumbia',
  },
  {
    id: 'cumbia-sonidera',
    from: { countryCode: 'CO', label: 'Cumbia colombiana' },
    to: { countryCode: 'MX', label: 'Cumbia sonidera' },
    reason: 'Los sonideros de Ciudad de México hacen bailar con discos de cumbia, mandan saludos por encima de la música y lucen símbolos colombianos.',
    era: 'Desde 1950',
    sourceUrl: 'https://en.wikipedia.org/wiki/Sonidero',
  },
  {
    id: 'krautrock-berlin-techno',
    from: { countryCode: 'DE', label: 'Krautrock' },
    to: { countryCode: 'DE', label: 'Techno berlinés' },
    reason: 'El pulso motorik y los sintetizadores secuenciados de bandas alemanas de los setenta abonaron el lenguaje electrónico de los clubes.',
    era: '1975–1992',
    sourceUrl: 'https://en.wikipedia.org/wiki/Krautrock',
  },
  {
    id: 'desert-blues-tuareg',
    from: { countryCode: 'ML', label: 'Blues del desierto' },
    to: { countryCode: 'NE', label: 'Guitarra tuareg' },
    reason: 'El intercambio transahariano entre el norte de Malí y Níger consolidó el tishoumaren de guitarras eléctricas pentatónicas.',
    era: '1978–2000',
    sourceUrl: 'https://en.wikipedia.org/wiki/Tishoumaren',
  },
  {
    id: 'jazz-ethio-jazz',
    from: { countryCode: 'US', label: 'Jazz' },
    to: { countryCode: 'ET', label: 'Ethio-jazz' },
    reason: 'Tras estudiar en Boston y Nueva York, Mulatu Astatke fusionó armonías de jazz y funk con los modos etíopes en Adís Abeba.',
    era: '1965–1975',
    sourceUrl: 'https://en.wikipedia.org/wiki/Ethio-jazz',
  },
  {
    id: 'samba-bossa-nova',
    from: { countryCode: 'BR', label: 'Samba' },
    to: { countryCode: 'BR', label: 'Bossa nova' },
    reason: 'João Gilberto depuró la percusión del samba en una batida de guitarra íntima con armonías de jazz en Río de Janeiro.',
    era: '1957–1962',
    sourceUrl: 'https://en.wikipedia.org/wiki/Bossa_nova',
  },
  {
    id: 'bossa-tropicalia',
    from: { countryCode: 'BR', label: 'Bossa nova' },
    to: { countryCode: 'BR', label: 'Tropicália' },
    reason: 'Los jóvenes músicos bahianos partieron de la bossa nova para absorber rock psicodélico, cultura popular y vanguardia.',
    era: '1967–1969',
    sourceUrl: 'https://en.wikipedia.org/wiki/Tropic%C3%A1lia',
  },
  {
    id: 'bossa-city-pop',
    from: { countryCode: 'BR', label: 'Bossa nova' },
    to: { countryCode: 'JP', label: 'City pop' },
    reason: 'La sofisticación armónica y los arreglos ligeros de la bossa nova influyeron en los compositores del pop urbano japonés.',
    era: '1975–1985',
    sourceUrl: 'https://en.wikipedia.org/wiki/City_pop',
  },
  {
    id: 'semba-kuduro',
    from: { countryCode: 'AO', label: 'Semba' },
    to: { countryCode: 'AO', label: 'Kuduro' },
    reason: 'Los patrones percusivos del semba angoleño se trasladaron a cajas de ritmo y house en la Luanda de fines de los ochenta.',
    era: '1989–2000',
    sourceUrl: 'https://en.wikipedia.org/wiki/Kuduro',
  },
];

/** Vínculos en los que un país participa como origen o destino. */
export function genealogyForCountry(code: string): GenealogyLink[] {
  const upper = code.trim().toUpperCase();
  if (!upper) return [];
  return GENEALOGY_LINKS.filter((link) => link.from.countryCode === upper || link.to.countryCode === upper);
}

/** Vínculos en los que una escena participa como origen o destino (sin distinguir tildes ni mayúsculas). */
export function genealogyForScene(label: string): GenealogyLink[] {
  const key = normalize(label);
  if (!key) return [];
  return GENEALOGY_LINKS.filter((link) => normalize(link.from.label) === key || normalize(link.to.label) === key);
}
