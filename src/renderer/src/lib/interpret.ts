/**
 * Intérprete de búsquedas SIN IA (heurístico, determinista, sin red).
 *
 * Recibe una frase libre ("rock con zampoñas", "música para escuchar mientras hago aseo",
 * "cumbia psicodélica peruana de los 70"…) y extrae lo que reconoce: estilos, instrumentos,
 * países (por nombre, gentilicio, idioma o región de un instrumento), década, ánimo, actividad
 * y negaciones ("sin guitarras"). Lo que no entiende simplemente no se marca.
 *
 * Cómo funciona (en orden; cada fase "consume" las palabras que usa para que la siguiente no las reuse):
 *   1. Negaciones   "sin X", "no X", "without X"        → `avoid` (y se ignoran como positivo)
 *   2. Idiomas      "en quechua", "en sardo"            → países + "en quechua" en las queries
 *   3. Instrumentos tabla INSTRUMENTS (con región)      → `instruments` + países "implícitos"
 *   4. Estilos      tabla GENRES (reutiliza STYLES)     → `tags`, `chips`
 *   5. Países       nombres (COUNTRIES) y gentilicios   → `countries`
 *   6. Décadas      "años 70", "setentero", "1985"…     → `decade`
 *   7. Ánimo/feel   MOODS + tabla MOOD_RULES            → `mood`
 *   8. Actividades  tabla ACTIVITIES                    → `activity` (+ estilos genéricos si no hay estilo)
 *
 * Prioridad de países: (a) explícitos (nombre o gentilicio) → (b) idioma → (c) solo si no hay (a) ni (b):
 * los implícitos de instrumentos y estilos (kora → ML, SN…). Máximo 4.
 *
 * Limitaciones conocidas:
 *  - `avoid` es un filtro DÉBIL sobre títulos: solo sirve para descartar pistas cuyo título contenga
 *    esas palabras. Si una canción lleva guitarras de verdad lo mira `soundProof.ts`, con `conditions`.
 *  - "indio/a" y "hindú" → India (no "indie", que es un estilo). "americano" NO se mapea (puede ser Americana).
 *  - "congo" sin más → ['CD','CG']. "gaita" → ES y GB (ambigua). "acordeón", "ukelele", "sintetizador": sin país.
 *  - Los países implícitos son una pista, no una afirmación: el que llama decide cuánto pesan.
 *  - Español sobre todo; inglés básico (without, study, sad, 80s, peruvian…).
 */
import { COUNTRIES } from '@/data/countries';
import { DECADES, MOODS, styleByLabel } from '@/data/styles';
import { SCENES } from '@/data/scenes';
import { normalize } from '@shared/text';
import { AREAS, describeCodes, describeFilter, filterChip, filterOf, ofPlace, type PlaceFilter } from './placeFilter';
import { regionIn } from '@shared/regions';
import { centuryIn, searchIntent, yearLabel } from '@shared/searchIntent';
import { THEMES, themesIn, type Theme } from '@shared/themes';
import { genreId, genreLabel } from '@shared/genreTree';
import { describeConditions, readConditions, SOUNDS, type Conditions, type SoundId } from '@shared/conditions';
import { askOf, correctWord, wordsOf } from './asking';

export interface Interpretation {
  /** Texto original recortado. */
  text: string;
  /** Países ISO alfa-2 detectados, máx. 4, en orden de relevancia. */
  countries: string[];
  /**
   * Países nombrados explícitamente («chile», «rock chileno»). Con ellos la búsqueda es estricta:
   * solo entran artistas de esos países. Los que solo sugiere un estilo («tango») no cuentan.
   */
  places: string[];
  /** Etiquetas de género en inglés estilo MusicBrainz. */
  tags: string[];
  /** Etiquetas visibles en español para chips. */
  chips: string[];
  /** La frase sin la parte que dice de dónde no deben ser los artistas (igual que `text` si no la hay). */
  said?: string;
  /** 2–6 búsquedas para YouTube Music, de la más específica a la más general. */
  queries: string[];
  /** Lo que se pide sin lugar ni época («cumbia villera»): sirve para buscarlo país por país. */
  core?: string;
  /** Década ('1970'…) si se menciona. */
  decade?: string;
  intent?: ReturnType<typeof searchIntent>;
  /** Solo géneros explícitos, sin las sugerencias por ánimo o actividad. */
  genres?: string[];
  /** Se nombraron dos estilos o más: «cumbia psicodélica». */
  mixed?: boolean;
  /** id de MOODS si aplica. */
  mood?: string;
  /** Actividad detectada ("aseo", "estudiar", "dormir", "correr", …). */
  activity?: string;
  /** Instrumentos detectados (nombre en español). */
  instruments: string[];
  /**
   * Palabras que NO deberían aparecer en los títulos (minúsculas, es + en). FILTRO DÉBIL: solo
   * compara texto de títulos; no garantiza nada sobre el contenido real de la pista.
   */
  avoid: string[];
  /** Artistas explícitamente excluidos («que no sea de Víctor Jara», «sin Soda Stereo», «excepto X»). */
  excludeArtists?: string[];
  /** Frase conceptual/semántica (letras, exclusiones, ideas abiertas) que requiere IA en vez de búsqueda literal. */
  semantic?: boolean;
  /** Frase corta de lo entendido. Vacía si no se entendió nada. */
  summary: string;
  /** 0..1: qué tanto se entendió (0 = nada reconocible; entonces queries = [texto]). */
  confidence: number;
  /** Palabras que no se reconocieron (nombres de artistas, canciones, ciudades, subgéneros…). */
  rest: string[];
  /**
   * Lo pedido que ningún dato de catálogo comprueba por sí solo («películas», «prohibidas», «terremoto»), en
   * orden. Cada canción debe demostrarlo con una fuente; vacío si todo es origen, estilo, época o ánimo.
   */
  open: string[];
  /** Se pidió música parecida a otra. */
  likeness?: boolean;
  /** El artista al que debe parecerse. */
  likeTo?: string;
  /** Se pide un tema («que hablen de…», «sobre…»): lo que sigue es de qué trata la canción, no de dónde es. */
  topical?: boolean;
  /** Los temas que se entendieron («antisistema», «desamor»), con todas las formas de decirlos. */
  themes?: Theme[];
  /** Palabras corregidas: «antisistena» → «antisistema». */
  fixed?: Array<{ from: string; to: string }>;
  /** Idioma pedido («quechua»). */
  language?: string;
  /**
   * Texto libre: quedan palabras sin reconocer y ningún estilo, instrumento, ánimo ni actividad.
   * Suele ser un artista o una canción («Mauricio Redolés», «Indio Solari»): se busca tal cual, sin
   * convertir «Mauricio» o «Indio» en un país ni aplicar los filtros que quedaron en el mapa.
   */
  free?: boolean;
  /** El lugar es una región («escocés», «vasca», «hawaiana»): no se usan las escenas de todo el país. */
  region?: boolean;
  /** Id de esa región en `REGIONS`, si se puede comprobar por la ciudad del artista. */
  regionId?: string;
  /** Cómo debe sonar o cuánto durar («sin guitarras», «más de 10 minutos», «a 150 bpm»): se comprueba canción por canción. */
  conditions?: Conditions;
  /** «De África», «que no sean de Chile»: de dónde pueden ser los artistas. No dice de dónde es el estilo. */
  area?: PlaceFilter;
  /** «Cueca chilena de países que no son Chile»: de dónde se pidió expresamente que fuera el estilo. */
  styleFrom?: string[];
}

// ───────────────────────── utilidades de texto ─────────────────────────

/** Compila un patrón (sobre texto ya normalizado) con límites de palabra y plural opcional. */
function rx(pattern: string, plural = true): RegExp {
  return new RegExp(`(?<![a-z0-9])(?:${pattern})${plural ? '(?:s|es)?' : ''}(?![a-z0-9])`, 'g');
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Hit {
  start: number;
  end: number;
  text: string;
}

/** Busca coincidencias que no pisen texto ya consumido; las marca como consumidas. */
function scan(norm: string, re: RegExp, used: boolean[], mark = true): Hit[] {
  re.lastIndex = 0;
  const hits: Hit[] = [];
  for (let m = re.exec(norm); m; m = re.exec(norm)) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    const start = m.index;
    const end = start + m[0].length;
    if (used.slice(start, end).some(Boolean)) continue;
    if (mark) for (let i = start; i < end; i++) used[i] = true;
    hits.push({ start, end, text: m[0] });
  }
  return hits;
}

const uniq = <T>(items: T[]): T[] => [...new Set(items)];
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const join = (...parts: Array<string | undefined | false>): string =>
  parts.filter((p): p is string => Boolean(p)).join(' ').replace(/\s+/g, ' ').trim();

// ───────────────────────── instrumentos ─────────────────────────

interface Instrument {
  /** Nombre en español (singular). */
  name: string;
  /** Término en inglés para las queries. */
  en: string;
  re: RegExp;
  /** Coincidencia completa de una palabra (para resolver "sin guitarras"). */
  full: RegExp;
  /** Países/regiones asociados (ISO). Vacío si es ambiguo o universal. */
  countries: string[];
  /** Región legible ("Andes"). */
  region?: string;
  tags: string[];
  /** Adjetivo regional en español para la query ("andino") y fusión ("fusión andina"); y en inglés. */
  adj?: string;
  fusion?: string;
  enAdj?: string;
  /** Palabras a evitar en títulos si el usuario dice "sin <instrumento>". */
  avoid: string[];
}

interface InstrumentOpts {
  region?: string;
  tags?: string[];
  adj?: string;
  fusion?: string;
  enAdj?: string;
  avoid?: string[];
}

const inst = (name: string, en: string, pattern: string, countries: string[], o: InstrumentOpts = {}): Instrument => ({
  name,
  en,
  re: rx(pattern),
  full: new RegExp(`^(?:${pattern})(?:s|es)?$`),
  countries,
  region: o.region,
  tags: o.tags ?? [],
  adj: o.adj,
  fusion: o.fusion,
  enAdj: o.enAdj,
  avoid: o.avoid ?? uniq([en.toLowerCase(), name.toLowerCase()]),
});

const ANDES = 'Andes';
const OESTE_AFRICA = 'África occidental';
const ORIENTE = 'Oriente Medio y Norte de África';

/** Más específicos primero (p. ej. "flauta de pan" antes que "flauta"). */
const INSTRUMENTS: Instrument[] = [
  // Andes
  inst('zampoña', 'pan flute', 'zampona|siku|antara|flauta de pan|pan ?flute|panpipe', ['BO', 'PE'], { region: ANDES, tags: ['andean'], adj: 'andino', fusion: 'fusión andina', enAdj: 'andean' }),
  inst('quena', 'quena', 'quena|kena', ['BO', 'PE', 'EC'], { region: ANDES, tags: ['andean'], adj: 'andino', fusion: 'fusión andina', enAdj: 'andean' }),
  inst('charango', 'charango', 'charango', ['BO', 'PE', 'EC'], { region: ANDES, tags: ['andean'], adj: 'andino', fusion: 'fusión andina', enAdj: 'andean' }),
  inst('bombo legüero', 'bombo legüero', 'bombo leguero', ['AR'], { region: 'Folklore argentino', tags: ['folk'], adj: 'folklórico', enAdj: 'argentine folk' }),
  inst('cajón', 'cajón', 'cajon peruano|cajon', ['PE', 'ES'], { region: 'Perú y España', tags: ['afro-peruvian'] }),
  // Río de la Plata, Caribe y Latinoamérica
  inst('bandoneón', 'bandoneon', 'bandoneon', ['AR', 'UY'], { region: 'Río de la Plata', tags: ['tango'], adj: 'tanguero', enAdj: 'tango' }),
  inst('arpa llanera', 'llanera harp', 'arpa llanera', ['VE', 'CO'], { region: 'Llanos', tags: ['joropo'], enAdj: 'joropo' }),
  inst('arpa paraguaya', 'paraguayan harp', 'arpa paraguaya', ['PY'], { tags: ['folk'] }),
  inst('cuatro venezolano', 'cuatro', 'cuatro venezolano|cuatro llanero', ['VE'], { tags: ['joropo'] }),
  inst('tres cubano', 'tres', 'tres cubano', ['CU'], { tags: ['son cubano'] }),
  inst('tiple', 'tiple', 'tiple', ['CO'], { tags: ['andean', 'folk'] }),
  inst('marimba', 'marimba', 'marimba', ['GT', 'MX', 'CO'], { region: 'Guatemala, México y Pacífico colombiano', tags: ['marimba'] }),
  inst('steelpan', 'steel drum', 'steel ?pan|steel drum|pan de acero|tambor de acero', ['TT'], { region: 'Trinidad y Tobago', tags: ['steelpan'] }),
  inst('berimbau', 'berimbau', 'berimbau|birimbao', ['BR'], { tags: ['capoeira'] }),
  inst('cavaquinho', 'cavaquinho', 'cavaquinho|cavaco', ['BR', 'PT']),
  inst('cuíca', 'cuica', 'cuica', ['BR'], { tags: ['samba'] }),
  inst('ukelele', 'ukulele', 'ukelele|ukulele|ukele', []),
  // África
  inst('kora', 'kora', 'kora', ['ML', 'SN', 'GN', 'GM'], { region: OESTE_AFRICA, tags: ['african'], enAdj: 'west african' }),
  inst('balafón', 'balafon', 'balafon|balafone', ['ML', 'SN', 'GN', 'BF'], { region: OESTE_AFRICA, tags: ['african'], enAdj: 'west african' }),
  inst('ngoni', 'ngoni', "ngoni|n'?goni|kamele ?ngoni", ['ML', 'SN', 'GN', 'GM'], { region: OESTE_AFRICA, tags: ['african'], enAdj: 'west african' }),
  inst('djembé', 'djembe', 'djembe|yembe', ['ML', 'GN', 'SN'], { region: OESTE_AFRICA, tags: ['african'], enAdj: 'west african' }),
  inst('tambor parlante', 'talking drum', 'tambor parlante|talking drum', ['NG', 'GH'], { region: 'Nigeria y Ghana', tags: ['african'] }),
  inst('mbira', 'mbira', 'mbira|kalimba|sanza|thumb piano|piano de pulgar', ['ZW'], { region: 'Zimbabue', tags: ['african'], enAdj: 'zimbabwean' }),
  // Oriente Medio, Asia central y Cáucaso
  inst('oud', 'oud', 'oud|laud arabe|laud oriental', ['EG', 'LB', 'SY', 'IQ', 'TR', 'MA', 'TN'], { region: ORIENTE, tags: ['arabic'], adj: 'árabe', enAdj: 'arabic' }),
  inst('qanun', 'qanun', 'qanun|kanun', ['TR', 'EG'], { region: 'Turquía y Egipto', tags: ['arabic'] }),
  inst('darbuka', 'darbuka', 'darbuka|derbake|doumbek', ['TR', 'EG', 'LB'], { region: ORIENTE, tags: ['arabic'] }),
  inst('saz', 'saz', 'saz|baglama', ['TR'], { region: 'Turquía', tags: ['turkish folk'], enAdj: 'turkish' }),
  inst('zurna', 'zurna', 'zurna', ['TR']),
  inst('santur', 'santur', 'santur', ['IR'], { tags: ['persian'] }),
  inst('duduk', 'duduk', 'duduk', ['AM'], { tags: ['armenian'] }),
  inst('bouzouki', 'bouzouki', 'bouzouki', ['GR'], { tags: ['greek'] }),
  inst('morin khuur', 'morin khuur', 'morin khuur|morin khur|morin juur', ['MN'], { region: 'Mongolia', tags: ['mongolian'] }),
  // India y Sudeste/Este de Asia
  inst('sitar', 'sitar', 'sitar', ['IN'], { region: 'India', tags: ['indian classical'], enAdj: 'indian' }),
  inst('tabla', 'tabla', 'tabla', ['IN'], { region: 'India', tags: ['indian classical'], enAdj: 'indian' }),
  inst('sarod', 'sarod', 'sarod', ['IN'], { tags: ['indian classical'] }),
  inst('tanpura', 'tanpura', 'tanpura|tambura', ['IN'], { tags: ['indian classical'] }),
  inst('armonio', 'harmonium', 'armonio|harmonium', ['IN', 'PK'], { tags: ['indian classical'] }),
  inst('koto', 'koto', 'koto', ['JP'], { region: 'Japón', tags: ['japanese traditional'], enAdj: 'japanese' }),
  inst('shamisen', 'shamisen', 'shamisen', ['JP'], { region: 'Japón', tags: ['japanese traditional'], enAdj: 'japanese' }),
  inst('shakuhachi', 'shakuhachi', 'shakuhachi', ['JP'], { region: 'Japón', tags: ['japanese traditional'], enAdj: 'japanese' }),
  inst('taiko', 'taiko', 'taiko', ['JP'], { region: 'Japón', tags: ['japanese traditional'] }),
  inst('gamelán', 'gamelan', 'gamelan', ['ID'], { region: 'Indonesia', tags: ['gamelan'], enAdj: 'javanese' }),
  inst('erhu', 'erhu', 'erhu', ['CN'], { region: 'China', tags: ['chinese traditional'], enAdj: 'chinese' }),
  inst('guzheng', 'guzheng', 'guzheng|zheng', ['CN'], { region: 'China', tags: ['chinese traditional'], enAdj: 'chinese' }),
  inst('pipa', 'pipa', 'pipa', ['CN'], { region: 'China', tags: ['chinese traditional'], enAdj: 'chinese' }),
  inst('guqin', 'guqin', 'guqin', ['CN'], { region: 'China', tags: ['chinese traditional'] }),
  inst('gayageum', 'gayageum', 'gayageum|kayagum', ['KR'], { tags: ['korean traditional'] }),
  // Europa y Oceanía
  inst('balalaika', 'balalaika', 'balalaika', ['RU'], { region: 'Rusia', tags: ['russian folk'] }),
  inst('gaita', 'bagpipes', 'gaita de fole|gaita gallega|gaita escocesa|gaita|bagpipe|cornamusa|highland pipe', ['ES', 'GB'], { region: 'Galicia y Escocia', tags: ['celtic', 'folk'], enAdj: 'celtic' }),
  inst('gaita irlandesa', 'uilleann pipes', 'gaita irlandesa|uilleann pipe|tin whistle|bodhran', ['IE'], { tags: ['celtic', 'folk'] }),
  inst('arpa celta', 'celtic harp', 'arpa celta|celtic harp', ['IE', 'GB'], { tags: ['celtic'] }),
  inst('kantele', 'kantele', 'kantele', ['FI'], { tags: ['finnish folk'] }),
  inst('nyckelharpa', 'nyckelharpa', 'nyckelharpa', ['SE'], { tags: ['swedish folk'] }),
  inst('cimbalom', 'cimbalom', 'cimbalom', ['HU'], { tags: ['hungarian folk'] }),
  inst('txalaparta', 'txalaparta', 'txalaparta', ['ES'], { region: 'País Vasco', tags: ['basque'] }),
  inst('didgeridoo', 'didgeridoo', 'didgeridoo|didjeridu|didjeridoo|yidaki', ['AU'], { region: 'Australia', tags: ['aboriginal'], enAdj: 'aboriginal' }),
  // Sin país: instrumentos universales o ambiguos
  inst('acordeón', 'accordion', 'acordeon|accordion|acordeonista', [], { tags: ['accordion'] }),
  inst('theremin', 'theremin', 'theremin', []),
  inst('sintetizador modular', 'modular synth', 'sinte(?:tizador)? modular|modular synth(?:esizer)?|eurorack', [], { tags: ['electronic'] }),
  inst('sintetizador', 'synthesizer', 'sintetizador|sinte|synth(?! ?pop)|synthesizer|moog', [], { tags: ['synth'], avoid: ['synth', 'synthesizer', 'sintetizador'] }),
  inst('mellotron', 'mellotron', 'mellotron', []),
  inst('caja de ritmos', 'drum machine', 'caja de ritmos|drum machine', [], { avoid: ['drum machine', 'caja de ritmos'] }),
  inst('guitarra', 'guitar', 'guitarra|guitar|guitarrista', [], { avoid: ['guitar', 'guitarra'] }),
  inst('piano', 'piano', 'piano|pianista', []),
  inst('violín', 'violin', 'violin|violinista|fiddle', [], { avoid: ['violin', 'violín', 'fiddle'] }),
  inst('violonchelo', 'cello', 'violonchelo|cello|chelo', [], { avoid: ['cello', 'violonchelo', 'chelo'] }),
  inst('batería', 'drums', 'bateria|drums|drum(?! ?(?:and|n|&) ?bass)|baterista|drummer', [], { avoid: ['drums', 'drum', 'batería', 'bateria'] }),
  inst('bajo', 'bass', 'bajo electrico|contrabajo|upright bass|bass guitar', [], { avoid: ['bass', 'contrabajo'] }),
  inst('saxofón', 'saxophone', 'saxofon|saxo|saxophone|sax', [], { avoid: ['saxophone', 'sax', 'saxofón', 'saxo'] }),
  inst('trompeta', 'trumpet', 'trompeta|trumpet', []),
  inst('trombón', 'trombone', 'trombon|trombone', [], { avoid: ['trombone', 'trombón'] }),
  inst('clarinete', 'clarinet', 'clarinete|clarinet', []),
  inst('flauta', 'flute', 'flauta|flute|flautista', []),
  inst('arpa', 'harp', 'arpa|harp', []),
  inst('órgano', 'organ', 'organo|organ', [], { avoid: ['organ', 'órgano'] }),
  inst('vibráfono', 'vibraphone', 'vibrafono|vibraphone', [], { avoid: ['vibraphone', 'vibráfono'] }),
];

