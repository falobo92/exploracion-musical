/**
 * Deriva del relieve: cinco geografías reales que agrupan países y escenas con rasgos compartidos
 * (aislamiento insular, eco desértico, intercambio portuario, altura de cordillera o selva densa).
 */

export type ReliefKind = 'islands' | 'deserts' | 'ports' | 'mountains' | 'rainforests';

export interface ReliefSceneRef {
  countryCode: string;
  city: string;
  label: string;
}

export interface ReliefCategory {
  kind: ReliefKind;
  label: string;
  description: string;
  countries: string[];
  scenes: ReliefSceneRef[];
}

export const RELIEF_CATEGORIES: Record<ReliefKind, ReliefCategory> = {
  islands: {
    kind: 'islands',
    label: 'Islas',
    description: 'Escenas moldeadas por rutas marítimas, estudios costeros e intercambios entre archipiélagos.',
    countries: ['JM', 'CU', 'PR', 'DO', 'TT', 'HT', 'CV', 'IS', 'IE', 'GB', 'JP', 'ID', 'PH', 'TW', 'MG', 'NZ', 'FJ', 'WS'],
    scenes: [
      { countryCode: 'JM', city: 'Kingston', label: 'Dub' },
      { countryCode: 'CV', city: 'Mindelo', label: 'Morna' },
      { countryCode: 'IS', city: 'Reikiavik', label: 'Post-rock islandés' },
      { countryCode: 'MG', city: 'Antsiranana', label: 'Salegy' },
      { countryCode: 'ID', city: 'Denpasar', label: 'Gamelan' },
      { countryCode: 'TT', city: 'Puerto España', label: 'Calypso' },
    ],
  },
  deserts: {
    kind: 'deserts',
    label: 'Desiertos',
    description: 'Guitarras hipnóticas, voces de trance y modos extensos nacidos en el Sáhara, el Sahel y las estepas áridas.',
    countries: ['ML', 'NE', 'DZ', 'MA', 'EG', 'SD', 'IR', 'SA', 'YE', 'AF', 'MN', 'KZ', 'UZ', 'AU'],
    scenes: [
      { countryCode: 'ML', city: 'Tombuctú', label: 'Blues del desierto' },
      { countryCode: 'NE', city: 'Agadez', label: 'Guitarra tuareg' },
      { countryCode: 'MA', city: 'Esauira', label: 'Gnawa' },
      { countryCode: 'DZ', city: 'Orán', label: 'Raï' },
      { countryCode: 'IR', city: 'Teherán', label: 'Música clásica persa' },
      { countryCode: 'YE', city: 'Saná', label: 'Música yemení' },
    ],
  },
  ports: {
    kind: 'ports',
    label: 'Puertos',
    description: 'Ciudades portuarias donde se mezclan marineros, inmigrantes y discos recién desembarcados.',
    countries: ['AR', 'UY', 'BR', 'CO', 'PT', 'ES', 'IT', 'GR', 'TR', 'NL', 'FR', 'SN', 'NG', 'TZ', 'MZ', 'ZA', 'JP', 'VN'],
    scenes: [
      { countryCode: 'AR', city: 'Buenos Aires', label: 'Tango' },
      { countryCode: 'PT', city: 'Lisboa', label: 'Fado' },
      { countryCode: 'GR', city: 'El Pireo', label: 'Rebetiko' },
      { countryCode: 'CO', city: 'Cartagena de Indias', label: 'Champeta' },
      { countryCode: 'TZ', city: 'Zanzíbar', label: 'Taarab' },
      { countryCode: 'IT', city: 'Nápoles', label: 'Canzone napoletana' },
    ],
  },
  mountains: {
    kind: 'mountains',
    label: 'Montañas',
    description: 'Repertorios de cordillera, polifonía vocal de altura y cuerdas agudas de los Andes al Cáucaso y el Himalaya.',
    countries: ['PE', 'BO', 'CL', 'EC', 'CH', 'AT', 'AL', 'BG', 'GE', 'AM', 'NP', 'KG', 'ET', 'CN'],
    scenes: [
      { countryCode: 'BO', city: 'La Paz', label: 'Morenada' },
      { countryCode: 'PE', city: 'Cusco', label: 'Huayno' },
      { countryCode: 'GE', city: 'Tiflis', label: 'Polifonía georgiana' },
      { countryCode: 'AM', city: 'Ereván', label: 'Música de duduk' },
      { countryCode: 'ET', city: 'Adís Abeba', label: 'Ethio-jazz' },
      { countryCode: 'CH', city: 'Berna', label: 'Yodel' },
    ],
  },
  rainforests: {
    kind: 'rainforests',
    label: 'Selvas',
    description: 'Cumbia amazónica, polirritmia ecuatorial y percusiones de ríos y bosques tropicales.',
    countries: ['BR', 'PE', 'CO', 'EC', 'VE', 'CD', 'CM', 'CI', 'BJ', 'GH', 'UG', 'ID', 'MY', 'KH', 'PG'],
    scenes: [
      { countryCode: 'PE', city: 'Iquitos', label: 'Cumbia amazónica' },
      { countryCode: 'CO', city: 'Buenaventura', label: 'Currulao' },
      { countryCode: 'CD', city: 'Kinsasa', label: 'Rumba congoleña' },
      { countryCode: 'CM', city: 'Yaundé', label: 'Bikutsi' },
      { countryCode: 'PG', city: 'Port Moresby', label: 'Stringband' },
      { countryCode: 'KH', city: 'Nom Pen', label: 'Rock jemer 60s' },
    ],
  },
};
