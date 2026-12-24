import { normalize } from '@shared/text';

export interface ArchivalLabel {
  id: string;
  name: string;
  countryCode: string;
  originYear: number;
  yearsLabel: string;
  focus: string;
  url: string;
}

/**
 * Directorio curado de sellos históricos y de reedición documental con enlaces verificables.
 * Sirve como punto de partida en Arqueología y para contextualizar sellos desde el mapa o el disco.
 */
export const ARCHIVAL_LABELS: readonly ArchivalLabel[] = [
  {
    id: 'analog-africa',
    name: 'Analog Africa',
    countryCode: 'DE',
    originYear: 2006,
    yearsLabel: '2006–presente',
    focus: 'Funk, afrobeat, psicodelia y cumbia histórica rescatados de cintas originales de África y América Latina.',
    url: 'https://en.wikipedia.org/wiki/Analog_Africa',
  },
  {
    id: 'habibi-funk',
    name: 'Habibi Funk',
    countryCode: 'DE',
    originYear: 2015,
    yearsLabel: '2015–presente',
    focus: 'Soul, funk, jazz y rock psicodélico del mundo árabe y el norte de África entre 1960 y 1980.',
    url: 'https://en.wikipedia.org/wiki/Habibi_Funk',
  },
  {
    id: 'vampisoul',
    name: 'Vampisoul',
    countryCode: 'ES',
    originYear: 2002,
    yearsLabel: '2002–presente',
    focus: 'Garage, ye-yé, boogaloo, soul latino y psicodelia de España y América Latina.',
    url: 'https://vampisoul.com/',
  },
  {
    id: 'smithsonian-folkways',
    name: 'Smithsonian Folkways',
    countryCode: 'US',
    originYear: 1948,
    yearsLabel: '1948–presente (Folkways / Smithsonian desde 1987)',
    focus: 'Archivo etnomusicológico sin fines de lucro con grabaciones de campo, blues, folk y tradiciones globales.',
    url: 'https://folkways.si.edu/',
  },
  {
    id: 'ocora',
    name: 'Ocora',
    countryCode: 'FR',
    originYear: 1957,
    yearsLabel: '1957–presente',
    focus: 'Colección de grabaciones de campo de Radio France dedicada a músicas tradicionales documentadas en origen.',
    url: 'https://en.wikipedia.org/wiki/Ocora',
  },
  {
    id: 'discos-fuentes',
    name: 'Discos Fuentes',
    countryCode: 'CO',
    originYear: 1934,
    yearsLabel: '1934–presente',
    focus: 'Sello pionero colombiano de cumbia, porro, vallenato y salsa desde la era del 78 RPM.',
    url: 'https://es.wikipedia.org/wiki/Discos_Fuentes',
  },
  {
    id: 'sublime-frequencies',
    name: 'Sublime Frequencies',
    countryCode: 'US',
    originYear: 2003,
    yearsLabel: '2003–presente',
    focus: 'Casetes locales, radio pirata y grabaciones de campo del Sudeste Asiático, Oriente Medio y África.',
    url: 'https://www.sublimefrequencies.com/',
  },
  {
    id: 'nonesuch-explorer',
    name: 'Nonesuch Explorer',
    countryCode: 'US',
    originYear: 1967,
    yearsLabel: '1967–1984 (archivo reeditado)',
    focus: 'Serie etnomusicológica histórica que llevó grabaciones de terreno de Asia, África y América a vinilo.',
    url: 'https://en.wikipedia.org/wiki/Nonesuch_Explorer_Series',
  },
  {
    id: 'soundway',
    name: 'Soundway',
    countryCode: 'GB',
    originYear: 2002,
    yearsLabel: '2002–presente',
    focus: 'Reediciones de highlife, afrobeat, funk tropical y cumbia a partir de prensajes originales escasos.',
    url: 'https://www.soundwayrecords.com/',
  },
  {
    id: 'strut',
    name: 'Strut',
    countryCode: 'GB',
    originYear: 1999,
    yearsLabel: '1999–presente',
    focus: 'Archivo de jazz espiritual, disco, funk y escenas independientes africanas y caribeñas.',
    url: 'https://www.strut-records.com/',
  },
];

/** Busca un sello curado por identificador o nombre aproximado (normalizado). */
export function findArchivalLabel(query?: string | null): ArchivalLabel | undefined {
  if (!query?.trim()) return undefined;
  const key = normalize(query).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!key) return undefined;
  return ARCHIVAL_LABELS.find((label) => {
    const idKey = normalize(label.id).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const nameKey = normalize(label.name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return key === idKey || key === nameKey || nameKey.includes(key) || key.includes(nameKey);
  });
}