// ───────────────────────── géneros / estilos ─────────────────────────

interface Genre {
  label: string;
  re: RegExp;
  /** Término de búsqueda en español. */
  q: string;
  /** Término en inglés. */
  qEn: string;
  /** Etiquetas MusicBrainz. */
  tags: string[];
  /** Países asociados con certeza razonable (solo se usan si no hay países explícitos). */
  countries: string[];
  /** Si es un modificador ("psicodélico") en vez de un estilo principal. */
  mod: boolean;
  /** Forma del modificador después del nombre del estilo ("cumbia psych"). */
  modQ?: string;
}

interface GenreOpts {
  countries?: string[];
  mod?: boolean;
  modQ?: string;
}

/** Género propio (no está en STYLES). */
const genre = (label: string, pattern: string, q: string, qEn: string, tags: string[], o: GenreOpts = {}): Genre => ({
  label,
  re: rx(pattern),
  q,
  qEn,
  tags,
  countries: o.countries ?? [],
  mod: o.mod ?? false,
  modQ: o.modQ,
});

/** Género respaldado por STYLES: toma label, query y tags de ahí (con respaldo si cambian). */
const fromStyle = (
  styleLabel: string,
  pattern: string,
  qEn: string,
  fallback: { q: string; tags: string[] },
  o: GenreOpts = {},
): Genre => {
  const s = styleByLabel(styleLabel);
  return genre(s?.label ?? styleLabel, pattern, s?.query ?? fallback.q, qEn, s?.tags ?? fallback.tags, o);
};

/** Específicos primero ("rock progresivo" antes que "rock"; "post punk" antes que "punk"). */
const GENRES: Genre[] = [
  fromStyle('Rock progresivo', 'rock progresivo|prog rock|progressive rock|prog', 'progressive rock', { q: 'rock progresivo', tags: ['progressive rock'] }),
  // Movimientos y escenas: su nombre no describe un sonido, pero cualquiera sabe de qué se habla.
  genre('Rock radical vasco', 'rock radical vasco|rock radikal vasco|euskal rock erradikala', 'rock radical vasco', 'basque radical rock', ['rock radical vasco', 'punk rock', 'punk'], { countries: ['ES'] }),
  genre('Movida madrileña', '(?:la )?movida(?: madrilena)|la movida', 'movida madrileña', 'movida madrileña', ['movida madrileña', 'new wave', 'post-punk'], { countries: ['ES'] }),
  genre('Canto nuevo', 'canto nuevo', 'canto nuevo', 'canto nuevo', ['canto nuevo', 'nueva canción'], { countries: ['CL'] }),
  genre('Riot grrrl', 'riot gr+l', 'riot grrrl', 'riot grrrl', ['riot grrrl']),
  genre('Anarcopunk', 'anarco ?punk|anarcho ?punk', 'anarcopunk', 'anarcho-punk', ['anarcho-punk']),
  genre('Crust punk', 'crust(?: punk)?', 'crust punk', 'crust punk', ['crust punk']),
  genre('Rap conciencia', '(?:rap|hip hop) (?:de )?(?:conciencia|consciente)|conscious (?:rap|hip hop)', 'rap conciencia', 'conscious hip hop', ['conscious hip hop', 'hip hop']),
  genre('Rap político', '(?:rap|hip hop) politico|political (?:rap|hip hop)', 'rap político', 'political hip hop', ['political hip hop', 'hip hop']),
  genre('Narcocorrido', 'narco ?corridos?', 'narcocorrido', 'narcocorrido', ['narcocorrido', 'corrido'], { countries: ['MX'] }),
  genre('Corrido', 'corridos?(?: tumbados?)?', 'corridos', 'corrido', ['corrido'], { countries: ['MX'] }),
  fromStyle('Post-punk', 'post ?punk', 'post-punk', { q: 'post punk', tags: ['post-punk'] }),
  fromStyle('Bossa nova', 'bossa ?nova|bossa', 'bossa nova', { q: 'bossa nova', tags: ['bossa nova'] }, { countries: ['BR'] }),
  fromStyle('Hip hop', 'hip ?hop|rap|rapero', 'hip hop', { q: 'hip hop', tags: ['hip hop'] }),
  fromStyle('Reggaetón / dembow', 'regg?a?e?gg?[ae]?et+on|rega?t+on|regg?ue?t+on|regg?eton|perreo|dembow', 'reggaeton', { q: 'reggaeton', tags: ['reggaeton'] }),
  fromStyle('Shoegaze / dream pop', 'shoegaze|dream ?pop', 'shoegaze', { q: 'shoegaze', tags: ['shoegaze', 'dream pop'] }),
  fromStyle('Synth / darkwave', 'synthwave|darkwave|synth ?pop', 'synthwave', { q: 'synthwave darkwave', tags: ['synthpop', 'darkwave'] }),
  fromStyle('Garage / psych', 'garage rock|garage', 'garage rock', { q: 'garage psych', tags: ['garage rock', 'psychedelic rock'] }),
  fromStyle('R&B / soul', 'soul|r ?& ?b|rnb|rhythm and blues', 'soul', { q: 'soul', tags: ['soul', 'rhythm and blues'] }),
  fromStyle('Música clásica', 'musica clasica|classical music|orquestal|sinfonic[oa]', 'classical', { q: 'música clásica', tags: ['classical'] }),
  fromStyle('Música tradicional', 'musica tradicional|musica folclorica|traditional music', 'traditional music', { q: 'música tradicional', tags: ['folk', 'traditional'] }),
  // Antes que «pop» y «punk», que si no se quedan con la palabra.
  genre('K-pop', 'k ?-?pop', 'k-pop', 'k-pop', ['k-pop'], { countries: ['KR'] }),
  genre('J-pop', 'j ?-?pop', 'j-pop', 'j-pop', ['j-pop'], { countries: ['JP'] }),
  genre('City pop', 'city ?pop', 'city pop', 'city pop', ['city pop'], { countries: ['JP'] }),
  genre('Hardcore', 'hardcore(?: punk)?', 'hardcore punk', 'hardcore punk', ['hardcore punk']),
  // «Punk rock» antes que «rock», que si no se queda con la palabra y deja «punk» suelto.
  fromStyle('Punk', 'punk(?: rock)?|punki', 'punk', { q: 'punk', tags: ['punk'] }),
  fromStyle('Rock', 'roc?k(?: ?(?:and|n|&) ?roll)?|roquer[oa]', 'rock', { q: 'rock', tags: ['rock'] }),
  fromStyle('Metal', 'heavy metal|metal(?:ero)?', 'metal', { q: 'metal', tags: ['metal'] }),
  fromStyle('Pop', 'pop', 'pop', { q: 'pop', tags: ['pop'] }),
  fromStyle('Jazz', 'jazz|yaz', 'jazz', { q: 'jazz', tags: ['jazz'] }),
  fromStyle('Blues', 'blues', 'blues', { q: 'blues', tags: ['blues'] }),
  fromStyle('Folk', 'folk|folclor(?:e|ico|ica)?|folklor(?:e|ico|ica)?', 'folk', { q: 'folk', tags: ['folk'] }),
  fromStyle('Electrónica', 'electronica|electronic|electro|edm', 'electronic', { q: 'electrónica', tags: ['electronic'] }),
  fromStyle('Minimal / techno', 'techno|tecno|minimal', 'techno', { q: 'techno', tags: ['techno'] }),
  fromStyle('House', 'house', 'house', { q: 'house', tags: ['house'] }),
  fromStyle('Disco', 'disco(?!s\\s+(?:de|del)\\b)', 'disco', { q: 'disco', tags: ['disco'] }),
  fromStyle('Funk', 'funk|funky', 'funk', { q: 'funk', tags: ['funk'] }),
  fromStyle('Reggae', 'reggae', 'reggae', { q: 'reggae', tags: ['reggae'] }),
  fromStyle('Ska', 'ska', 'ska', { q: 'ska', tags: ['ska'] }),
  fromStyle('Salsa', 'salsa', 'salsa', { q: 'salsa', tags: ['salsa'] }),
  fromStyle('Cumbia', 'cumbia', 'cumbia', { q: 'cumbia', tags: ['cumbia'] }),
  fromStyle('Tango', 'tango', 'tango', { q: 'tango', tags: ['tango'] }, { countries: ['AR', 'UY'] }),
  fromStyle('Flamenco', 'flamenco', 'flamenco', { q: 'flamenco', tags: ['flamenco'] }, { countries: ['ES'] }),
  fromStyle('Afrobeat', 'afrobeat', 'afrobeat', { q: 'afrobeat', tags: ['afrobeat'] }),
  fromStyle('Ambient', 'ambient|ambiental', 'ambient', { q: 'ambient', tags: ['ambient'] }),
  fromStyle('Indie', 'indie', 'indie', { q: 'indie', tags: ['indie'] }),
  fromStyle('New wave', 'new wave|nueva ola', 'new wave', { q: 'new wave', tags: ['new wave'] }),
  fromStyle('Noise', 'noise|noize', 'noise', { q: 'noise', tags: ['noise'] }),
  fromStyle('Gospel / espiritual', 'gospel|espirituales', 'gospel', { q: 'gospel', tags: ['gospel'] }),
  fromStyle('Dub', 'dub', 'dub', { q: 'dub', tags: ['dub'] }),
  fromStyle('Trap', 'trap', 'trap', { q: 'trap', tags: ['trap'] }),
  // Modificadores: acompañan a un estilo ("cumbia psicodélica"); si van solos son el estilo.
  fromStyle('Psicodelia', 'psicodeli[ac][oa]?|psicodelia|psychedelic|psych', 'psychedelic', { q: 'psicodelia', tags: ['psychedelic'] }, { mod: true, modQ: 'psych' }),
  fromStyle('Experimental', 'experimental', 'experimental', { q: 'experimental', tags: ['experimental'] }, { mod: true, modQ: 'experimental' }),
  genre('Acústico', 'acustic[oa]|acoustic', 'acústico', 'acoustic', ['acoustic'], { mod: true, modQ: 'acústico' }),
  // Estilos propios (fuera de STYLES)
  genre('Canciones de cuna', 'canciones? de cuna|nanas?|arrullos?|lullab(?:y|ie)', 'canciones de cuna', 'lullaby', ['lullaby']),
  genre('Bolero', 'bolero', 'bolero', 'bolero', ['bolero']),
  genre('Trova', 'nueva trova|trova', 'trova', 'trova', ['trova'], { countries: ['CU'] }),
  genre('Rumba', 'rumba', 'rumba', 'rumba', ['rumba']),
  genre('Samba', 'samba', 'samba', 'samba', ['samba'], { countries: ['BR'] }),
  genre('MPB', 'mpb', 'mpb', 'mpb', ['mpb'], { countries: ['BR'] }),
  genre('Tropicália', 'tropicalia|tropicalismo', 'tropicália', 'tropicalia', ['tropicália', 'tropicalismo'], { countries: ['BR'] }),
  genre('Forró', 'forro', 'forró', 'forro', ['forró'], { countries: ['BR'] }),
  genre('Música andina', 'musica andina|andin[oa]|andean', 'música andina', 'andean music', ['andean'], { countries: ['BO', 'PE', 'EC'] }),
  genre('Huayno', 'huayno|huaino', 'huayno', 'huayno', ['huayno'], { countries: ['PE', 'BO'] }),
  genre('Chicha', 'chicha', 'chicha', 'chicha', ['chicha', 'cumbia'], { countries: ['PE'] }),
  genre('Cueca', 'cueca', 'cueca', 'cueca', ['cueca'], { countries: ['CL'] }),
  genre('Nueva canción', 'nueva cancion', 'nueva canción', 'nueva cancion', ['nueva canción']),
  genre('Cantautor', 'cantautor(?:a)?|singer.?songwriter', 'cantautor', 'singer-songwriter', ['singer-songwriter']),
  genre('Ranchera / mariachi', 'ranchera|mariachi', 'ranchera mariachi', 'mariachi', ['ranchera', 'mariachi'], { countries: ['MX'] }),
  genre('Bachata', 'bachata', 'bachata', 'bachata', ['bachata'], { countries: ['DO'] }),
  genre('Merengue', 'merengue', 'merengue', 'merengue', ['merengue'], { countries: ['DO'] }),
  genre('Vallenato', 'vallenato', 'vallenato', 'vallenato', ['vallenato'], { countries: ['CO'] }),
  genre('Joropo', 'joropo', 'joropo', 'joropo', ['joropo'], { countries: ['VE', 'CO'] }),
  genre('Candombe', 'candombe', 'candombe', 'candombe', ['candombe'], { countries: ['UY'] }),
  genre('Chamamé', 'chamame', 'chamamé', 'chamame', ['chamamé'], { countries: ['AR', 'PY'] }),
  genre('Fado', 'fado', 'fado', 'fado', ['fado'], { countries: ['PT'] }),
  genre('Rebético', 'rebetiko|rebetika', 'rebetiko', 'rebetiko', ['rebetiko'], { countries: ['GR'] }),
  genre('Klezmer', 'klezmer', 'klezmer', 'klezmer', ['klezmer']),
  genre('Highlife', 'highlife', 'highlife', 'highlife', ['highlife'], { countries: ['GH', 'NG'] }),
  genre('Mbalax', 'mbalax', 'mbalax', 'mbalax', ['mbalax'], { countries: ['SN'] }),
  genre('Raï', 'rai', 'raï', 'rai', ['rai'], { countries: ['DZ'] }),
  genre('Gnawa', 'gnawa', 'gnawa', 'gnawa', ['gnawa'], { countries: ['MA'] }),
  genre('Enka', 'enka', 'enka', 'enka', ['enka'], { countries: ['JP'] }),
  genre('Canto difónico', 'canto difonico|canto de garganta|throat singing|khoomei|overtone singing', 'canto difónico', 'throat singing', ['throat singing'], { countries: ['MN'] }),
  genre('Lo-fi', 'lo ?-?fi', 'lo-fi', 'lo-fi', ['lo-fi']),
  genre('Drone', 'drone', 'drone', 'drone', ['drone']),
  genre('New age', 'new age', 'new age', 'new age', ['new age']),
  genre('Drum and bass', 'drum ?(?:and|n|&) ?bass|dnb', 'drum and bass', 'drum and bass', ['drum and bass']),
  genre('Grunge', 'grunge', 'grunge', 'grunge', ['grunge']),
  genre('Country', 'musica country|country music|country rock|outlaw country', 'country', 'country', ['country']),
];

