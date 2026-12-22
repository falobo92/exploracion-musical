import type { ArtistIdentity } from './types';
import { normalize } from './text';

/**
 * Lugares con música propia que no son un país: «punk escocés» no es «punk de Reino Unido».
 * Los catálogos guardan la ciudad del artista (Glasgow, Bilbao), así que cada región se reconoce
 * por sus nombres y sus ciudades. Una ciudad que no está en la lista no acredita la región.
 */
export interface Region {
  id: string;
  label: string;
  /** Preposición y artículo: «de Escocia», «del País Vasco». */
  of: string;
  country: string;
  /** Cómo se dice en inglés, que es como titula la mayoría fuera del mundo hispano. */
  en: string;
  /** Raíces (sin tildes) con las que se nombra en una frase, una etiqueta o una ficha. */
  stems: string[];
  /** Nombres de la región y de sus ciudades tal como los escriben MusicBrainz y Wikidata. */
  places: string[];
  /** La región y sus ciudades con más músicos en Wikidata, para buscar allí a sus artistas. */
  items: string[];
  /** Dónde se marca en el mapa. */
  lat: number;
  lng: number;
  /** Continente por cultura, si no es el de su país: Rapa Nui y Hawái son polinesias. */
  continent?: 'OC';
}

const region = (id: string, label: string, of: string, country: string, en: string, stems: string, places: string, items: string, [lat, lng]: [number, number], continent?: 'OC'): Region => ({
  id, label, of, country, en, stems: stems.split('|'), places: places.split('|'), items: items.split(' '), lat, lng, continent,
});