/** Combinaciones estilo + país con un nombre propio (ayudan a encontrar la escena correcta). */
const COMBOS: Array<{ tag: string; country: string; queries: string[]; tags: string[] }> = [
  { tag: 'jazz', country: 'ET', queries: ['ethio jazz', 'éthiopiques'], tags: ['ethio-jazz'] },
  { tag: 'cumbia', country: 'PE', queries: ['chicha peruana', 'cumbia amazónica'], tags: ['chicha'] },
  { tag: 'rock', country: 'AR', queries: ['rock nacional argentino'], tags: ['rock nacional'] },
  { tag: 'rock', country: 'CL', queries: ['rock chileno'], tags: [] },
  { tag: 'rock', country: 'BR', queries: ['rock brasileiro'], tags: [] },
  { tag: 'funk', country: 'BR', queries: ['baile funk', 'funk carioca'], tags: ['baile funk'] },
  { tag: 'reggae', country: 'JM', queries: ['roots reggae jamaica'], tags: [] },
  { tag: 'hip hop', country: 'JP', queries: ['japanese hip hop'], tags: [] },
];

// ───────────────────────── países: gentilicios, nombres e idiomas ─────────────────────────

/**
 * Gentilicios (regex sobre texto normalizado, sin tildes; el plural -s/-es se añade solo).
 * Varios países se separan con coma. Incluye formas en inglés.
 */
const DEMONYMS: Array<[string, string]> = [
  // Sudamérica
  ['AR', 'argentin[oa]|argentinian|argentine'],
  ['BO', 'bolivian[oa]?'],
  ['BR', 'brasilen[oa]|brasiler[oa]|brasileir[oa]|brazilian'],
  ['CL', 'chilen[oa]|chilean'],
  ['CO', 'colombian[oa]?'],
  ['EC', 'ecuatorian[oa]|ecuadorian'],
  ['PY', 'paraguay[oa]|paraguayan'],
  ['PE', 'peruan[oa]|peruvian'],
  ['UY', 'uruguay[oa]|uruguayan'],
  ['VE', 'venezolan[oa]|venezuelan'],
  // Norte, Centroamérica y Caribe
  ['CU', 'cuban[oa]?'],
  ['DO', 'dominican[oa]?'],
  ['HT', 'haitian[oa]?'],
  ['JM', 'jamaiquin[oa]|jamaican[oa]?'],
  ['MX', 'mexican[oa]?'],
  ['PR', 'puertorriquen[oa]|boricua|puerto ?rican'],
  ['PA', 'panamen[oa]|panamanian'],
  ['GT', 'guatemaltec[oa]|guatemalan'],
  ['HN', 'honduren[oa]|honduran'],
  ['SV', 'salvadoren[oa]|salvadoran'],
  ['NI', 'nicaraguense|nicaraguan'],
  ['CR', 'costarricense|costa ?rican[oa]?'],
  ['TT', 'trinitense|trinidadian|trinitari[oa]'],
  ['US', 'estadounidense|norteamerican[oa]|gringo|yanqui'],
  ['CA', 'canadiense|canadian|quebequense|quebeques(?:a)?|quebecois'],
  // Europa
  ['ES', 'espanol(?:a)?|spanish|andaluz(?:a)?|catalan(?:a)?|vasc[oa]|basque|galleg[oa]|canari[oa]'],
  ['PT', 'portugues(?:a)?|portuguese'],
  ['FR', 'frances(?:a)?|french|breton(?:a)?|cors[oa]|corsican'],
  ['IT', 'italian[oa]?|napolitan[oa]|sicilian[oa]|sard[oa]'],
  ['DE', 'aleman(?:a)?|german'],
  ['GB', 'britanic[oa]|ingles(?:a)?|english|british|escoces(?:a)?|scottish|gales(?:a)?|welsh|norirlandes(?:a)?|northern irish'],
  ['IE', 'irlandes(?:a)?|irish'],
  ['NL', 'holandes(?:a)?|neerlandes(?:a)?|dutch'],
  ['BE', 'belga|belgian'],
  ['CH', 'suiz[oa]|swiss'],
  ['AT', 'austriac[oa]|austrian'],
  ['SE', 'suec[oa]|swedish'],
  ['NO', 'norueg[oa]|norwegian'],
  ['DK', 'danes(?:a)?|danish'],
  ['FI', 'finlandes(?:a)?|finnish'],
  ['IS', 'islandes(?:a)?|icelandic'],
  ['PL', 'polac[oa]'],
  ['CZ', 'chec[oa]|czech'],
  ['HU', 'hungar[oa]|hungarian'],
  ['RO', 'ruman[oa]|romanian'],
  ['BG', 'bulgar[oa]|bulgarian'],
  ['RS', 'serbi[oa]|serbian'],
  ['HR', 'croata|croatian'],
  ['GR', 'grieg[oa]|greek'],
  ['TR', 'turc[oa]|turkish'],
  ['RU', 'rus[oa]|russian|sovietic[oa]'],
  ['UA', 'ucranian[oa]|ukrainian'],
  ['GE', 'georgian[oa]'],
  ['AM', 'armeni[oa]|armenian'],
  ['AZ', 'azerbaiyan[oa]|azeri|azerbaijani'],
  // Oriente Medio y Norte de África
  ['IL', 'israeli'],
  ['LB', 'libanes(?:a)?|lebanese'],
  ['SY', 'siri[oa]|syrian'],
  ['IQ', 'iraqui|iraki|iraqi'],
  ['IR', 'irani|persa|persian|iranian'],
  ['SA', 'saudi|saudita'],
  ['EG', 'egipci[oa]|egyptian'],
  ['MA', 'marroqui|moroccan'],
  ['DZ', 'argelin[oa]|algerian'],
  ['TN', 'tunecin[oa]|tunisian'],
  ['LY', 'libi[oa]|libyan'],
  // África subsahariana
  ['ET', 'etiope|etiopi[oa]|ethiopian|abisini[oa]'],
  ['NG', 'nigerian[oa]?'],
  ['NE', 'nigerin[oa]|nigerien'],
  ['GH', 'ghanes(?:a)?|ghanaian'],
  ['SN', 'senegales(?:a)?|senegalese'],
  ['ML', 'maliense|malian'],
  ['ML,NE', 'tuareg'],
  ['CD', 'congolen[oa]|congolese'],
  ['KE', 'kenian[oa]|kenyan'],
  ['TZ', 'tanzan[oa]|tanzanian'],
  ['ZA', 'sudafrican[oa]|south african'],
  ['ZW', 'zimbabuen[oa]|zimbabwean'],
  ['MZ', 'mozambiquen[oa]|mozambican'],
  ['AO', 'angolen[oa]|angolan'],
  ['CV', 'caboverdian[oa]|cabo ?verdian[oa]|capeverdean'],
  ['SD', 'sudanes(?:a)?|sudanese'],
  ['SO', 'somali'],
  ['UG', 'ugandes(?:a)?|ugandan'],
  ['CM', 'camerunes(?:a)?|cameroonian'],
  ['GN', 'guinean[oa]?'],
  ['CI', 'marfilen[oa]|ivorian'],
  ['MG', 'malgache|malagasy'],
  // Asia y Oceanía
  ['IN', 'indi[oa]|hindu|indian'],
  ['PK', 'pakistani|paquistani'],
  ['BD', 'bangladesi|bangladeshi'],
  ['LK', 'cingales(?:a)?|sri ?lankan'],
  ['NP', 'nepali|nepales(?:a)?|nepalese'],
  ['JP', 'japones(?:a)?|japanese|nipon(?:a)?|nippon'],
  ['KR', 'coreano|coreana|korean|surcorean[oa]'],
  ['KP', 'norcorean[oa]|north korean'],
  ['CN', 'chin[oa]|chinese'],
  ['TW', 'taiwanes(?:a)?|taiwanese'],
  ['MN', 'mongol(?:a)?|mongolian'],
  ['TH', 'tailandes(?:a)?|thai'],
  ['VN', 'vietnamit[ae]|vietnamese'],
  ['ID', 'indonesi[oa]|indonesian|javanes(?:a)?|balines(?:a)?'],
  ['PH', 'filipin[oa]'],
  ['MY', 'malay[oa]|malasi[oa]|malaysian'],
  ['KH', 'camboyan[oa]|cambodian|khmer'],
  ['MM', 'birman[oa]|burmese'],
  ['KZ', 'kazaj[oa]|kazakh'],
  ['UZ', 'uzbek[oa]?'],
  ['AF', 'afgan[oa]|afghan'],
  ['AU', 'australian[oa]?|aussie'],
  ['NZ', 'neozelandes(?:a)?|maori|kiwi'],
  ['US', 'hawaian[oa]|hawaiian'],
  ['CL', 'pascuense|chilot[ea]'],
  ['JP', 'okinawense|okinawan'],
  ['ID', 'balines(?:a)?|balinese'],
  ['RU', 'tuvan[oa]?|tuvin[oa]'],
  ['CA', 'inuit'],
  ['TR,IQ,IR', 'kurd[oa]|kurdish'],
  ['PS', 'palestin[oa]|palestinian'],
];

/** Nombres alternativos (normalizados) que COUNTRIES no trae o que son ambiguos. */
const NAME_ALIASES: Array<[string, string[]]> = [
  ['US', ['eeuu', 'ee uu', 'usa', 'estados unidos']],
  ['GB', ['uk', 'reino unido', 'inglaterra', 'england', 'escocia', 'scotland', 'gales', 'wales', 'gran bretana', 'great britain', 'irlanda del norte', 'northern ireland']],
  ['ES', ['pais vasco', 'euskadi', 'euskal herria', 'basque country', 'cataluna', 'catalunya', 'catalonia', 'galicia', 'andalucia', 'andalusia', 'canarias', 'islas canarias']],
  ['FR', ['bretana', 'bretagne', 'brittany', 'corcega', 'corsica']],
  ['IT', ['sicilia', 'sicily', 'cerdena', 'sardinia', 'sardegna', 'napoles', 'napoli', 'naples']],
  ['US', ['hawai', 'hawaii']],
  ['CL', ['rapa nui', 'rapanui', 'isla de pascua', 'easter island', 'chiloe']],
  ['JP', ['okinawa']],
  ['TZ', ['zanzibar']],
  ['ID', ['bali']],
  ['PT', ['azores', 'acores', 'madeira']],
  ['CA', ['quebec']],
  ['KR', ['corea', 'korea']],
  ['NL', ['holanda']],
  ['CZ', ['republica checa', 'chequia', 'czech republic', 'czechia']],
  ['TR', ['turkey', 'turquia']],
  ['CI', ['costa de marfil', 'ivory coast']],
  ['IR', ['persia']],
  ['MM', ['birmania']],
  ['CD', ['republica democratica del congo', 'rd congo', 'dr congo', 'congo kinshasa']],
  ['CG', ['republica del congo', 'congo brazzaville']],
  ['CD,CG', ['congo']],
  ['CV', ['cabo verde']],
  ['CN', ['tibet']],
  ['TT', ['trinidad', 'trinidad y tobago']],
  ['BA', ['bosnia']],
  ['MK', ['macedonia']],
  ['RU', ['siberia', 'tuva']],
];

/** Nombres de COUNTRIES que chocan con palabras comunes y se ignoran. */
const COMMON_WORD_NAMES = new Set(['granada', 'jersey', 'man', 'guam', 'reunion', 'cocos', 'cook']);

/** Mapa nombre normalizado → códigos, y su regex única (más largos primero). */
const NAME_MAP = new Map<string, string[]>();
function addName(name: string, codes: string[]): void {
  const key = normalize(name.replace(/\([^)]*\)/g, ''));
  // «uk» cuenta; las siglas de una letra no.
  if (key.length < 2 || COMMON_WORD_NAMES.has(key) || NAME_MAP.has(key)) return;
  NAME_MAP.set(key, codes);
}
// Los alias manuales van primero para ganar a los nombres genéricos de COUNTRIES (p. ej. "congo").
for (const [codes, names] of NAME_ALIASES) for (const n of names) addName(n, codes.split(','));
for (const c of COUNTRIES) {
  if (c.code === 'AQ') continue;
  addName(c.name, [c.code]);
  addName(c.nameEn, [c.code]);
}
const NAME_RE = new RegExp(
  `(?<![a-z0-9])(${[...NAME_MAP.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![a-z0-9])`,
  'g',
);

const DEMONYM_RES = DEMONYMS.map(([codes, pattern]) => ({ codes: codes.split(','), re: rx(pattern) }));

interface Language {
  /** Nombre para la query en español ("en quechua"). */
  name: string;
  /** Adjetivo en inglés ("Quechua"). */
  en: string;
  re: RegExp;
  countries: string[];
}

const lang = (name: string, en: string, pattern: string, countries: string[]): Language => ({
  name,
  en,
  re: new RegExp(`(?<![a-z0-9])(?:en|in)\\s+(?:(?:el|la|idioma|lengua|the|language)\\s+)*(?:${pattern})(?![a-z0-9])`, 'g'),
  countries,
});

/** "en <idioma>": países donde se habla y cómo nombrarlo en las queries. */
const LANGUAGES: Language[] = [
  lang('quechua', 'Quechua', 'quechua|runasimi', ['PE', 'BO', 'EC']),
  lang('aymara', 'Aymara', 'aymara', ['BO', 'PE']),
  lang('guaraní', 'Guarani', 'guarani', ['PY']),
  lang('mapudungun', 'Mapuche', 'mapudungun|mapuche', ['CL', 'AR']),
  lang('náhuatl', 'Nahuatl', 'nahuatl', ['MX']),
  lang('maya', 'Maya', 'maya', ['GT', 'MX']),
  lang('criollo haitiano', 'Haitian Creole', 'criollo haitiano|creole', ['HT']),
  lang('árabe', 'Arabic', 'arabe|arabic', ['EG', 'LB', 'SY', 'MA']),
  lang('japonés', 'Japanese', 'japones|japanese', ['JP']),
  lang('coreano', 'Korean', 'coreano|korean', ['KR']),
  lang('chino', 'Chinese', 'chino|mandarin|cantones|chinese', ['CN']),
  lang('vietnamita', 'Vietnamese', 'vietnamita|vietnamese', ['VN']),
  lang('tailandés', 'Thai', 'tailandes|thai', ['TH']),
  lang('indonesio', 'Indonesian', 'indonesio|indonesian|javanes', ['ID']),
  lang('mongol', 'Mongolian', 'mongol|mongolian', ['MN']),
  lang('hindi', 'Hindi', 'hindi', ['IN']),
  lang('tamil', 'Tamil', 'tamil', ['IN']),
  lang('bengalí', 'Bengali', 'bengali|bengal', ['BD', 'IN']),
  lang('urdu', 'Urdu', 'urdu', ['PK']),
  lang('persa', 'Persian', 'persa|farsi|persian', ['IR']),
  lang('turco', 'Turkish', 'turco|turkish', ['TR']),
  lang('kurdo', 'Kurdish', 'kurdo|kurdish', ['TR', 'IQ', 'IR']),
  lang('hebreo', 'Hebrew', 'hebreo|hebrew', ['IL']),
  lang('griego', 'Greek', 'griego|greek', ['GR']),
  lang('ruso', 'Russian', 'ruso|russian', ['RU']),
  lang('ucraniano', 'Ukrainian', 'ucraniano|ukrainian', ['UA']),
  lang('euskera', 'Basque', 'euskera|vasco|basque', ['ES']),
  lang('catalán', 'Catalan', 'catalan|catalan', ['ES']),
  lang('gallego', 'Galician', 'gallego|galician', ['ES']),
  lang('sardo', 'Sardinian', 'sardo|sardinian', ['IT']),
  lang('italiano', 'Italian', 'italiano|italian', ['IT']),
  lang('francés', 'French', 'frances|french', ['FR']),
  lang('alemán', 'German', 'aleman|german', ['DE']),
  lang('portugués', 'Portuguese', 'portugues|portuguese', ['BR', 'PT']),
  lang('irlandés', 'Irish', 'irlandes|gaelico|irish', ['IE']),
  lang('islandés', 'Icelandic', 'islandes|icelandic', ['IS']),
  lang('sueco', 'Swedish', 'sueco|swedish', ['SE']),
  lang('noruego', 'Norwegian', 'noruego|norwegian', ['NO']),
  lang('danés', 'Danish', 'danes|danish', ['DK']),
  lang('finlandés', 'Finnish', 'finlandes|finnish', ['FI']),
  lang('polaco', 'Polish', 'polaco', ['PL']),
  lang('checo', 'Czech', 'checo|czech', ['CZ']),
  lang('húngaro', 'Hungarian', 'hungaro|hungarian', ['HU']),
  lang('rumano', 'Romanian', 'rumano|romanian', ['RO']),
  lang('serbio', 'Serbian', 'serbio|serbian', ['RS']),
  lang('georgiano', 'Georgian', 'georgiano|georgian', ['GE']),
  lang('armenio', 'Armenian', 'armenio|armenian', ['AM']),
  lang('wolof', 'Wolof', 'wolof', ['SN']),
  lang('yoruba', 'Yoruba', 'yoruba', ['NG']),
  lang('hausa', 'Hausa', 'hausa', ['NG', 'NE']),
  lang('bambara', 'Bambara', 'bambara', ['ML']),
  lang('lingala', 'Lingala', 'lingala', ['CD']),
  lang('swahili', 'Swahili', 'swahili|suajili', ['TZ', 'KE']),
  lang('amárico', 'Amharic', 'amarico|amharic', ['ET']),
  lang('tigriña', 'Tigrinya', 'tigrinya|tigrina', ['ER', 'ET']),
  lang('somalí', 'Somali', 'somali', ['SO']),
  lang('zulú', 'Zulu', 'zulu', ['ZA']),
  lang('xhosa', 'Xhosa', 'xhosa', ['ZA']),
  lang('maorí', 'Maori', 'maori', ['NZ']),
  // Se consumen para que no cuenten como gentilicio, pero no aportan países ni query.
  lang('inglés', 'English', 'ingles|english', []),
  lang('español', 'Spanish', 'espanol|castellano|spanish', []),
];

// ───────────────────────── décadas ─────────────────────────

const DECADE_WORDS: Array<[string, string]> = [
  ['1950', 'cincuent|fifties'],
  ['1960', 'sesent|sixties'],
  ['1970', 'setent|seventies'],
  ['1980', 'ochent|eighties'],
  ['1990', 'novent|nineties'],
];

/** Convierte "70"/"2000"/"1985" en una década de DECADES, o undefined. */
function toDecade(value: string): string | undefined {
  let year: number;
  if (value.length === 4) year = Number(value);
  else {
    const n = Number(value);
    year = n >= 50 ? 1900 + n : 2000 + n;
  }
  const decade = String(Math.floor(year / 10) * 10);
  return DECADES.includes(decade) ? decade : undefined;
}

function detectDecade(norm: string, used: boolean[]): string | undefined {
  // 1) Año completo o "2000s": "1985" → 1980
  for (const h of scan(norm, /(?<![0-9])(19[5-9]\d|20[0-2]\d)(?![0-9])/g, used)) {
    const d = toDecade(h.text);
    if (d) return d;
  }
  // 2) "70s", "70's", "'80s"
  for (const h of scan(norm, /(?<![0-9a-z])['’]?(\d0)['’]?s(?![a-z0-9])/g, used)) {
    const d = toDecade(h.text.replace(/\D/g, ''));
    if (d) return d;
  }
  // 3) "años 70", "los 80", "de los 90", "década del 60" (00/10/20 solo con "años")
  const prefixed = /(?<![a-z0-9])(?:anos|decada(?: del?| de los)?|(?:de |en )?los)\s+(\d0)(?![0-9a-z])/g;
  for (const h of scan(norm, prefixed, used, false)) {
    const digits = h.text.match(/(\d0)$/)?.[1];
    if (!digits) continue;
    if (Number(digits) < 50 && !h.text.startsWith('anos')) continue;
    const d = toDecade(digits);
    if (d) {
      for (let i = h.start; i < h.end; i++) used[i] = true;
      return d;
    }
  }
  // 4) Palabras: "setentas", "ochentero", "años ochenta", "eighties"
  for (const [decade, stem] of DECADE_WORDS) {
    const suffixed = rx(`(?:${stem})(?:as?|ero|era|eros|eras|oso|osa|osos|osas|ista)?`, false);
    for (const h of scan(norm, suffixed, used, false)) {
      // "ochenta"/"setenta" sueltos son números (cantidades): exigir sufijo de década o "años/los" delante.
      const bare = /(?:enta)$/.test(h.text);
      const before = norm.slice(Math.max(0, h.start - 14), h.start);
      if (bare && !/(anos|los|decada)\s+(?:del?\s+|de los\s+)?$/.test(before)) continue;
      for (let i = h.start; i < h.end; i++) used[i] = true;
      return decade;
    }
  }
  // 5) Los 2000: "dosmilero", "dos mil"
  const dosmil = scan(norm, rx('dos ?mil(?:ero|era|eros|eras|es)?|noughties', false), used);
  if (dosmil.length > 0) return '2000';
  return undefined;
}

// ───────────────────────── ánimo, sensaciones y actividades ─────────────────────────

interface MoodRule {
  id: string;
  /** Etiqueta de respaldo si MOODS no la trae. */
  label: string;
  re: RegExp;
  /** Palabra para añadir a queries (invariable en género) en español e inglés. */
  qEs: string;
  qEn: string;
}

const MOOD_RULES: MoodRule[] = [
  { id: 'raro', label: 'Muy raro', re: rx('(?:menos|poco|no|nada) (?:comercial|conocid[oa]|famos[oa]|popular)(?:es|s)?|rar[oa]|rarezas?|extran[oa]|poco conocid[oa]|desconocid[oa]|underground|under(?!\\s+(?:the|an?|my|your|his|her|its|our|their|this|that|these|those|one|two|three|four|five|ten|me|you|us|him|them|pressure|control|fire|water|cover|attack|arrest|wraps|construction|lock|way|consideration|suspicion|investigation|bridge|stars|rain|sun|moon|sky|glass|snow|ice|siege|age|dog|ground|tone|current|world|\\d))|obscure|rare|weird|hidden gems?|joyas? ocultas?|(?:artista|musico|disco|cosa)s? oscur[oa]'), qEs: 'obscure', qEn: 'obscure' },
  { id: 'calma', label: 'Calma', re: rx('tranquil[oa]|relajante|relajad[oa]|relax|chill|suave|calmad[oa]|calma|calm|mellow|seren[oa]|apacible'), qEs: 'relajante', qEn: 'chill' },
  { id: 'baile', label: 'Para bailar', re: rx('bailable|para bailar|bailar|baile|danceable|groovy|movid[oa]'), qEs: 'bailable', qEn: 'dance' },
  { id: 'intenso', label: 'Intenso', re: rx('intens[oa]|energic[oa]|energia|potente|animad[oa]|upbeat|energetic|powerful|agresiv[oa]|aggressive'), qEs: 'upbeat', qEn: 'energetic' },
  { id: 'oscuro', label: 'Oscuro', re: rx('oscur[oa]|dark|siniestr[oa]|tenebros[oa]|gotic[oa]|sombri[oa]'), qEs: 'oscuro', qEn: 'dark' },
  { id: 'nocturno', label: 'Nocturno', re: rx('nocturn[oa]|de noche|noche|madrugada|medianoche|late night|night'), qEs: 'nocturno', qEn: 'night' },
];

/** Sensación melancólica: no es un id de MOODS, solo chip y palabra de búsqueda ("triste"). */
const FEEL_RE = rx('triste|melancoli(?:a|co|ca)|nostalgi(?:a|co|ca)|lluvia|lluvioso|dia gris|dias grises|sad|rainy|melancholic|despecho');
const FEEL = { label: 'Melancolía', qEs: 'triste', qEn: 'sad melancholic' };

interface GenericStyle {
  q: string;
  qEn: string;
  tags: string[];
}

interface Activity {
  id: string;
  label: string;
  /** Cómo se dice en el resumen. */
  phrase: string;
  re: RegExp;
  mood?: string;
  /** Estilos que se usan SOLO si el usuario no pidió un estilo explícito. */
  styles: GenericStyle[];
}

const gs = (q: string, qEn: string, tags: string[]): GenericStyle => ({ q, qEn, tags });

const ACTIVITIES: Activity[] = [
  {
    id: 'aseo', label: 'Aseo', phrase: 'para hacer aseo', mood: 'baile',
    re: rx('aseo|limpiar|limpieza|limpiando|ordenar|quehaceres|tareas del hogar|cleaning|chores|housework'),
    styles: [gs('funk upbeat', 'upbeat funk', ['funk']), gs('disco', 'disco', ['disco']), gs('cumbia bailable', 'cumbia', ['cumbia']), gs('soul upbeat', 'upbeat soul', ['soul'])],
  },
  {
    id: 'estudiar', label: 'Estudiar', phrase: 'para estudiar', mood: 'calma',
    re: rx('estudiar|estudiando|concentrar(?:me|se)?|concentracion|leer|lectura|study|studying|focus|reading|homework'),
    styles: [gs('ambient', 'ambient', ['ambient']), gs('jazz instrumental', 'instrumental jazz', ['jazz']), gs('lo-fi', 'lo-fi', ['lo-fi']), gs('piano instrumental', 'solo piano', ['piano'])],
  },
  {
    id: 'trabajar', label: 'Trabajar', phrase: 'para trabajar', mood: 'calma',
    re: rx('trabajar|trabajando|trabajo|oficina|teletrabajo|programar|programando|working(?! ?out)'),
    styles: [gs('ambient', 'ambient', ['ambient']), gs('jazz instrumental', 'instrumental jazz', ['jazz']), gs('lo-fi', 'lo-fi', ['lo-fi']), gs('electrónica instrumental', 'instrumental electronic', ['electronic'])],
  },
  {
    id: 'dormir', label: 'Dormir', phrase: 'para dormir', mood: 'calma',
    re: rx('dormir|durmiendo|descansar|siesta|insomnio|conciliar el sueno|sleep|sleeping|bedtime'),
    styles: [gs('ambient', 'ambient', ['ambient']), gs('canciones de cuna', 'lullaby', ['lullaby']), gs('drone suave', 'soft drone', ['drone']), gs('piano suave', 'soft piano', ['piano'])],
  },
  {
    id: 'correr', label: 'Correr', phrase: 'para entrenar', mood: 'intenso',
    re: rx('correr|trotar|running|jogging|work(?:ing)? ?out|gimnasio|gym|entrenar|entrenamiento|ejercicio|workout|crossfit|cardio'),
    styles: [gs('electrónica enérgica', 'energetic electronic', ['electronic']), gs('rock enérgico', 'energetic rock', ['rock']), gs('hip hop', 'workout hip hop', ['hip hop']), gs('drum and bass', 'drum and bass', ['drum and bass'])],
  },
  {
    id: 'cocinar', label: 'Cocinar', phrase: 'para cocinar',
    re: rx('cocinar|cocinando|cocina|cooking|hornear'),
    styles: [gs('bossa nova', 'bossa nova', ['bossa nova']), gs('jazz', 'jazz', ['jazz']), gs('soul', 'soul', ['soul']), gs('samba', 'samba', ['samba'])],
  },
  {
    id: 'cena', label: 'Cena', phrase: 'para una cena',
    re: rx('cena|cenar|sobremesa|almuerzo|dinner|brunch'),
    styles: [gs('bossa nova', 'bossa nova', ['bossa nova']), gs('jazz', 'jazz', ['jazz']), gs('soul', 'soul', ['soul']), gs('boleros', 'bolero', ['bolero'])],
  },
  {
    id: 'fiesta', label: 'Fiesta', phrase: 'para una fiesta', mood: 'baile',
    re: rx('fiesta|carrete|carretear|previa|party|asado|cumpleanos'),
    styles: [gs('cumbia bailable', 'cumbia', ['cumbia']), gs('reggaeton', 'reggaeton', ['reggaeton']), gs('salsa', 'salsa', ['salsa']), gs('disco', 'disco', ['disco']), gs('house', 'house', ['house'])],
  },
  {
    id: 'manejar', label: 'Manejar', phrase: 'para manejar',
    re: rx('manejar|manejando|conducir|conduciendo|carretera|road ?trip|viaje en auto|viaje en carro|viaje largo|driving'),
    styles: [gs('rock upbeat', 'upbeat rock', ['rock']), gs('indie upbeat', 'upbeat indie', ['indie']), gs('krautrock motorik', 'motorik krautrock', ['krautrock']), gs('new wave', 'new wave', ['new wave'])],
  },
  {
    id: 'meditar', label: 'Meditar', phrase: 'para meditar', mood: 'calma',
    re: rx('meditar|meditacion|meditando|yoga|mindfulness|meditation'),
    styles: [gs('ambient', 'ambient', ['ambient']), gs('drone', 'drone', ['drone']), gs('new age', 'new age', ['new age']), gs('música para meditar instrumental', 'meditation instrumental', ['ambient'])],
  },
];