export const REGIONS: Region[] = [
  region('scotland', 'Escocia', 'de Escocia', 'GB', 'scottish', 'escoc|scottish|scotland|scots\\b',
    'Scotland|Glasgow|Edinburgh|Aberdeen|Dundee|Inverness|Stirling|Paisley|Perth|Falkirk|Dunfermline|Kirkcaldy|Ayr|Kilmarnock|Greenock|East Kilbride|Motherwell|Bellshill|Grangemouth|Livingston|Cumbernauld|Hamilton|Irvine|Fife|Orkney|Shetland|Isle of Skye|Isle of Lewis|Stornoway|Outer Hebrides|St Andrews|Leith|Clydebank|Airdrie|Coatbridge|Galashiels|Dumfries|Elgin|Fort William|Oban|Musselburgh|Selkirk|Hawick|Lanarkshire|Highland|Aberdeenshire|Shetland Islands|Dumbarton|Orkney Islands|Strathclyde|West Lothian|University of Dundee|West of Scotland|Central Scotland|Perthshire',
    'Q22 Q4093 Q23436 Q36405 Q123709 Q211870 Q47134 Q207736 Q211950 Q680984 Q203000 Q107393 Q34779 Q100166 Q124661 Q204940 Q408536', [56.8, -4.2]),
  region('wales', 'Gales', 'de Gales', 'GB', 'welsh', 'gales|galesa|wales|welsh|cymru',
    'Wales|Cardiff|Swansea|Newport|Wrexham|Bangor|Aberystwyth|Blackwood|Merthyr Tydfil|Llanelli|Carmarthen|Pontypridd|Cwmaman|Caernarfon|Bethesda|Barry|Bridgend|Neath|Port Talbot|Rhyl|Haverfordwest|Cardigan|Caerphilly|Gwynedd|Anglesey|Powys|South Wales|Porthmadog|Lampeter|Ammanford|Llanuwchllyn|Snowdonia|Blaenau Ffestiniog|Pwllheli|Criccieth|Waunfawr|Botwnnog|Llanrug',
    'Q25 Q10690 Q23051 Q101254 Q6497774 Q752762 Q234178 Q213154 Q496368 Q1024900 Q1286223 Q950671 Q728477 Q835835 Q428829 Q109128 Q2472406', [52.3, -3.7]),
  region('northern-ireland', 'Irlanda del Norte', 'de Irlanda del Norte', 'GB', 'northern irish', 'norirlandes|northern irish|northern ireland|irlanda del norte',
    'Northern Ireland|Belfast|Derry|Londonderry|Lisburn|Bangor|Newry|Armagh|Omagh|Downpatrick|Ballymena|Larne|Coleraine|Portrush|Enniskillen|Portadown|County Tyrone|Crossgar|County Fermanagh|County Londonderry|County Antrim|Saintfield|Loughgall|Magherafelt|Portstewart|Bellaghy',
    'Q26 Q10686 Q163584 Q1828035 Q269980 Q1024917 Q192229 Q806551 Q2656965 Q190678 Q192208 Q189592 Q805451 Q935686 Q58097 Q12061381 Q1854188', [54.6, -6.7]),
  region('basque', 'País Vasco', 'del País Vasco', 'ES', 'basque', 'vasc|euskadi|euskal|basque|pais vasco',
    'Euskadi|País Vasco|Basque Country|Basque Autonomous Community|Bilbao|Bilbo|Donostia|San Sebastián|Donostia / San Sebastián|Vitoria-Gasteiz|Gasteiz|Irun|Hondarribia|Hernani|Getxo|Barakaldo|Eibar|Gernika|Durango|Tolosa|Zarautz|Azpeitia|Arrasate|Mondragón|Bermeo|Ondarroa|Lekeitio|Bizkaia|Gipuzkoa|Araba|Álava|Vizcaya|Guipúzcoa|Andoain|Oñati|Ordizia|Errenteria|Bergara|Santurtzi|Portugalete|Basauri|Zumaia|Arrasate/Mondragón|Guernica|Usurbil|Elorrio|Mungia|Agurain/Salvatierra|Mutriku|Elgoibar|Pasaia|Biscay|Aretxabaleta|Galdakao',
    'Q3995 Q8692 Q10313 Q14318 Q95010 Q200201 Q147774 Q1382252 Q492312 Q491922 Q189848 Q1633909 Q496588 Q1242382 Q180611 Q497801 Q1227965', [43.0, -2.5]),
  region('catalonia', 'Cataluña', 'de Cataluña', 'ES', 'catalan', 'catalan|catalun|catalunya|catalonia',
    'Catalunya|Cataluña|Catalonia|Barcelona|Girona|Lleida|Tarragona|Sabadell|Terrassa|Badalona|Mataró|Reus|Manresa|Vic|Figueres|Olot|Granollers|Igualada|Berga|Sitges|Vilafranca del Penedès|Vilanova i la Geltrú|L’Hospitalet de Llobregat|L\'Hospitalet de Llobregat|Cornellà de Llobregat|Sant Cugat del Vallès|Verges|Banyoles|Solsona|Tortosa|Valls|Blanes|Rubí|Vila de Gràcia|Palafrugell|El Vendrell|Sants|Arbúcies|Calonge i Sant Antoni|La Bisbal d\'Empordà',
    'Q5705 Q1492 Q15090 Q12258 Q13939 Q7038 Q487096 Q15088 Q13614 Q16697 Q507621 Q13855 Q11492 Q15553 Q12618 Q13936 Q15487', [41.8, 1.5]),
  region('galicia', 'Galicia', 'de Galicia', 'ES', 'galician', 'galleg|galicia|galician|galego',
    'Galicia|Galiza|Vigo|A Coruña|La Coruña|Santiago de Compostela|Lugo|Ourense|Orense|Pontevedra|Ferrol|Vilagarcía de Arousa|Cangas|Moaña|Ortigueira|Narón|Lalín|Ribeira|Carballo|Betanzos|Monforte de Lemos|Redondela|Marín|A Estrada|Noia|Ponteareas|Baiona|Fene|Cee|Arteixo|Muros|Pontedeume|Ordes|Teo, A Coruña|Vilalba|O Grove|A Pobra do Caramiñal|Ames|Boiro|A Pobra de Trives|Chantada|Ribadeo',
    'Q3908 Q8745 Q8757 Q14314 Q12411 Q11125 Q485329 Q99151 Q1621191 Q818601 Q166137 Q617119 Q748867 Q904130 Q1374025 Q988707 Q996161', [42.7, -7.9]),
  region('andalusia', 'Andalucía', 'de Andalucía', 'ES', 'andalusian', 'andalu',
    'Andalucía|Andalusia|Sevilla|Seville|Granada|Málaga|Córdoba|Cádiz|Almería|Huelva|Jaén|Jerez de la Frontera|San Fernando|Algeciras|Triana|Utrera|Lebrija|Marbella|Ronda|Morón de la Frontera|Linares|Úbeda|Écija|La Línea de la Concepción|El Puerto de Santa María|Chiclana de la Frontera|Alcalá de Guadaíra|Dos Hermanas|Motril|Mairena del Alcor|Torremolinos|Mairena del Aljarafe|Córdoba Province|Mojácar|Cuevas del Almanzora|Roquetas de Mar|Olvera|Conil de la Frontera|Puerto Real|Rota|Alcaudete|Jódar',
    'Q5783 Q8717 Q8810 Q5818 Q8851 Q15682 Q12303 Q12246 Q753825 Q10400 Q281272 Q13153 Q484799 Q492737 Q1447391 Q81972 Q496968', [37.4, -4.8]),
  region('canaries', 'Canarias', 'de Canarias', 'ES', 'canarian', 'canari',
    'Canarias|Islas Canarias|Canary Islands|Las Palmas de Gran Canaria|Las Palmas|Gran Canaria|Tenerife|Santa Cruz de Tenerife|San Cristóbal de La Laguna|La Laguna|Lanzarote|Arrecife|Fuerteventura|La Palma|La Gomera|El Hierro|Telde',
    'Q5813 Q11974 Q40846 Q201689 Q182432 Q14328 Q105967', [28.3, -16.0]),
  region('hawaii', 'Hawái', 'de Hawái', 'US', 'hawaiian', 'hawai',
    'Hawaii|Hawaiʻi|Honolulu|Hilo|Maui|Oʻahu|Oahu|Kauaʻi|Kauai|Molokaʻi|Molokai|Niʻihau|Kailua|Waimea|Kāneʻohe|Kaneohe|Lānaʻi|Lahaina|Waiʻanae|Waianae|Kailua-Kona|Hawaiian Islands|Wahiawa',
    'Q782 Q18094 Q627970 Q188705 Q1012971 Q192626 Q2016119 Q131347', [20.6, -156.9], 'OC'),
  region('quebec', 'Quebec', 'de Quebec', 'CA', 'quebecois', 'quebec|quebeq',
    'Québec|Quebec|Montréal|Montreal|Québec City|Quebec City|Laval|Gatineau|Longueuil|Sherbrooke|Trois-Rivières|Saguenay|Chicoutimi|Jonquière|Rimouski|Rouyn-Noranda|Drummondville|Saint-Hyacinthe|Joliette|Granby|Victoriaville|Val-d\'Or|Verdun|Lévis|Boucherville|Beaupré|Valcourt|Sillery|Magdalen Islands|Lanaudière|Gaspé Peninsula|Mauricie|Saguenay–Lac-Saint-Jean|Duvernay|Shawinigan|Vallée-du-Haut-Saint-Laurent',
    'Q176 Q340 Q2145 Q44012 Q139473 Q139229 Q141810 Q141844 Q141924 Q952269 Q2593109 Q141937 Q141731 Q139027 Q141760 Q141881 Q141813', [47.5, -72.0]),
  region('brittany', 'Bretaña', 'de Bretaña', 'FR', 'breton', 'breton|(?<!gran )bretan|bretagne|brittany|breizh',
    'Bretagne|Brittany|Breizh|Rennes|Brest|Quimper|Lorient|Vannes|Saint-Brieuc|Saint-Malo|Morlaix|Lannion|Guingamp|Carhaix-Plouguer|Concarneau|Finistère|Morbihan|Côtes-d\'Armor|Ille-et-Vilaine|Fougères|Douarnenez|Pontivy|La Gacilly|Landerneau|Treffrin|Pommerit-le-Vicomte|Loguivy-Plougras|Plomeur|Plougonven|Quimperlé|Pouldreuzic|Carentoir|Elven|Languidic|Port-Louis|Martigné-Ferchaud|Locoal-Mendon|Saint-Coulomb|Janzé|Lohéac|Saint-Marc',
    'Q12130 Q647 Q12193 Q29234 Q3389 Q17393 Q55905 Q70152 Q325946 Q751380 Q634601 Q1013135 Q475592 Q634057 Q235382 Q496294 Q69481', [48.2, -2.9]),
  region('corsica', 'Córcega', 'de Córcega', 'FR', 'corsican', 'corso|corsica|corsic|corcega|corse',
    'Corse|Corsica|Ajaccio|Bastia|Corte|Calvi|Porto-Vecchio|Sartène|L\'Île-Rousse|Haute-Corse|Corse-du-Sud',
    'Q14112 Q213555 Q40104', [42.1, 9.1]),
  region('sicily', 'Sicilia', 'de Sicilia', 'IT', 'sicilian', 'sicilian|sicilia|sicily',
    'Sicilia|Sicily|Palermo|Catania|Messina|Siracusa|Syracuse|Ragusa|Trapani|Agrigento|Enna|Caltanissetta|Marsala|Gela|Taormina|Acireale|Noto|Modica|Mazara del Vallo|Milazzo|Castelvetrano|Belpasso|Paternò|Priolo Gargallo|Cinisi|Corleone|Petralia Sottana|Santa Venerina|Valverde|Vizzini|Zafferana Etnea|Caltagirone|Giarre|Aci Trezza|Aci San Filippo',
    'Q1460 Q2656 Q1903 Q13664 Q13666 Q13670 Q34102 Q13680 Q13687 Q481514 Q19319 Q481730 Q487929 Q481674 Q478226 Q478741 Q4951156', [37.6, 14.1]),
  region('sardinia', 'Cerdeña', 'de Cerdeña', 'IT', 'sardinian', 'sardo|sarda|sardinian|sardinia|sardegna|cerdena',
    'Sardegna|Sardinia|Cagliari|Sassari|Olbia|Nuoro|Oristano|Alghero|Berchidda|Orgosolo|Carbonia|Iglesias|Quartu Sant\'Elena|Mamoiada|Sa Illetta|Siniscola|Dolianova|Ghilarza|Meana Sardo|Santa Maria La Palma|Porto Torres|Selargius|Sestu',
    'Q1462 Q1897 Q13649 Q13630 Q166282 Q3944141 Q13652 Q13629 Q295613 Q283870 Q295260 Q385794 Q295276 Q13661 Q3949110 Q391316 Q145856', [40.1, 9.0]),
  region('naples', 'Nápoles', 'de Nápoles', 'IT', 'neapolitan', 'napolitan|napoles|napoli|neapolitan|naples',
    'Napoli|Naples|Campania|Pozzuoli|Portici|Torre del Greco|Castellammare di Stabia|Sorrento|Giugliano in Campania|San Giorgio a Cremano|Salerno|Caserta|Benevento|Marcianise|Nola|Pomigliano d\'Arco|Ercolano|Gragnano|San Giuseppe Vesuviano|Torre Annunziata|Amalfi Coast|Avellino|Pastorano|Scafati|Capua|Pratella|Riardo|Battipaglia|Pignataro Maggiore|Angri|Aquara|San Nicola la Strada|Fisciano|Agropoli|Fratte|San Leucio|Somma Vesuviana',
    'Q1438 Q2634 Q1083 Q13437 Q58706 Q1906 Q72288 Q72403 Q72425 Q72111 Q72128 Q72503 Q72712 Q6737 Q212214 Q13433 Q58741', [40.85, 14.25]),
  region('rapa-nui', 'Rapa Nui', 'de Rapa Nui', 'CL', 'rapa nui', 'rapa ?nui|isla de pascua|easter island|pascuens',
    'Rapa Nui|Rapanui|Easter Island|Isla de Pascua|Hanga Roa',
    'Q14452 Q233369', [-27.12, -109.36], 'OC'),
  region('chiloe', 'Chiloé', 'de Chiloé', 'CL', 'chiloe', 'chiloe|chilot[ea]',
    'Chiloé|Chiloé Island|Chiloé Archipelago|Isla de Chiloé|Isla Grande de Chiloé|Provincia de Chiloé|Castro|Ancud|Quellón|Chonchi|Dalcahue|Quemchi|Achao|Quinchao',
    'Q504449 Q177608 Q3597 Q3744', [-42.6, -73.9]),
  region('okinawa', 'Okinawa', 'de Okinawa', 'JP', 'okinawan', 'okinaw|ryukyu',
    'Okinawa|Okinawa Prefecture|沖縄県|沖縄|Naha|Ishigaki|Miyakojima|Miyako-jima|Uruma|Urasoe|Ginowan|Nago|Itoman|Yomitan|Koza|Okinawa Island|Ryukyu Islands|Yaeyama Islands',
    'Q766445 Q181966', [26.5, 127.9]),
  region('zanzibar', 'Zanzíbar', 'de Zanzíbar', 'TZ', 'zanzibar', 'zanzib',
    'Zanzibar|Zanzibar City|Zanzibar Islands|Unguja|Pemba|Pemba Island|Stone Town|Mjini Magharibi',
    'Q1774 Q2222874 Q7332301 Q844417', [-6.1, 39.4]),
  region('bali', 'Bali', 'de Bali', 'ID', 'balinese', 'bali\\b|balines|balinese',
    'Bali|Bali Island|Denpasar|Ubud|Gianyar|Singaraja|Buleleng|Karangasem|Tabanan|Badung|Klungkung|Peliatan|Kuta|Sanur',
    'Q3125978 Q4648 Q210654 Q11506', [-8.4, 115.15]),
  region('azores', 'Azores', 'de las Azores', 'PT', 'azorean', 'azores|azorean|acores|acorian',
    'Azores|Açores|Ponta Delgada|Angra do Heroísmo|Horta|São Miguel|São Miguel Island|Terceira|Terceira Island|Faial|Pico|Ribeira Grande|Praia da Vitória',
    'Q25263 Q4058447 Q208149 Q193677', [38.0, -27.0]),
  region('madeira', 'Madeira', 'de Madeira', 'PT', 'madeiran', 'madeira',
    'Madeira|Madeira Island|Funchal|Porto Santo|Câmara de Lobos|Machico|Santa Cruz|Ribeira Brava',
    'Q26253 Q25444', [32.75, -17.0]),
  region('tuva', 'Tuvá', 'de Tuvá', 'RU', 'tuvan', 'tuva\\b|tuvan\\b|tuvin',
    'Tuva|Tuva Republic|Tyva|Tyva Republic|Kyzyl|Chadan|Ak-Dovurak',
    'Q960 Q6049', [51.8, 94.5]),
];