/** Estilos genéricos por ánimo, solo si no hay estilo ni actividad. */
const MOOD_STYLES: Record<string, GenericStyle[]> = {
  calma: [gs('ambient', 'ambient', ['ambient']), gs('folk suave', 'soft folk', ['folk']), gs('jazz tranquilo', 'mellow jazz', ['jazz'])],
  baile: [gs('cumbia bailable', 'cumbia', ['cumbia']), gs('disco', 'disco', ['disco']), gs('funk', 'funk', ['funk'])],
  intenso: [gs('punk', 'punk', ['punk']), gs('metal', 'metal', ['metal'])],
  oscuro: [gs('darkwave', 'darkwave', ['darkwave']), gs('post punk', 'post-punk', ['post-punk'])],
  nocturno: [gs('jazz nocturno', 'late night jazz', ['jazz']), gs('ambient', 'ambient', ['ambient'])],
};

// ───────────────────────── negaciones ─────────────────────────

/** Palabras de voz/letra: "sin voz" ⇒ instrumental. */
const VOCAL_RE = /^(?:voz|voces|cantante|cantantes|letra|letras|vocal|vocales|vocals|vocalist|lyrics|cantar|canto|singing|singer|palabras)$/;
/** Otras palabras frecuentes tras "sin" que no son instrumentos. */
const AVOID_WORDS: Record<string, string[]> = {
  coros: ['choir', 'coro', 'coros'],
  coro: ['choir', 'coro', 'coros'],
  percusion: ['percussion', 'percusión', 'percusion'],
  ruido: ['noise', 'ruido'],
  bajo: ['bass', 'contrabajo'],
  autotune: ['autotune', 'auto-tune'],
  remix: ['remix'],
  covers: ['cover'],
  cover: ['cover'],
  electronica: ['electronic', 'electrónica'],
};
/** Lo que delata en un título al sonido que no se quiere. «Bajo» no: «Bajo la lluvia» no habla del instrumento. */
const SOUND_TITLES: Record<SoundId, string[]> = {
  guitar: ['guitar', 'guitarra'], bass: ['bass', 'contrabajo'], drums: ['drums', 'drum', 'batería', 'bateria', 'percussion', 'percusión', 'percusion'], keyboard: ['piano', 'keyboard', 'organ', 'órgano'],
  synth: ['synth', 'synthesizer', 'sintetizador'], sax: ['saxophone', 'sax', 'saxofón', 'saxo'], brass: ['trumpet', 'trompeta', 'trombone', 'trombón'], strings: ['violin', 'violín', 'cello', 'strings'],
  accordion: ['accordion', 'acordeón'], flute: ['flute', 'flauta'], voice: ['vocal', 'lyrics', 'letra'],
};
const NEG_STOP = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'ningun', 'ninguna', 'de', 'del', 'any', 'the', 'a', 'mucho', 'mucha', 'muchos', 'muchas', 'demasiado', 'tanto', 'tantos', 'tantas', 'nada',
  // «no quiero reggaetón», «que no tenga guitarras»: el verbo no corta la negación.
  'quiero', 'queremos', 'quiere', 'want', 'tenga', 'tengan', 'lleve', 'lleven', 'sea', 'sean', 'use', 'usen', 'haya',
]);
const NEG_CONNECT = new Set(['y', 'ni', 'e', 'o', 'and', 'or', ',']);
const NEG_END = new Set(['con', 'para', 'en', 'mientras', 'que', 'pero', 'como', 'sino', 'by', 'with', 'for', 'while', 'but']);
const NOT_A_THING = new Set(['tan', 'muy', 'de', 'del', 'por', 'en', 'comercial', 'comerciales', 'conocido', 'conocida', 'conocidos', 'conocidas', 'famoso', 'famosa', 'famosos', 'famosas', 'popular', 'populares']);
const SPANISH_SINGULAR = (w: string): string => (w.endsWith('es') && w.length > 4 ? w.slice(0, -2) : w.endsWith('s') && w.length > 3 ? w.slice(0, -1) : w);

interface Negation {
  avoid: string[];
  /** Palabras tal como las dijo el usuario (para el resumen). */
  words: string[];
  vocal: boolean;
}

function resolveNegated(word: string, strict: boolean): { avoid: string[]; vocal: boolean } | undefined {
  if (VOCAL_RE.test(word)) return { avoid: ['vocal', 'lyrics', 'letra'], vocal: true };
  const forms = uniq([word, SPANISH_SINGULAR(word)]);
  for (const f of forms) {
    const known = AVOID_WORDS[f];
    if (known) return { avoid: known, vocal: false };
    const ins = INSTRUMENTS.find((i) => i.full.test(f) || i.full.test(word));
    if (ins) return { avoid: ins.avoid, vocal: false };
    const g = GENRES.find((x) => {
      x.re.lastIndex = 0;
      const m = x.re.exec(f);
      return !x.mod && m !== null && m[0] === f;
    });
    if (g) return { avoid: uniq([normalize(g.qEn), normalize(g.q)]), vocal: false };
  }
  // Con "no" solo aceptamos cosas conocidas; con "sin"/"without" cualquier palabra sustantiva.
  if (strict || word.length < 4 || NEG_STOP.has(word)) return undefined;
  return { avoid: uniq([word, SPANISH_SINGULAR(word)]), vocal: false };
}

function parseNegations(norm: string, used: boolean[]): Negation {
  const result: Negation = { avoid: [], words: [], vocal: false };
  const tokenRe = /[a-z0-9]+|,/g;
  const tokens: Hit[] = [];
  for (let m = tokenRe.exec(norm); m; m = tokenRe.exec(norm)) tokens.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const next = tokens[i + 1];
    let strict: boolean;
    let from: number;
    if (t.text === 'sin' || t.text === 'without') {
      strict = false;
      from = i + 1;
    } else if (t.text === 'no') {
      // «Que no sea villera»: lo que sigue es lo que no se quiere, se conozca o no.
      const being = next?.text === 'sea' || next?.text === 'sean';
      strict = !being || NOT_A_THING.has(tokens[i + 2]?.text ?? '');
      from = i + 1;
    } else if (['menos', 'excepto', 'salvo', 'except'].includes(t.text)) {
      strict = true;
      from = i + 1;
    } else if (t.text === 'nada' && next?.text === 'de') {
      strict = false;
      from = i + 2;
    } else continue;
    let consumedEnd = t.end;
    let expectItem = true;
    let found = false;
    for (let j = from; j < tokens.length; j++) {
      const w = tokens[j].text;
      if (expectItem) {
        if (NEG_STOP.has(w)) {
          consumedEnd = tokens[j].end;
          continue;
        }
        if (NEG_END.has(w) || NEG_CONNECT.has(w)) break;
        // «Que no sea bossa nova», «sin nueva ola»: un estilo de varias palabras se quita entero.
        const style = i === 0 && t.text === 'sin' ? undefined : [3, 2].map((size) => tokens.slice(j, j + size)).find((group) => group.length > 1 && !group.some((x) => NEG_CONNECT.has(x.text)) && genreId(group.map((x) => x.text).join(' ')));
        if (style) {
          const name = style.map((x) => x.text).join(' ');
          result.avoid.push(name, normalize(genreLabel(genreId(name)!) ?? name));
          result.words.push(name);
          j += style.length - 1;
          consumedEnd = tokens[j].end;
          found = true;
          expectItem = false;
          continue;
        }
        // «Sin Bandera», «Sin Dios»: si no hay nada delante, no se quita nada de ninguna parte. Es un nombre.
        const r = resolveNegated(w, strict || (i === 0 && t.text === 'sin'));
        if (!r) break;
        result.avoid.push(...r.avoid);
        result.words.push(w);
        if (r.vocal) result.vocal = true;
        consumedEnd = tokens[j].end;
        found = true;
        expectItem = false;
        if (strict && t.text === 'no') break; // "no X": solo una palabra
      } else {
        if (NEG_CONNECT.has(w)) {
          expectItem = true;
          continue;
        }
        break;
      }
    }
    if (found) for (let k = t.start; k < consumedEnd; k++) used[k] = true;
  }
  result.avoid = uniq(result.avoid.map((a) => a.toLowerCase()));
  return result;
}

const EXCLUDE_ARTIST_RES = [
  /(?<![a-z0-9])(?:que\s+)?no\s+(?:sea(?:n)?\s+)?(?:de|por|interpretad[oa]s?\s+por|cantad[oa]s?\s+por)\s+([a-z0-9\s.'&-]{2,60})/g,
  /(?<![a-z0-9])(?:excepto|salvo|menos|sin\s+(?:canciones|temas|musica)\s+de)\s+([a-z0-9\s.'&-]{2,60})/g,
  /(?<![a-z0-9])(?:not\s+by|excluding|except)\s+([a-z0-9\s.'&-]{2,60})/g,
];

const EXCLUDE_ARTIST_STOP = /\b(?:pero|aunque|sino|que|con|en|para|por|del?|de\s+los|de\s+las|anos?|decada|solo|solamente)\b.*$/;

/** «Salsa sin Marc Anthony»: con mayúsculas, lo que sigue es alguien. */
const WITHOUT_NAME = /(?<=\S\s)(?:sin|without)\s+((?:\p{Lu}[\p{L}\p{N}.'’-]*)(?:\s+(?:(?:de|del|la|las|los|el|y|and|&)\s+)*\p{Lu}[\p{L}\p{N}.'’-]*)*)/gu;

/** Extrae artistas excluidos explícitamente («que no sea de Victor Jara», «sin temas de X», «excepto Y y Z»), y marca su sitio. */
function parseExcludedArtists(norm: string, written: string, used: boolean[]): string[] {
  const out: string[] = [];
  const isThing = (name: string) => NAME_MAP.has(name) || GENRES.some((g) => normalize(g.label) === name || normalize(g.q) === name) || AVOID_WORDS[name] !== undefined || VOCAL_RE.test(name) || INSTRUMENTS.some((i) => i.full.test(name));
  const take = (said: string, start: number) => {
    let at = start;
    for (const piece of said.split(/(\s*,\s*|\s+(?:y|e|ni|and|or)\s+|\s*&\s*)/)) {
      const name = piece.trim();
      // Evita capturar países, estilos o instrumentos («no de chile», «menos cumbia»): solo nombres.
      if (name.length >= 2 && /[a-z0-9]/.test(name) && !/^(?:y|e|ni|and|or)$/.test(name) && !isThing(name)) {
        out.push(name);
        for (let k = at; k < at + piece.length; k++) used[k] = true;
      }
      at += piece.length;
    }
  };
  for (const re of EXCLUDE_ARTIST_RES) {
    re.lastIndex = 0;
    for (let m = re.exec(norm); m; m = re.exec(norm)) {
      const cleaned = m[1].replace(EXCLUDE_ARTIST_STOP, '').trimEnd();
      if (cleaned.trim().length < 2) continue;
      // «Menos comercial», «menos triste»: una cualidad, no alguien.
      if (/^menos\s/.test(m[0]) && /^(?:comercial|conocid|famos|popular|trist|lent|rapid|pesad|intens|oscur|alegr|ruidos|electronic|romantic|repetitiv|obvi)\w*$/.test(cleaned.trim())) continue;
      take(cleaned, m.index + m[0].length - m[1].length);
    }
  }
  if (written.length === norm.length) for (const m of written.matchAll(WITHOUT_NAME)) take(norm.slice(m.index + m[0].length - m[1].length, m.index + m[0].length), m.index + m[0].length - m[1].length);
  return uniq(out);
}

/** «Que no sea en inglés»: se quitan los países donde se canta sobre todo en ese idioma. */
const NOT_IN_RE = /(?<![a-z0-9])(?:(?:,|pero|but)\s*)?(?:(?:que|that)\s+)?(?:no|not|menos|excepto|salvo|except)\s+(?:(?:sean?|esten?|canten?|cantad[oa]s?|sung|is|are)\s+)*(?:en|in)\s+([a-z]+)(?![a-z0-9])/g;
const ENGLISH_LANDS = ['US', 'GB', 'IE', 'CA', 'AU', 'NZ'];
function parseLanguagesOut(norm: string): { codes: string[]; spans: Array<[number, number]> } {
  const codes: string[] = [];
  const spans: Array<[number, number]> = [];
  for (const m of norm.matchAll(NOT_IN_RE)) {
    const l = LANGUAGES.find((x) => scan(`en ${m[1]}`, x.re, []).length > 0);
    if (!l) continue;
    codes.push(...(l.countries.length ? l.countries : l.name === 'inglés' ? ENGLISH_LANDS : []));
    spans.push([m.index, m.index + m[0].length]);
  }
  return { codes, spans };
}

const SEMANTIC_CUE_RE =
  /\b(?:en su letra|en la letra|en sus letras|que digan?|que nombren?|que mencionen?|que hablen?|que traten?|que cuenten?|que conozcas|sin saberlo|de comerciales|de peliculas?|de series?|de telenovelas?|de videojuegos?|parecid[oa]s?\s+a|como cuando|inspirad[oa]s?\s+en|homenaje a|dedicad[oa]s?\s+a|sobre el |sobre la |sobre los |sobre las |lyrics?\s+(?:that|about|mentioning))\b/;

/** Delante de aquello de lo que trata la canción. */
const TOPIC_RE = /\b(?:sobre|acerca de|about|(?:que|which|that)\s+(?:hable|trate|cuente|nombre|mencione|diga|narre|describa)n?(?:\s+(?:de|sobre|a))?|(?:hablan|tratan|cuentan|nombran|mencionan|dicen)(?:\s+(?:de|sobre|a))?|(?:dedicad|inspirad)[oa]s?\s+(?:a|en)|homenaje a|en (?:su|sus|la) letras?)\b/;
const WHO = new Set(['mujeres', 'mujer', 'women', 'woman', 'female', 'femenina', 'femeninas']);
/** «Parecida a X»: una afinidad, no un hecho que conste en una fuente. */
const LIKENESS_RE = /^(?:algo|musica|bandas|grupos|artistas|music|songs|bands|something)\s+(?:como|like|tipo|estilo|onda)\s+(?!cuando|para)(?=[a-z0-9])|\b(?:parecid[oa]s? a|similar(?:es)? a|al estilo de|del estilo de|tipo |onda |similar to|sounds? like|como cuando)\b/;
/** «Como Manu Chao», «tipo Bersuit»: escrito como nombre. «Como la flor» o «Like a Rolling Stone» son canciones. */
const LIKE_NAME = /^(?:(?:como|like)\s+(?=\p{Lu}\S*\s+(?:\S+\s+)?\p{Lu})|(?:tipo|estilo|onda|como|like)\s+(?=\p{Lu}))/u;
/** Une la frase, pero no es una condición: «que se usan en», «aparecen», «salen». */
const LINKING = new Set(['sobre', 'acerca', 'about', 'hablen', 'hablan', 'hable', 'traten', 'tratan', 'cuenten', 'cuentan', 'nombren', 'nombran', 'mencionen', 'mencionan', 'digan', 'dicen', 'letra', 'letras',
  'dedicadas', 'dedicados', 'inspiradas', 'inspirados', 'homenaje', 'aparecen', 'aparezcan', 'salen', 'salgan', 'suenan', 'suenen', 'usadas', 'usados', 'usan', 'usen', 'used', 'featured', 'son', 'sean', 'sea', 'ser', 'fueron',
  'fue', 'han', 'sido', 'se', 'no', 'su', 'sus', 'al', 'less', 'that', 'were', 'was', 'are', 'is', 'an', 'at', 'alguna', 'algun', 'algunas', 'algunos', 'toda', 'todas', 'todos', 'todo', 'mi', 'me', 'te', 'es', 'grabaciones', 'pistas', 'tracks', 'track', 'tema', 'cosas', 'menos', 'salvo', 'excepto', 'sin']);

// ───────────────────────── intérprete ─────────────────────────

/** Lo que suele ir antes: «de países que no son…», «de artistas de cualquier lugar menos…». */
const EXCLUDE_LEAD =
  '(?:(?:,|pero|but)\\s*)?(?:(?:de|en|por|from|by|in)\\s+)?(?:(?:artistas?|musicos?|bandas?|grupos?|gente|cantantes?|interpretes?|artists?|bands?|musicians?)\\s+)?(?:(?:de|del|en|from|in)\\s+)?(?:(?:cualquier|tod[oa]s?|los|las|el|otr[oa]s?|any|all|every|other)\\s+)*(?:(?:paises|pais|lugar(?:es)?|mundo|partes?|sitios?|lados?|countr(?:y|ies)|world)\\s*,?\\s*)?(?:del mundo\\s*,?\\s*)?';
const EXCLUDE_RE = new RegExp(
  `(?<![a-z0-9])${EXCLUDE_LEAD}(?:(?:que|that|which)\\s+)?(?:no\\s+(?:sean?|son|es|vengan?|provengan?|fueran?)|(?:are|is)\\s+not|menos|excepto|salvo|excluyendo|sin\\s+(?:contar|incluir)|fuera\\s+de|aparte\\s+de|no\\s+de|except(?:\\s+(?:for|from))?|excluding|outside(?:\\s+of)?|not\\s+from|but\\s+not)(?![a-z0-9])`,
  'g',
);
/** «Bossa nova de otros países», «hecha por extranjeros»: de cualquiera menos el del estilo. */
const ELSEWHERE_RE =
  /(?<![a-z0-9])(?:(?:hech|tocad|cantad|interpretad)[oa]s?\s+)?(?:de|en|por|from|by|in)\s+(?:(?:artistas?|musicos?|bandas?|grupos?|gente|artists|bands)\s+)?(?:(?:de|en|from|in)\s+)?(?:otros?\s+(?:paises|pais|lugares)|extranjer[oa]s|other\s+countries|foreigners)(?![a-z0-9])/g;
const LIST_SKIP = /(?:[\s,]|(?:y|e|ni|o|u|de|del|la|el|los|las|en|and|or|nor|from|in|the|artistas?|musicos?)(?![a-z0-9]))+/y;
/** Detrás del último país puede seguir la frase; si sigue otra palabra, era un nombre («Perú Negro»). */
const LIST_END = /\s*(?:$|[,.;:)]|(?:con|sin|para|en|que|de|del|desde|entre|pero|y|anos?|mientras|with|for|since|\d))/y;
const AREA_RES = AREAS.map((area) => ({ area, re: new RegExp(`(?<![a-z0-9])(?:${area.pattern})(?![a-z0-9])`, 'g') }));
const sticky = (re: RegExp) => new RegExp(re.source, 'y');
const PLACE_AT: Array<{ re: RegExp; codes: (word: string) => string[] }> = [
  ...AREA_RES.map(({ area, re }) => ({ re: sticky(re), codes: () => area.codes })),
  { re: sticky(NAME_RE), codes: (word) => NAME_MAP.get(word) ?? [] },
  ...DEMONYM_RES.map(({ codes, re }) => ({ re: sticky(re), codes: () => codes })),
];

/** «…que no sean de Chile ni de Perú»: los países de los que no deben ser los artistas. */
function parseExclusions(norm: string): { codes: string[]; spans: Array<[number, number]> } {
  const codes: string[] = [];
  const spans: Array<[number, number]> = [];
  for (const m of norm.matchAll(EXCLUDE_RE)) {
    if (/\bmas o\s*$/.test(norm.slice(0, m.index))) continue;
    let at = m.index + m[0].length;
    let end = 0;
    const found: string[] = [];
    for (;;) {
      LIST_SKIP.lastIndex = at;
      const from = at + (LIST_SKIP.exec(norm)?.[0].length ?? 0);
      const hit = PLACE_AT.map(({ re, codes: of }) => {
        re.lastIndex = from;
        const word = re.exec(norm)?.[0];
        return word ? { word, codes: of(word) } : undefined;
      }).find((h) => h?.codes.length);
      if (!hit) break;
      found.push(...hit.codes);
      at = end = from + hit.word.length;
    }
    LIST_END.lastIndex = end;
    if (!found.length || !LIST_END.test(norm)) continue;
    codes.push(...found);
    spans.push([m.index, end]);
  }
  return { codes: uniq(codes), spans };
}

/** Países que un texto nombra, por su nombre o su gentilicio. */
export const countriesNamed = (text: string): string[] => COUNTRIES.filter((c) => namesCountry(text, [c.code])).map((c) => c.code);

/** ¿Este título nombra alguno de esos países («Cueca chilena», «Cuecas de Chile»)? */
export function namesCountry(text: string, codes: string[]): boolean {
  const norm = normalize(text);
  return DEMONYM_RES.some((d) => d.codes.some((c) => codes.includes(c)) && norm.search(d.re) >= 0) ||
    [...norm.matchAll(NAME_RE)].some((m) => (NAME_MAP.get(m[0]) ?? []).some((c) => codes.includes(c)));
}

const MAX_COUNTRIES = 4;
/** Países que se pueden nombrar uno a uno en la frase. */
const MAX_PLACES = 10;
const MAX_QUERIES = 6;

/** Palabras que no dicen qué buscar: si solo quedan estas, se entendió todo. */
const FILLER = new Set([
  'musica', 'music', 'canciones', 'cancion', 'songs', 'song', 'temas', 'tema', 'de', 'del', 'la', 'el', 'lo', 'los', 'las', 'y', 'e', 'o', 'u', 'a', 'al',
  'con', 'para', 'por', 'en', 'que', 'un', 'una', 'unos', 'unas', 'algo', 'mas', 'muy', 'the', 'of', 'from', 'and', 'in', 'for', 'by', 'with', 'to', 'some',
  'bandas', 'banda', 'grupos', 'grupo', 'artistas', 'artista', 'bands', 'band', 'artists', 'quiero', 'escuchar', 'poner', 'pon', 'dame', 'busca', 'buscar',
  'hacer', 'mientras', 'entre', 'desde', 'hasta', 'este', 'esta', 'ano', 'anos', 'decada', 'epoca', 'year', 'years', 'emergente', 'emergentes', 'nuevos', 'nuevas',
  'nuevo', 'nueva', 'formadas', 'formados', 'formada', 'formado', 'fundadas', 'fundados', 'formed', 'founded', 'estilo', 'genero', 'tipo', 'onda', 'sonidos',
  'sonido', 'mix', 'playlist', 'lista', 'buena', 'buenas', 'bueno', 'contra', 'pero', 'anthems', 'antiguo', 'antigua', 'antiguos', 'antiguas', 'viejo', 'vieja', 'viejos', 'viejas', 'moderno', 'moderna', 'modernos', 'clasicos', 'clasicas', 'porque', 'casi', 'gente', 'cada', 'donde', 'cuando', 'buenos', 'mejores', 'mejor', 'top', 'otra', 'otro', 'otras', 'otros', 'como',
  // Quién canta o toca: «cantantes peruanas», «un músico mongol».
  'cantantes', 'cantante', 'singers', 'singer', 'musicos', 'musico', 'musicas', 'musicians', 'musician', 'interpretes', 'compositores', 'compositoras',
  'compositor', 'solistas', 'solista', 'mujeres', 'mujer', 'hombres', 'women', 'female', 'male', 'chicas', 'chicos', 'duos', 'duo', 'orquestas', 'orquesta',
  'instrumentos', 'instrumento', 'instruments', 'emerging', 'new', 'recent', 'reciente', 'recientes', 'actual', 'actuales', 'descubrir', 'conocer',
  // Períodos abiertos («2020 en adelante», «a partir de», «después de», «antes de», «últimos 5 años»).
  'adelante', 'partir', 'despues', 'posterior', 'posteriores', 'antes', 'ultimos', 'ultimas', 'post', 'pre', 'on', 'onwards', 'onward', 'after', 'before', 'until', 'last', 'few',
  // Portugués: «música brasileira dos anos 70».
  'dos', 'das', 'da', 'do', 'anos', 'musicas',
]);

/** Delante de un gentilicio o un país, estas palabras dicen que es un lugar («música chilena», «rock de Chile»). */
const PLACE_LEAD = new Set(['musica', 'music', 'canciones', 'cancion', 'songs', 'temas', 'bandas', 'banda', 'grupos', 'artistas', 'cantantes', 'musicos', 'bands', 'artists', 'singers', 'de', 'del', 'da', 'do', 'from', 'en', 'in']);

/** Pueblos repartidos en varios países o sin ciudades propias: no se pueden comprobar por la ciudad. */
const PEOPLES: Array<[RegExp, string]> = [[/^tuareg/, 'tuareg'], [/^kurd/, 'kurdish'], [/^maori/, 'maori'], [/^inuit/, 'inuit']];
const peopleEn = (word: string) => PEOPLES.find(([re]) => re.test(word))?.[1];

/** Países donde se busca primero en español; en el resto, primero en inglés. */
const SPANISH_FIRST = new Set(['AR', 'BO', 'CL', 'CO', 'CR', 'CU', 'DO', 'EC', 'ES', 'GQ', 'GT', 'HN', 'MX', 'NI', 'PA', 'PE', 'PR', 'PY', 'SV', 'UY', 'VE']);

function moodLabel(id: string, fallback: string): string {
  return MOODS.find((m) => m.id === id)?.label ?? fallback;
}
const moodExists = (id: string): boolean => MOODS.some((m) => m.id === id);

function decadeEs(decade: string): string {
  const n = Number(decade);
  return n >= 2000 ? `años ${decade}` : `años ${decade.slice(2)}`;
}
const decadeEn = (decade: string): string => (Number(decade) >= 2000 ? `${decade}s` : `${decade.slice(2)}s`);

const VAGUE_STYLE = new Set(['sound', 'sounds', 'song', 'songs', 'music', 'dance', 'comedy', 'vocal', 'musical', 'noise', 'choir', 'theme', 'story', 'poetry', 'nature', 'mashup', 'interview', 'march', 'marcha', 'medieval', 'urban', 'urbano', 'latin', 'latino', 'indigenous', 'classic', 'modern', 'opera']);
/** Subgéneros con nombre propio, de tres palabras a una, si aportan alguna palabra que nadie reconoció. */
function treeGenres(norm: string, used: boolean[], found: Array<{ pos: number; g: Genre }>): Array<{ start: number; end: number; g: Genre }> {
  const words = [...norm.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] }));
  const out: Array<{ start: number; end: number; g: Genre }> = [];
  for (let size = 3; size >= 1; size--) {
    for (let i = 0; i + size <= words.length; i++) {
      const part = words.slice(i, i + size);
      const [start, end] = [part[0].start, part.at(-1)!.end];
      if (out.some((o) => start < o.end && end > o.start)) continue;
      // Una palabra suelta que también es corriente no basta: «drama», «national».
      const fresh = part.filter((w) => !used[w.start] && !FILLER.has(w.text) && w.text.length > 2);
      if (!fresh.length || (size === 1 && (part[0].text.length < 5 || themesIn(part[0].text).length > 0))) continue;
      const name = part.map((w) => w.text).join(' ');
      // «Sound» es un género en el árbol y una palabra cualquiera; «South African Blues» habla de Sudáfrica.
      if ((size === 1 && VAGUE_STYLE.has(name)) || part.some((w) => NAME_MAP.has(w.text) || DEMONYM_RES.some((d) => scan(w.text, d.re, []).some((h) => h.end - h.start === w.text.length))) || (i > 0 && /^(?:south|north|central|new)$/.test(words[i - 1].text) && /^(?:african|american|asian|korean|zealand)/.test(part[0].text))) continue;
      const id = genreId(name);
      if (!id || part.some((w) => used[w.start] && !found.some((f) => f.pos === w.start))) continue;
      const label = genreLabel(id) ?? name;
      out.push({ start, end, g: genre(cap(name), escapeRe(name), name, label, uniq([label, name])) });
    }
  }
  return out;
}

/** Lo que se reconoce al leer una frase: contra esto se corrigen las erratas. */
let vocabulary: Set<string> | undefined;
function knownWords(): Set<string> {
  vocabulary ??= new Set([
    ...GENRES.flatMap((g) => [g.label, g.q, g.qEn, ...g.tags]), ...THEMES.flatMap((t) => [...t.es, ...t.en]), ...COUNTRIES.flatMap((c) => [c.name, c.nameEn]), ...INSTRUMENTS.map((i) => i.name), ...COMMON_DEMONYMS, ...FILLER,
  ].flatMap(wordsOf).filter((w) => w.length >= 5));
  return vocabulary;
}
const COMMON_DEMONYMS = ('chileno chilena peruano peruana argentino argentina boliviano boliviana colombiano colombiana mexicano mexicana venezolano venezolana ecuatoriano ecuatoriana uruguayo uruguaya paraguayo paraguaya brasileno brasilena ' +
  'cubano cubana puertorriqueno dominicano espanol espanola portugues portuguesa frances francesa italiano italiana aleman alemana ingles inglesa escoces escocesa irlandes griego griega turco turca ruso rusa polaco polaca hungaro rumano ' +
  'japones japonesa coreano coreana chino vietnamita tailandes tailandesa indonesio indonesia etiope nigeriano nigeriana senegales maliense marroqui egipcio africano africana latinoamericano latinoamericana andino andina musica canciones').split(' ');

/** Una frase libre, entendida. Si trae una errata clara («antisistena», «regeton»), se corrige y se dice. */
export function interpret(input: string): Interpretation {
  const first = read(input);
  const raw = (input ?? '').trim().slice(0, 300);
  const fixed: Array<{ from: string; to: string }> = [];
  // Con mayúscula dentro de la frase es un nombre: no se toca.
  const proper = new Set([...raw.matchAll(/(?<=\S\s+)\p{Lu}[\p{L}\p{N}]+/gu)].map((m) => normalize(m[0])));
  const quoted = /^\s*["«“]/.test(raw);
  for (const word of quoted ? [] : first.rest) {
    if (proper.has(word) || genreId(word)) continue;
    const to = correctWord(word, knownWords());
    if (to) fixed.push({ from: word, to });
  }
  if (!fixed.length) return first;
  const text = raw.replace(/[\p{L}\p{N}]+/gu, (w) => fixed.find((f) => f.from === normalize(w))?.to ?? w);
  const second = read(text);
  // Una sola palabra desconocida puede ser un nombre: se corrige solo si ahora sí significa algo.
  return second.confidence > first.confidence || second.themes || second.rest.length < first.rest.length ? { ...second, text: raw, said: second.said ?? text, fixed } : first;
}

/** ¿Acaba en un estilo o en «canciones»? «Techno rápido» sí; «Julieta Venegas lento» es una canción suya. */
const MUSIC_NOUN = /(?:musica|music|canciones|cancion|temas?|songs?|tracks|algo|baladas?|instrumentales)$/;
const isMusic = (before: string): boolean => {
  const said = before.trim();
  return MUSIC_NOUN.test(said) || GENRES.some((g) => [...said.matchAll(g.re)].some((m) => m.index + m[0].length === said.length)) || Boolean(genreId(said.split(' ').slice(-2).join(' ')) ?? genreId(said.split(' ').at(-1)!));
};

function read(input: string): Interpretation {
  const full = (input ?? '').trim().slice(0, 300);
  // «hip-hop», «post-punk», «k-pop», «lo-fi»: el guion cuenta como espacio (mismo largo, mismas posiciones).
  const whole = normalize(full).replace(/[-‐-―_]/g, ' ');

  // 0) De dónde no deben ser los artistas. Se aparta antes que nada: «países que no son Chile» no es
  //    ni «música de Chile» ni un son sin nada. Lo que queda es lo que se busca: «cueca chilena».
  const tongue = parseLanguagesOut(whole);
  const places = parseExclusions(whole.replace(/./gsu, (c, i: number) => (tongue.spans.some(([a, b]) => i >= a && i < b) ? ' ' : c)));
  const exclusions = { codes: uniq([...tongue.codes, ...places.codes]), spans: [...tongue.spans, ...places.spans] };
  const elsewhere = [...whole.matchAll(ELSEWHERE_RE)].map((m): [number, number] => [m.index, m.index + m[0].length]);
  const cut = (s: string, spans: Array<[number, number]>) => spans.reduce((out, [a, b]) => out.slice(0, a) + ' '.repeat(b - a) + out.slice(b), s);
  // «Busca», «ponme algo de», «por favor»: es la forma de pedirlo, no lo pedido.
  const asking = askOf(whole);
  const placeSpans = [...exclusions.spans, ...elsewhere];
  // Cómo suena y cuánto dura no es el tema: fuera de la frase, o «minutos» se buscaría en las letras.
  const { conditions, spans: conditionSpans } = readConditions(cut(whole, [...placeSpans, ...asking]), isMusic);
  const spans = [...placeSpans, ...asking, ...conditionSpans];
  const norm = cut(whole, spans);
  /** La frase sin esa parte: es la que se busca. */
  const text = spans.length ? cut(whole.length === full.length ? full : whole, spans).replace(/\s+/g, ' ').trim() : full;
  const used: boolean[] = new Array<boolean>(norm.length).fill(false);

  // 1) Negaciones ("sin guitarras", "no vocals") y artistas excluidos ("que no sea de Víctor Jara").
  const excludeArtists = parseExcludedArtists(norm, whole.length === full.length ? cut(full, spans) : '', used);
  const neg = parseNegations(norm.replace(/./gsu, (c, i: number) => (used[i] ? '·' : c)), used);
  const banned = conditions?.without ?? [];
  neg.avoid = uniq([...banned.flatMap((s) => SOUND_TITLES[s.id]), ...neg.avoid]);
  if (banned.some((s) => s.id === 'voice')) neg.vocal = true;
  const semanticCue = excludeArtists.length > 0 || SEMANTIC_CUE_RE.test(norm);

  // 2) Idiomas ("en quechua").
  const languages: Language[] = [];
  for (const l of LANGUAGES) if (scan(norm, l.re, used).length > 0) languages.push(l);
  const langWithCountries = languages.filter((l) => l.countries.length > 0);

  // "instrumental" suelto (no negado): sin voz.
  const instrumentalHits = scan(norm, rx('instrumental(?:es)?|solo instrumental|sin cantar'), used);
  const instrumental = instrumentalHits.length > 0 || neg.vocal;
  // «Rock instrumental» pide lo mismo que «rock sin voz», y se comprueba igual.
  const checked: Conditions | undefined = instrumental && !banned.some((s) => s.id === 'voice') ? { with: [], notMood: [], ...conditions, without: [...banned, { id: 'voice' }] } : conditions;

  // 3) Instrumentos (en orden de aparición).
  const instHits: Array<{ pos: number; ins: Instrument }> = [];
  for (const ins of INSTRUMENTS) for (const h of scan(norm, ins.re, used)) instHits.push({ pos: h.start, ins });
  instHits.sort((a, b) => a.pos - b.pos);
  const foundInstruments = uniq(instHits.map((h) => h.ins));

  // 4) Estilos: cabezas por orden de aparición; los modificadores van después ("cumbia psych").
  const genreHits: Array<{ pos: number; g: Genre }> = [];
  for (const g of GENRES) for (const h of scan(norm, g.re, used)) genreHits.push({ pos: h.start, g });
  // Lo que no está en la tabla y el árbol de géneros sí conoce: «zamrock», «thrash metal», «cumbia villera».
  for (const hit of treeGenres(norm, used, genreHits)) {
    for (let i = genreHits.length - 1; i >= 0; i--) if (genreHits[i].pos >= hit.start && genreHits[i].pos < hit.end) genreHits.splice(i, 1);
    genreHits.push({ pos: hit.start, g: hit.g });
    used.fill(true, hit.start, hit.end);
  }
  genreHits.sort((a, b) => a.pos - b.pos);
  const foundGenres = uniq(genreHits.map((h) => h.g));
  const heads = foundGenres.filter((g) => !g.mod);
  const mods = foundGenres.filter((g) => g.mod);
  // Un modificador sin estilo principal ("psicodelia") pasa a ser el estilo.
  const styleGenres = heads.length > 0 ? heads : mods;
  const styleMods = heads.length > 0 ? mods : [];

  // 5) Países: nombres y gentilicios, por orden de aparición.
  const countryHits: Array<{ pos: number; codes: string[]; word: string; demonym: boolean }> = [];
  NAME_RE.lastIndex = 0;
  for (const h of scan(norm, NAME_RE, used)) {
    const codes = NAME_MAP.get(h.text);
    if (codes) countryHits.push({ pos: h.start, codes, word: h.text, demonym: false });
  }
  for (const d of DEMONYM_RES) for (const h of scan(norm, d.re, used)) countryHits.push({ pos: h.start, codes: d.codes, word: h.text, demonym: true });
  countryHits.sort((a, b) => a.pos - b.pos);
  const areaHits = AREA_RES.flatMap(({ area, re }) => scan(norm, re, used).map((h) => ({ pos: h.start, area, word: h.text })));
  const explicitCountries = uniq(countryHits.flatMap((h) => h.codes));
  // «punk escocés», «música vasca»: el lugar es una región de su país.
  const regions = uniq(countryHits.flatMap((h) => regionIn(h.word) ?? []));
  const region = regions.length > 0 || countryHits.some((h) => peopleEn(h.word));
  const impliedCountries = uniq([...foundInstruments.flatMap((i) => i.countries), ...styleGenres.flatMap((g) => g.countries)]);
  const excluded = uniq([...exclusions.codes, ...(elsewhere.length ? (explicitCountries.length ? explicitCountries : impliedCountries) : [])]);
  const zones = uniq(areaHits.flatMap((h) => h.area.codes)).filter((code) => !excluded.includes(code));
  const area = zones.length ? filterOf('only', zones) : excluded.length ? filterOf('except', excluded) : undefined;
  /** Países de los artistas; un excluido solo dice de dónde es el estilo («cueca chilena que no sea de Chile»). */
  const placeCountries = explicitCountries.filter((code) => !excluded.includes(code));
  const zone = areaHits.length === 1 ? areaHits[0] : undefined;
  const exactRegion = regions.length === 1 && explicitCountries.length === 1 ? regions[0] : undefined;

  // 6) Década.
  const intent = searchIntent(text);
  const century = centuryIn(norm);
  if (century) used.fill(true, century.start, century.end);
  const period = intent.released ?? intent.formed;
  const decade = period && period.from !== period.to ? undefined : detectDecade(norm, used);
  const periodLabel = period ? yearLabel(period) : '';

  // De qué trata. Una palabra que también es un momento o un lugar («noche», «mar») solo cuenta si se pide como tema.
  const about = TOPIC_RE.exec(norm);
  const themeHits = themesIn(norm, (start, end) => used.slice(start, end).some(Boolean), (start) =>
    (about !== null && start >= about.index + about[0].length) || /\b(?:canciones|cancion|temas|himnos|songs|anthems)\s+(?:de|del|a|al|para|sobre|about|of)\s+(?:(?:la|el|los|las|the|un|una)\s+)?$/.test(norm.slice(0, start)));
  const themes = uniq(themeHits.map((h) => h.theme));
  const inTheme = (at: number) => themeHits.find((h) => at >= h.start && at < h.end);

  /** Lo que ya explican el lugar, el estilo y la época, sin contar el ánimo ni la actividad. */
  const facts = used.slice();
  for (const h of themeHits) used.fill(true, h.start, h.end);

  // 7) Ánimo y sensación.
  const moodHits: Array<{ pos: number; rule: MoodRule }> = [];
  for (const rule of MOOD_RULES) for (const h of scan(norm, rule.re, used)) moodHits.push({ pos: h.start, rule });
  moodHits.sort((a, b) => a.pos - b.pos);
  const foundMoods = uniq(moodHits.map((h) => h.rule));
  const feel = scan(norm, FEEL_RE, used).length > 0;

  // 8) Actividad (la primera mencionada).
  const actHits: Array<{ pos: number; a: Activity }> = [];
  for (const a of ACTIVITIES) for (const h of scan(norm, a.re, used)) actHits.push({ pos: h.start, a });
  actHits.sort((a, b) => a.pos - b.pos);
  const activity = actHits[0]?.a;

  // 9) Lo que no se reconoció: nombres propios, ciudades, subgéneros («cumbia villera», «Daft Punk»).
  const unwanted = new Set(excludeArtists.length ? [...excludeArtists.flatMap((a) => normalize(a).split(/[^\p{L}\p{N}]+/u)), 'excepto', 'salvo', 'menos', 'except', 'excluding'] : []);
  const rest = [...norm.matchAll(/[\p{L}\p{N}]+/gu)]
    .filter((m) => !used.slice(m.index, m.index + m[0].length).some(Boolean) && !unwanted.has(m[0]) && m[0].length > 1 && !/^\d+$/.test(m[0]) && !FILLER.has(m[0]))
    .map((m) => m[0]);
  // Lo que hay que demostrar canción por canción. Tras «que hablen de…» todo es tema: «lluvia» no es un ánimo ahí.
  const topic = TOPIC_RE.exec(norm);
  const topicAt = topic ? topic.index + topic[0].length : -1;
  const byName = LIKE_NAME.test(full);
  const likeness = byName || LIKENESS_RE.test(norm);
  const like = likeness ? /(?:parecid[oa]s? a|similar(?:es)? a|estilo de|similar to|sounds? like|^(?:\S+\s+)?(?:como|like|tipo|estilo|onda))\s+(.+?)(?=\s*(?:,|$|\b(?:pero|con|para|que|sin|mas|menos|de los|but|with)\b))/.exec(norm) : null;
  // Se copia de lo escrito, con sus tildes y mayúsculas.
  const likeAt = like ? norm.indexOf(like[1], like.index) : -1;
  const likeTo = like && whole.length === full.length ? full.slice(likeAt, likeAt + like[1].length).trim() || undefined : undefined;
  const without = new Set(excludeArtists.flatMap((a) => normalize(a).split(/[^\p{L}\p{N}]+/u)));
  const open = likeness ? [] : uniq([...norm.matchAll(/[\p{L}\p{N}]+/gu)]
    .filter((m) => {
      const word = m[0];
      if (inTheme(m.index)) return true;
      if (word.length < 2 || /^\d+$/.test(word) || without.has(word)) return false;
      const isAbout = topicAt >= 0 && m.index >= topicAt;
      // Quién canta es un dato que se comprueba, aunque para buscar no aporte.
      if (WHO.has(word)) return true;
      if (FILLER.has(word) || (!isAbout && LINKING.has(word))) return false;
      if (isAbout) return true;
      return !(topicAt >= 0 ? facts : used).slice(m.index, m.index + word.length).some(Boolean);
    })
    // «En contra del sistema» es una sola idea: vale por su nombre.
    .map((m) => { const h = inTheme(m.index); return !h ? m[0] : /\s/.test(h.text) ? h.theme.es[0] : m[0]; }));
  const free = rest.length > 0 && !themes.length && styleGenres.length === 0 && foundInstruments.length === 0 && !activity && foundMoods.length === 0 && !feel;
  // En texto libre, un país solo cuenta si se nombra como lugar («música chilena reciente»), no dentro
  // de un nombre («Indio Solari», «Chino y Nacho», «Mauricio Redolés»).
  const tokenBefore = (pos: number) => norm.slice(0, pos).trim().split(' ').pop() ?? '';
  // Un gentilicio detrás de otra palabra califica («muscia chilena», «Los Prisioneros chilenos»);
  // al principio suele ser parte del nombre («Chino y Nacho»).
  const placeNamed = placeSpans.length > 0 || [...countryHits, ...areaHits.map((h) => ({ ...h, demonym: true }))].some((h) => PLACE_LEAD.has(tokenBefore(h.pos)) || (h.demonym && h.pos > 0));
  // Las frases largas no se mandan enteras a YouTube.
  const short = text.split(/\s+/).length <= 7;

  // ── Ánimo final: el explícito manda sobre el de la actividad. ──
  const explicitMood = foundMoods[0];
  const moodId = explicitMood?.id ?? activity?.mood;
  const mood = moodId && moodExists(moodId) ? moodId : undefined;
  const moodRule = explicitMood ?? MOOD_RULES.find((r) => r.id === moodId);

  // ── Países finales: explícitos → idioma → implícitos (instrumento/estilo). ──
  const implied = impliedCountries;
  let countries: string[];
  let impliedUsed = false;
  if (explicitCountries.length > 0 || langWithCountries.length > 0) {
    countries = uniq([...explicitCountries, ...langWithCountries.flatMap((l) => l.countries)]).slice(0, MAX_COUNTRIES);
  } else {
    countries = implied.slice(0, MAX_COUNTRIES);
    impliedUsed = countries.length > 0;
  }

  // Para buscar, sin aclaraciones entre paréntesis («Congo (Rep. Dem.)» → «Congo»).
  const plain = (name: string) => name.replace(/\s*\([^)]*\)/g, '').trim();
  const countryName = (code: string): string => plain(COUNTRIES.find((c) => c.code === code)?.name ?? code);
  const countryNameEn = (code: string): string => plain(COUNTRIES.find((c) => c.code === code)?.nameEn ?? code);
  const mainCountry = explicitCountries[0];
  // Se busca con la palabra que usaste («rap japonés», «punk escocés»), no con el nombre oficial del país.
  // Los gentilicios en inglés («scottish», «japanese») van delante del estilo en la búsqueda en inglés.
  const typedHit = countryHits.find((h) => h.demonym || region);
  // Inglés: «scottish», «japanese», «peruvian»… sin tildes en lo escrito («alemán» es español).
  // `typedHit.pos` apunta a `norm`/`whole` (sin colapsar espacios), nunca a `text`.
  const alignedRaw = whole.length === full.length ? full : whole;
  const typedRaw = typedHit ? alignedRaw.slice(typedHit.pos, typedHit.pos + typedHit.word.length) : '';
  const typedEnglish = typedHit && /(?:ish|ese|an|ch)$/.test(typedHit.word) && !/[^\x00-\x7f]/.test(typedRaw) ? typedHit.word : undefined;
  const regionEnglish = region && typedHit ? regionIn(typedHit.word)?.en ?? peopleEn(typedHit.word) : undefined;
  const englishWord = typedEnglish ?? regionEnglish;
  // En plural («bandas chilenas») no concuerda con el estilo: mejor el país. Una región, siempre tal cual.
  const plural = typedHit && /(?:as|os|eses|ies)$/.test(typedHit.word);
  const typedPlace = region ? typedHit?.word : typedEnglish || plural ? undefined : typedHit?.word;

  // ── Piezas para las queries. ──
  const useGenericStyles = styleGenres.length === 0 && foundInstruments.length === 0;
  const genericStyles: GenericStyle[] = useGenericStyles
    ? activity
      ? activity.styles
      : moodId
        ? (MOOD_STYLES[moodId] ?? [])
        : []
    : [];

  const S = join(...styleGenres.map((g) => g.q), ...styleMods.map((g) => g.modQ ?? g.q));
  const Sh = join(...styleGenres.map((g) => g.q));
  const SEn = join(...styleMods.map((g) => g.qEn), ...styleGenres.map((g) => g.qEn));
  const mainInst = foundInstruments[0];
  // «rock en español» también lleva su idioma, aunque el idioma no apunte a un país.
  const L = languages[0] && !mainCountry ? `en ${languages[0].name}` : '';
  const LEn = languages[0]?.en ?? '';
  const C = typedPlace ?? (mainCountry ? countryName(mainCountry) : zone?.word ?? '');
  // Una región no es su país entero: en inglés se omite («scottish punk» ≠ «punk United Kingdom»).
  const CEn = englishWord || region ? '' : mainCountry ? countryNameEn(mainCountry) : zone?.area.en ?? '';
  const D = periodLabel || (decade ? decadeEs(decade) : '');
  const DEn = periodLabel || (decade ? decadeEn(decade) : '');
  const F = feel ? FEEL.qEs : '';
  const FEn = feel ? FEEL.qEn : '';
  const M = explicitMood ? explicitMood.qEs : '';
  const MEn = explicitMood ? explicitMood.qEn : '';

  /** Lo que ocupa el lugar de lo que no se quiere. La voz ya tiene su palabra: «instrumental». */
  const instead = banned.filter((s) => s.id !== 'voice').flatMap((s) => SOUNDS[s.id].instead);
  const queries: string[] = [];
  const seen = new Set<string>();
  const add = (...parts: Array<string | undefined | false>): void => {
    const q = join(...parts);
    const key = normalize(q);
    if (!q || seen.has(key)) return;
    seen.add(key);
    queries.push(q);
  };

  if (mainInst) {
    // Estilo + instrumento (+ país/idioma/década), de lo más específico a lo más general.
    add(S, mainInst.adj, mainInst.name, L, C, D);
    add(S, mainInst.name, L, C, D);
    if (mainInst.fusion) add(S, mainInst.fusion);
    add(mainInst.enAdj, SEn, mainInst.en, CEn && !mainInst.enAdj ? CEn : '', DEn);
    add(S, mainInst.name);
    if (foundInstruments[1]) add(S, foundInstruments[1].name, C);
    if (!S) add(mainInst.name, M, F, D);
  } else if (styleGenres.length > 0) {
    // Combos con nombre propio (jazz + Etiopía → "ethio jazz"), solo con país explícito.
    const combo = COMBOS.filter((c) => explicitCountries.includes(c.country) && styleGenres.some((g) => g.tags.includes(c.tag) || g.qEn === c.tag));
    add(S, F, M, L, C, D);
    add(S, F, L, C);
    // El estilo sin su modificador solo con lugar o época: «cumbia» a secas trae cualquier cumbia.
    if (Sh !== S && (L || C || D)) add(Sh, L, C, D);
    add(S, L, C, D);
    if (C) add(S, C);
    // Sin guitarras: lo que suele sonar en su lugar. «rock sin guitarras» trae vídeos que las nombran,
    // y esos títulos son justo los que se descartan después.
    for (const word of instead) add(Sh, word, C);
    for (const c of combo) for (const q of c.queries) add(q, D);
    // En inglés: «scottish punk 70s». Sin forma inglesa del lugar, no se busca el estilo a secas.
    if (englishWord || CEn || LEn || !C) {
      add(LEn, englishWord, SEn, CEn, DEn);
      // Fuera del mundo hispano, la búsqueda en inglés trae mucho mejor material: va primero.
      const en = normalize(join(LEn, englishWord, SEn, CEn, DEn));
      const at = queries.findIndex((q) => normalize(q) === en);
      if (at > 0 && mainCountry && !SPANISH_FIRST.has(mainCountry)) {
        queries.unshift(...queries.splice(at, 1));
        // «punk escoces», «hip hop japones»: en YouTube eso trae sobre todo música en español
        // (bases «estilo japonés», bandas que cantan sobre Escocia). Fuera, si hay versión en inglés.
        // Solo si quedan al menos dos búsquedas sin él (si no, el estilo a secas sería peor).
        const word = typedPlace && !region ? normalize(typedPlace) : '';
        const withWord = (q: string) => Boolean(word) && normalize(q).split(' ').includes(word);
        if (word && queries.filter((q) => !withWord(q)).length >= 2) {
          for (let i = queries.length - 1; i > 0; i--) if (withWord(queries[i])) queries.splice(i, 1);
        } else if (region && regionEnglish) {
          const word = normalize(typedPlace ?? '');
          let kept = 0;
          for (let i = 1; i < queries.length; i++) {
            if (word && normalize(queries[i]).split(' ').includes(word) && kept++ >= 1) queries.splice(i--, 1);
          }
        }
      }
    }
    // «rock» a secas es casi todo guitarras y ningún catálogo lo avisa: solo queda lo que las reemplaza.
    if (banned.some((s) => s.id === 'guitar')) queries.splice(0, queries.length, ...queries.filter((q) => instead.some((word) => normalize(q).includes(` ${word}`))));
    // El estilo a secas solo si no hay nada más específico.
    if (queries.length < 2) {
      add(S, F, M);
      add(S);
    }
  } else if (genericStyles.length > 0) {
    // Sin estilo explícito: estilos genéricos de la actividad/ánimo (con país si lo hay).
    for (const g of genericStyles.slice(0, 4)) add(g.q, L, C, D);
    if (C || L || D) for (const g of genericStyles.slice(0, 2)) add(g.q);
    add(genericStyles[0]?.qEn, CEn, DEn);
  }

  // Solo país/idioma/década (con o sin ánimo): "música japonesa rara".
  if (queries.length === 0 && (explicitCountries.length > 0 || langWithCountries.length > 0)) {
    if (typedPlace) add('música', typedPlace, D, M, F);
    for (const code of explicitCountries.slice(0, region ? 0 : 2)) add('música', countryName(code), D, M, F);
    if (explicitCountries.length === 0) add('música', L, D, M, F);
    // En inglés solo si el país no tiene escenas propias: «Chile music» trae «Chili Peppers».
    if (!explicitCountries.some((code) => (SCENES[code] ?? []).length > 0)) add(CEn || LEn, MEn || FEn, 'music', DEn);
    // Escenas del país: si pide rarezas, las del final de la lista (suelen ser las menos obvias).
    // Las escenas son del país entero: no sirven para una región («música vasca»).
    for (const code of explicitCountries.slice(0, region ? 0 : 2)) {
      const scenes = SCENES[code] ?? [];
      const picked = explicitMood?.id === 'raro' ? scenes.slice(-2) : scenes.slice(0, 2);
      for (const sc of picked) add(sc.query, /\d{2}/.test(sc.query) ? '' : D);
    }
  }
  // «Música africana»: tal cual; las búsquedas país por país las suma el motor.
  if (queries.length === 0 && zone) {
    add('música', zone.word, D, M, F);
    add(zone.area.en, 'music', DEn);
  }
  // Solo década: "música de los 80".
  if (queries.length === 0 && decade) add('música', D, M, F);

  // "Instrumental": se añade a las primeras queries (y se conserva la general al final).
  let finalQueries = queries;
  if (instrumental && queries.length > 0) {
    const withInstr = queries.map((q) => (/instrumental/i.test(q) ? q : `${q} instrumental`));
    finalQueries = uniq([...withInstr.slice(0, 3), ...queries.slice(0, 3), ...withInstr.slice(3)]);
  } else if (instrumental) {
    finalQueries = ['instrumental'];
  }
  // «En vivo» se comprueba, pero antes hay que encontrarlo: el buscador sí entiende esas palabras.
  if (conditions?.live && finalQueries.length > 0) {
    const [q, ...rest] = finalQueries;
    finalQueries = uniq([`${q} en vivo`, `${q} live`, ...rest.slice(0, 1).map((r) => `${r} en vivo`), ...finalQueries]);
  }
  if (period || intent.emerging) {
    // Las alternativas generales perdían el intervalo, el país y la condición de emergente.
    const terms = join(intent.bands && 'bandas', S || genericStyles[0]?.q, mainInst?.name, L, C, intent.emerging && 'emergente', D);
    // «música de 2025» no se queda en buscar «2025» a secas; las búsquedas buenas conservan la fecha.
    // Con «emergente», cada búsqueda conserva esa condición: bastan la frase y sus términos.
    // Con fecha de formación («bandas formadas en 1985»), «música 1985» sería otra cosa.
    const dated = intent.emerging || intent.formed ? [] : finalQueries.slice(0, 3).map((q) => (D && !q.includes(D) ? `${q} ${D}` : q));
    finalQueries = uniq([text, terms === D ? '' : terms, ...dated].filter(Boolean));
  }
  if (free) {
    // Un nombre se busca tal cual (más la época, si se dijo una).
    const phrase = short ? text : rest.slice(0, 6).join(' ');
    finalQueries = uniq([phrase, D && join(...rest.slice(0, 6), D)].filter((q): q is string => Boolean(q)));
  } else if (rest.length > 0 && short) {
    // Quedan palabras sin reconocer («cumbia villera», «rock de Medellín», «Daft Punk»): primero la
    // frase tal cual, y fuera el estilo a secas, que no dice nada de lo que se pidió.
    const bare = new Set([normalize(S), normalize(Sh)]);
    finalQueries = uniq([text, ...finalQueries.filter((q) => !bare.has(normalize(q)))]);
  }
  finalQueries = finalQueries.slice(0, MAX_QUERIES);

  // ── Etiquetas (MusicBrainz) y chips. ──
  const comboTags = styleGenres.length > 0 ? COMBOS.filter((c) => explicitCountries.includes(c.country) && styleGenres.some((g) => g.tags.includes(c.tag))).flatMap((c) => c.tags) : [];
  const tags = uniq([
    ...styleGenres.flatMap((g) => g.tags),
    ...styleMods.flatMap((g) => g.tags),
    ...foundInstruments.flatMap((i) => i.tags),
    ...comboTags,
    ...genericStyles.slice(0, 3).flatMap((g) => g.tags),
  ]).slice(0, 10);

  const chips = uniq(
    [
      ...styleGenres.map((g) => g.label),
      ...styleMods.map((g) => g.label),
      ...foundInstruments.map((i) => cap(i.name)),
      ...uniq(foundInstruments.map((i) => i.region ?? '')).filter((r) => r && (foundInstruments[0]?.countries.length ?? 0) > 0 && r.length <= 12),
      ...(free && !placeNamed ? [] : exactRegion ? [exactRegion.label] : placeCountries.slice(0, MAX_COUNTRIES).map(countryName)),
      ...(area && (!free || placeNamed) ? [filterChip(area)] : []),
      ...langWithCountries.map((l) => cap(l.name)),
      ...(intent.emerging ? ['Emergente'] : []),
      ...(D ? [cap(D)] : []),
      ...themes.map((t) => t.label),
      ...(moodId && moodRule ? [moodLabel(moodId, moodRule.label)] : []),
      ...(feel ? [FEEL.label] : []),
      ...(activity ? [activity.label] : []),
      ...(instrumental ? ['Instrumental'] : []),
      ...describeConditions(conditions && { ...conditions, with: [], without: banned.filter((s) => s.id !== 'voice') }).map(cap),
    ].filter(Boolean),
  );

  // ── Resumen legible. ──
  const parts: string[] = [];
  if (styleGenres.length > 0) parts.push([...styleGenres, ...styleMods].map((g) => g.label).join(' / '));
  for (const ins of foundInstruments) {
    const list = ins.countries.slice(0, 4).map(countryName).join(', ');
    const where = ins.countries.length > 0 && impliedUsed ? ` (${ins.region ? `${ins.region}: ` : ''}${list})` : '';
    parts.push(`con ${ins.name}${where}`);
  }
  if (exactRegion && !excluded.length && (!free || placeNamed)) parts.push(exactRegion.of);
  else if (placeCountries.length > 0 && (!free || placeNamed)) parts.push(`de ${placeCountries.slice(0, MAX_COUNTRIES).map(countryName).join(', ')}`);
  else if (explicitCountries.length > 0 && excluded.length) parts.push(`estilo de ${describeCodes(explicitCountries)}`);
  if (area && !placeCountries.length && (!free || placeNamed)) parts.push(`artistas ${ofPlace(describeFilter(area))}`);
  for (const l of langWithCountries) parts.push(`en ${l.name} (${l.countries.slice(0, 4).map(countryName).join(', ')})`);
  if (intent.emerging) parts.push(intent.bands ? 'bandas emergentes' : 'artistas emergentes');
  if (D) parts.push(intent.formed || intent.formation ? 'formación ' + D : D);
  if (themes.length) parts.push(`tema ${new Intl.ListFormat('es').format(themes.map((t) => t.label.toLowerCase()))}`);
  if (activity) parts.push(activity.phrase);
  if (explicitMood) parts.push(explicitMood.id === 'raro' ? 'rarezas' : `ánimo ${moodLabel(explicitMood.id, explicitMood.label).toLowerCase()}`);
  if (feel) parts.push('melancólico');
  if (instrumental && instrumentalHits.length) parts.push('solo instrumental');
  if (neg.words.length > 0) parts.push(`sin ${neg.words.join(' ni ')}`);
  parts.push(...describeConditions(conditions && { ...conditions, with: [], without: banned.filter((s) => s.id !== 'voice' || !instrumentalHits.length) }));
  if (impliedUsed && !area && foundInstruments.length === 0 && countries.length > 0) parts.push(`(${countries.map(countryName).join(', ')})`);

  // ── Confianza: suma de señales reconocidas, tope 1. ──
  let score = 0;
  if (styleGenres.length > 0) score += 0.4;
  if (foundInstruments.length > 0) score += 0.3;
  if (explicitCountries.length > 0 || area) score += 0.35;
  else if (langWithCountries.length > 0) score += 0.3;
  if (D) score += 0.15;
  if (intent.emerging) score += 0.2;
  if (explicitMood) score += 0.15;
  if (activity) score += 0.3;
  if (feel) score += 0.1;
  if (themes.length) score += 0.3;
  if (neg.words.length > 0 || conditions) score += 0.1;
  if (instrumental && neg.words.length === 0) score += 0.1;
  const confidence = Math.min(1, Math.round(score * 100) / 100);

  const wordCount = text ? text.split(/\s+/).length : 0;
  const semantic = Boolean(semanticCue || (confidence === 0 && wordCount >= 6));

  if (confidence === 0) {
    return {
      text: full,
      countries: [],
      places: [],
      tags: [],
      chips: [],
      queries: text ? [text] : [],
      instruments: [],
      avoid: [],
      excludeArtists: excludeArtists.length ? excludeArtists : undefined,
      semantic: semantic || undefined,
      summary: '',
      confidence: 0,
      rest,
      open,
      topical: topicAt >= 0 || undefined,
      likeness: likeness || undefined,
      likeTo,
      free: Boolean(text),
    };
  }

  return {
    text: full,
    said: text === full ? undefined : text,
    countries: free && !placeNamed ? [] : countries,
    // Texto libre («Indio Solari», «Chino y Nacho»): el país que asoma en el nombre no filtra.
    places: free && !placeNamed ? [] : placeCountries.slice(0, MAX_PLACES),
    area: free && !placeNamed ? undefined : area,
    styleFrom: excluded.length && explicitCountries.some((code) => excluded.includes(code)) ? explicitCountries.filter((code) => excluded.includes(code)) : undefined,
    rest,
    open,
    topical: topicAt >= 0 || undefined,
    themes: themes.length ? themes : undefined,
    language: languages[0]?.name,
    likeness: likeness || undefined,
    likeTo,
    free,
    region,
    regionId: free && !placeNamed ? undefined : exactRegion?.id,
    intent,
    genres: uniq(styleGenres.flatMap((g) => g.tags)),
    mixed: styleGenres.length + (heads.length ? mods.length : 0) > 1 || undefined,
    tags,
    chips,
    queries: finalQueries.length > 0 ? finalQueries : text ? [text] : [],
    core: join(S, mainInst?.name, S && short ? rest.join(' ') : '', L) || join(genericStyles[0]?.q, L) || undefined,
    decade,
    mood,
    activity: activity?.id,
    instruments: foundInstruments.map((i) => i.name),
    avoid: uniq([...neg.avoid]),
    excludeArtists: excludeArtists.length ? excludeArtists : undefined,
    semantic: semantic || undefined,
    conditions: checked,
    summary: parts.filter(Boolean).join(', '),
    confidence,
  };
}