/** Letras de la palabra buscada, comparables: «O’ahu», «Oʻahu» y «Oahu» son lo mismo. */
const key = (value: string) => normalize(value).replace(/[’'ʻ`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Los catálogos a veces ponen el país como «ciudad»: no dice nada de la región. */
const COUNTRY_NAMES = new Set(['united kingdom', 'reino unido', 'great britain', 'spain', 'espana', 'france', 'francia', 'italy', 'italia', 'canada', 'united states', 'estados unidos'].map(key));
const PLACES = new Map(REGIONS.map((r) => [r.id, new Set(r.places.map(key))]));
const NAMED = new Map(REGIONS.map((r) => [r.id, new RegExp(`(?<![a-z0-9])(?:${r.stems.join('|')})`)]));

/** La región que nombra una palabra o una frase ya normalizada («escocés», «scottish punk»). */
export function regionIn(text: string): Region | undefined {
  const norm = normalize(text);
  return REGIONS.find((r) => NAMED.get(r.id)!.test(norm));
}

export const regionById = (id?: string): Region | undefined => (id ? REGIONS.find((r) => r.id === id) : undefined);

/**
 * ¿El artista es de la región? «yes» con su ciudad o una etiqueta que lo dice; «no» si su ciudad es
 * otra o su país no es el de la región; «unknown» si la ficha solo trae el país (o nada).
 */
export function inRegion(artist: Pick<ArtistIdentity, 'area' | 'places' | 'countryCode' | 'tags' | 'disambiguation'> | undefined, target: Region): 'yes' | 'no' | 'unknown' {
  if (!artist) return 'unknown';
  if (artist.countryCode && artist.countryCode !== target.country) return 'no';
  const areas = [artist.area, ...(artist.places ?? [])].map((a) => key(a ?? '')).filter((a) => a && !COUNTRY_NAMES.has(a));
  if (areas.some((a) => PLACES.get(target.id)!.has(a))) return 'yes';
  const named = NAMED.get(target.id)!;
  if (artist.tags.some((tag) => named.test(normalize(tag))) || named.test(normalize(artist.disambiguation ?? ''))) return 'yes';
  return areas.length ? 'no' : 'unknown';
}
