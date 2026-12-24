/**
 * Condiciones de cómo suena una canción o cuánto dura: «sin guitarras», «con violín», «de más de 10
 * minutos», «a 150 bpm», «en vivo», «pero no triste». No son un tema ni un estilo: hay que apartarlas de la
 * frase antes de entenderla, y cada una se comprueba con su propio dato (la formación de la banda, la
 * duración, el tempo). Este archivo solo las lee; quién las cumple se decide en `lib/soundProof.ts`.
 */

/** Los sonidos de los que se puede saber algo. Lo demás («kora», «zampoña») sigue siendo tema de la búsqueda. */
export type SoundId = 'guitar' | 'bass' | 'drums' | 'keyboard' | 'synth' | 'sax' | 'brass' | 'strings' | 'accordion' | 'flute' | 'voice';

export interface SoundAsk {
  id: SoundId;
  /** Solo la eléctrica («sin guitarras eléctricas»): una acústica no lo incumple. */
  electric?: boolean;
  /** «Vientos» sin más: también los de madera. «Trompeta» no. */
  wide?: boolean;
}

export interface Range {
  min?: number;
  max?: number;
}

export interface Conditions {
  without: SoundAsk[];
  with: SoundAsk[];
  /** En segundos. */
  length?: Range;
  bpm?: Range;
  /** `true`: grabada en vivo. `false`: que no lo sea. */
  live?: boolean;
  /** Ánimos que no se quieren («pero no triste»). */
  notMood: string[];
}

interface Sound {
  /** Cómo se dice («guitarras»). */
  es: string;
  /** Lo que se reconoce en la frase, ya normalizada. */
  said: string;
  /** Cómo aparece en créditos y formaciones, en español y en inglés. */
  credit: RegExp;
  /** Qué buscar en su lugar cuando no se quiere: lo que suele llenar ese hueco. */
  instead: string[];
  /** Cómo se llama en inglés quien no lo tiene («guitarless»), para el buscador de Wikipedia. */
  lacking: string[];
}

export const SOUNDS: Record<SoundId, Sound> = {
  guitar: {
    es: 'guitarras', said: 'guitarras?|guitarristas?|guitars?|guitarists?',
    // «Bass guitar» es un bajo. «Steel guitar» y «guitarra portuguesa» sí son guitarras.
    credit: /(?<!\bbass )(?<!\bbass-)\bguitar(?:s|ist|ists|ra|ras|rista|ristas)?\b(?! ?(?:bass|synth))/i,
    instead: ['synth', 'piano', 'electronic', 'organ'], lacking: ['guitarless', 'no guitar', 'no guitars', 'no guitarist', 'without guitar', 'without guitars', 'without a guitarist', 'without a guitar'],
  },
  bass: {
    es: 'bajo', said: 'bajos?|bajistas?|bass(?:ist)?|contrabajos?',
    credit: /\b(?:bass(?:ist)?|bajo|bajista|contrabajo|double bass|upright bass)\b(?! (?:drum|clarinet|vocals?|voice|sax))/i,
    instead: [], lacking: ['bassless', 'no bass player', 'no bassist', 'without a bassist', 'without a bass player', 'without bass'],
  },
  drums: {
    es: 'batería', said: 'baterias?|bateristas?|drums?|drummers?|percusion|percusiones|percussion',
    credit: /\b(?:drum(?:s|mer)?|percussion(?:ist)?|bater[ií]a|baterista|percusi[oó]n(?:es)?|percusionista)\b(?! machine)/i,
    instead: ['acoustic duo', 'solo piano', 'drone'], lacking: ['drummerless', 'no drummer', 'without a drummer', 'without drums', 'no drums'],
  },
  keyboard: {
    es: 'piano ni teclados', said: 'pianos?|pianistas?|teclados?|tecladistas?|keyboards?|organos?|organ',
    credit: /\b(?:piano|pianist|pianista|keyboards?|keyboardist|teclados?|tecladista|teclista|[oó]rgano|(?:hammond |pipe )?organ|organist|mellotron|rhodes|wurlitzer|clavinet)\b/i,
    instead: [], lacking: ['no keyboards', 'without keyboards', 'no piano', 'without piano'],
  },
  synth: {
    es: 'sintetizadores', said: 'sintetizador(?:es)?|sintes?|synths?|synthesizers?',
    credit: /\b(?:synth(?:s|esi[sz]ers?)?|sintetizador(?:es)?|moog)\b/i,
    instead: ['acoustic'], lacking: ['no synthesizers', 'without synthesizers', 'no synths'],
  },
  sax: {
    es: 'saxofón', said: 'saxofon(?:es)?|saxos?|sax|saxophones?|saxofonistas?', credit: /\b(?:sax(?:es|o|os|ophones?|ophonist|of[oó]n(?:es)?|ofonista)?)\b/i, instead: [], lacking: ['no saxophone', 'without saxophone'],
  },
  brass: {
    es: 'vientos', said: 'vientos|bronces|trompetas?|trombon(?:es)?|brass|horns?|trumpets?|trombones?', credit: /\b(?:trumpet(?:er)?|trombon(?:e|ist)|horns?|brass|trompet(?:a|ista)|tromb[oó]n|tuba|metales)\b/i, instead: [], lacking: ['no horns', 'without horns'],
  },
  strings: {
    es: 'cuerdas', said: 'violin(?:es)?|violinistas?|violonchelos?|chelos?|cellos?|cuerdas|strings|fiddles?', credit: /\b(?:violin(?:s|ist)?|viol[ií]n(?:es)?|violinista|viola|cell(?:o|ist)|violonc?chelo|chelo|strings|fiddle)\b/i, instead: [], lacking: [],
  },
  accordion: {
    es: 'acordeón', said: 'acordeon(?:es)?|acordeonistas?|accordions?', credit: /\b(?:accordion(?:ist)?|acorde[oó]n|acordeonista|bandone[oó]n)\b/i, instead: ['digital', 'electronica'], lacking: ['no accordion', 'without accordion'],
  },
  flute: {
    es: 'flauta', said: 'flautas?|flautistas?|flutes?', credit: /\b(?:flut(?:e|es|ist)|flautist|flauta|flautista)\b/i, instead: [], lacking: [],
  },
  voice: {
    es: 'voz', said: 'voz|voces|cantantes?|vocal(?:es|s|ist)?|canto|singing|singers?', credit: /\b(?:vocals?|vocalist|voice|voz|voces|singer|cantante|rap(?:s|per|ping|ero|era)?|mcs?|emcee)\b/i,
    instead: ['instrumental'], lacking: ['instrumental band', 'instrumental rock band', 'instrumental group', 'no vocals', 'without vocals', 'no singer'],
  },
};
/** Una guitarra que no es eléctrica, y los vientos de madera que «vientos» también nombra. */
const ACOUSTIC = /\b(?:acoustic|classical|nylon[- ]string|spanish) guitars?\b|\bguitarras? (?:ac[uú]stica|cl[aá]sica|espa[nñ]ola|criolla)s?\b/gi;
const WOODWIND = /\b(?:clarinet(?:s|e|es|ist|ista)?|oboes?|bassoon|fagot|woodwinds?|reeds|wind instruments?|instrumentos de viento|vientos)\b/i;

/** ¿«Lead guitar» es lo que se pidió no oír? Es la única regla: la usan los integrantes, los créditos y tu IA. */
export const isSound = (played: string, ask: SoundAsk): boolean => {
  const text = ask.electric ? played.replace(ACOUSTIC, ' ') : played;
  return SOUNDS[ask.id].credit.test(text) || Boolean(ask.wide && (WOODWIND.test(text) || SOUNDS.sax.credit.test(text) || SOUNDS.flute.credit.test(text)));
};

export const SOUND_IDS = Object.keys(SOUNDS) as SoundId[];

/** «Guitarra eléctrica» no habla de música electrónica: el adjetivo va con el instrumento. */
const ADJECTIVE = '(?:\\s+(?:electric[oa]s?|acustic[oa]s?|criollas?|espanolas?|distorsionad[oa]s?|limpi[oa]s?|principal(?:es)?|ritmic[oa]s?|lider(?:es)?)(?:\\s+(?:y|e|ni|o|and|or|nor)\\s+(?:electric[oa]s?|acustic[oa]s?|criollas?|espanolas?|distorsionad[oa]s?|limpi[oa]s?))?)?';
const ENGLISH_ADJECTIVE = '(?:(?:electric|acoustic|distorted|heavy|lead|human|real|live)(?:\\s+(?:or|and|nor)\\s+(?:electric|acoustic))?\\s+)?';
const ANY_SOUND = SOUND_IDS.map((id) => SOUNDS[id].said).join('|');
const ONE = `${ENGLISH_ADJECTIVE}(?:${ANY_SOUND})${ADJECTIVE}`;
const DETERMINER = '(?:(?:un|una|unos|unas|el|la|los|las|ningun|ninguna|much[oa]s?|tant[oa]s?|demasiad[oa]s?|any|a|an|the)\\s+)?';
const AND = '(?:\\s*,\\s*|\\s+(?:y|e|ni|o|and|or|nor)\\s+)(?:sin\\s+|without\\s+|no\\s+)?';
const LIST = `${DETERMINER}${ONE}(?:${AND}${DETERMINER}${ONE})*`;
// «Con guitarra y sin batería»: lo que sigue a «sin» ya no es de lo que se quiere.
const LIST_WITH = LIST.replaceAll('(?:sin\\s+|without\\s+|no\\s+)?', '');
const at = (pattern: string) => new RegExp(`(?<![a-z0-9])(?:${pattern})(?![a-z0-9])`, 'g');

const WITHOUT = at(`(?:(?:pero|but|,)\\s+)?(?:(?:que|that)\\s+)?(?:sin|without|with no|(?:no|not)\\s+(?:(?:tengan?|lleven?|usen?|hayan?|haya|have|has|with|con)\\s+)?|nada de)\\s*(${LIST})`);
const LESS = /(?<![a-z0-9])(guitar|bass|drum|voice|vocal)s?less(?![a-z0-9])/g;
/** «Con guitarras»: solo se aparta de la frase cuando acompaña a otra cosa; «guitarra peruana» es el tema. */
const WITH = at(`(?:con|with)\\s+(${LIST_WITH})`);

const NUMBER = '(\\d{1,3}(?:[.,]\\d)?|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|diez|quince|veinte|media)';
const WORDS: Record<string, number> = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, diez: 10, quince: 15, veinte: 20, media: 0.5 };
const UNIT = '\\s*(minutos?|mins?|minutes?|segundos?|segs?|seconds?|horas?|hours?)';
const LASTS = '(?:(?:,|pero|but)\\s+)?(?:(?:que|that)\\s+)?(?:(?:duren|dure|duran|dura|last|con una duracion)\\s+)?(?:de\\s+)?';
const MORE = '(?:no menos de|no less than|(?<!no )mas de|mas largas? (?:de|que)|al menos|minimo|como minimo|(?<!not )over|(?<!no )more than|(?<!no )longer than|at least)';
/** «No más de», «que no duren más de», «que no pasen de»: un máximo, aunque diga «más». */
const NO_MORE = '(?:que\\s+|that\\s+)?(?:(?:no|not)\\s+(?:(?:duren?|sean?|last|be)\\s+)?(?:mas (?:largas? )?(?:de|que)|longer than|more than|over)|no (?:pasen?|superen?)(?: de)?(?: los)?)';
const LESS_THAN = `(?:${NO_MORE}|(?<!no )menos de|mas cortas? (?:de|que)|maximo|como maximo|hasta|under|(?<!no )less than|shorter than|up to)`;
const LENGTH_BETWEEN = at(`${LASTS}(?:entre|between)\\s+${NUMBER}\\s+(?:y|and|a|to)\\s+${NUMBER}${UNIT}`);
const LENGTH_MIN = at(`${LASTS}${MORE}\\s+${NUMBER}${UNIT}`);
const LENGTH_MAX = at(`${LASTS}${LESS_THAN}\\s+${NUMBER}${UNIT}`);
const LONG = /(?<![a-z0-9])(?:canciones|temas|piezas|songs|tracks)\s+(?:muy\s+)?(largas?|largos|cortas?|cortos|long|short)(?![a-z0-9])/g;

const BPM_BETWEEN = at('(?:(?:de|entre|a|from|between)\\s+)?(\\d{2,3})\\s*(?:y|a|and|to|-)\\s*(\\d{2,3})\\s*bpm');
const BPM_LIMIT = at('(?:(?:a|de|con)\\s+)?(no menos de|no mas de|no pasen? de|no superen? los|no more than|not over|mas de|sobre|over|above|al menos|menos de|bajo|under|below|hasta)\\s+(\\d{2,3})\\s*bpm');
const BPM_ONE = at('(?:(?:a|de|at|en|con|unos|around|sobre los)\\s+)*(\\d{2,3})\\s*bpm');
/** «Techno rápido»: sin cifra también es un tempo. Quien lee la frase dice si delante hay música o un nombre («Julieta Venegas lento»). */
const FAST = /(?<=[a-z0-9]\s)(?:muy\s+)?(?:rapid[oa]s?|veloz|veloces|acelerad[oa]s?|fast|uptempo)(?=\s*(?:$|,|(?:de|del|para|a|al|con|sin|en|y|pero|que|for|to|with|from|and)(?![a-z0-9])))/g;
const SLOW = /(?<=[a-z0-9]\s)(?:muy\s+)?(?:lent[oa]s?|slow|downtempo)(?=\s*(?:$|,|(?:de|del|para|a|al|con|sin|en|y|pero|que|for|to|with|from|and)(?![a-z0-9])))/g;

const NOT_LIVE = at('(?:(?:pero|but|,)\\s+)?(?:(?:que|that)\\s+)?(?:no|not|sin|without|excepto|nada)\\s+(?:(?:sean?|este?n?|de|versiones|grabaciones|canciones|are|is)\\s+)*(?:en vivo|en directo|live)|(?:grabad[oa]s?\\s+)?en estudio|studio (?:version|recording)s?|version(?:es)? de estudio');
const LIVE = at('(?:grabad[oa]s?\\s+|version(?:es)?\\s+|tocad[oa]s?\\s+)?(?:en vivo|en directo)|live (?:version|recording|performance)s?|recorded live');
/** «Hip hop con instrumentos en vivo» habla de cómo se tocó, no de un concierto. */
const PLAYED = /(?:instrumentos?|instruments?|banda|band)\s+(?:grabad[oa]s?\s+)?$/;

const MOODS = 'trist\\w*|melancolic\\w*|depresiv\\w*|sad|alegr\\w*|feliz|felices|happy|oscur\\w*|dark|agresiv\\w*|aggressive|ruidos\\w*|noisy|lent\\w*|slow|rapid\\w*|fast|aburrid\\w*|boring|romantic\\w*|cursi\\w*|bailable\\w*|pesad\\w*|heavy|suave\\w*|soft|tranquil\\w*|calm\\w*|intens\\w*|repetitiv\\w*|comercial\\w*';
const NOT_MOOD = at(`(?:(?:pero|but|,|y|and)\\s+)?(?:(?:que|that)\\s+)?(?:no|not|nada|sin ser|ni)\\s+(?:(?:sean?|suene?n?|son|es|are|be|tan|muy|too|so|demasiado)\\s+)*(${MOODS})(?:\\s+(?:ni|o|or)\\s+(${MOODS}))?`);
/** «No comercial» es una búsqueda de rarezas, y así la entiende el resto de Atlas. */
const RARE = /^comercial/;

const seconds = (n: string, unit: string): number => {
  const value = WORDS[n] ?? Number(n.replace(',', '.'));
  return Math.round(value * (/^s/.test(unit) ? 1 : /^h/.test(unit) ? 3600 : 60));
};

/** Modificadores de época o procedencia entre el estilo y «rápido»/«lento» («rock chileno rápido», «techno de los 80 rápido»). */
const TAIL_ERA = /\s+(?:(?:de|del|en|from|of|in)\s+)?(?:(?:la\s+decada\s+de\s+)?(?:los\s+|las\s+|the\s+)?(?:anos\s+)?)?(?:(?:19|20)\d{2}s?|[2-9]0s?|cincuenta|sesenta|setenta|ochenta|noventa|fifties|sixties|seventies|eighties|nineties)$/;
const TAIL_PLACE = /\s+(?:de|del|en|from|of|in)\s+(?:(?:la|el|los|las|the)\s+)?[a-z]+(?:\s+[a-z]+)?$/;
const TAIL_DEMONYM = /\s+(?:chilen[oa]|peruan[oa]|argentin[oa]|bolivian[oa]|colombian[oa]|mexican[oa]|venezolan[oa]|ecuatorian[oa]|uruguay[oa]|paraguay[oa]|brasilen[oa]|cuban[oa]|puertorriquen[oa]|dominican[oa]|espanol[a]?|portugues[a]?|frances[a]?|italian[oa]|aleman[a]?|ingles[a]?|escoces[a]?|irlandes[a]?|grieg[oa]|turc[oa]|rus[oa]|polac[oa]|hungar[oa]|ruman[oa]|japones[a]?|corean[oa]|chin[oa]|vietnamita|tailandes[a]?|indonesi[oa]|etiope|nigerian[oa]|senegales[a]?|maliense|marroqui|egipci[oa]|african[oa]|latinoamerican[oa]|andin[oa]|chilean|argentin(?:e|ian)|brazilian|peruvian|colombian|mexican|cuban|spanish|french|german|british|english|scottish|irish|italian|japanese|korean|chinese|african|ethiopian|nigerian|turkish|greek|russian|polish|swedish|finnish|american|canadian|australian)s?$/;
const styleBefore = (before: string, styled: (s: string) => boolean): boolean => {
  if (styled(before)) return true;
  let cur = before.trim();
  for (let i = 0; i < 2; i++) {
    const next = cur.replace(TAIL_ERA, '').replace(TAIL_DEMONYM, '').trim();
    const peeled = next !== cur ? next : cur.replace(TAIL_PLACE, '').trim();
    if (!peeled || peeled === cur) break;
    if (styled(peeled)) return true;
    cur = peeled;
  }
  return false;
};

const ELECTRIC_AND_ACOUSTIC = /\b(?:electric[oa]?s?\s+(?:y|e|ni|o|and|or|nor)\s+acustic[oa]?s?|acustic[oa]?s?\s+(?:y|e|ni|o|and|or|nor)\s+electric[oa]?s?|electric\s+(?:and|or|nor)\s+acoustic|acoustic\s+(?:and|or|nor)\s+electric|guitarra?s?\s+acustic[oa]s?|acoustic\s+guitars?)\b/;

const readSounds = (list: string): SoundAsk[] => {
  const out: SoundAsk[] = [];
  for (const id of SOUND_IDS) {
    const hit = new RegExp(`(?<![a-z0-9])(electric\\s+)?(?:${SOUNDS[id].said})(\\s+electric[oa]s?)?(?![a-z0-9])`).exec(list);
    // «Sin guitarra eléctrica ni acústica» excluye ambas variantes: vale la exclusión general de guitarra.
    const electricOnly = id === 'guitar' && Boolean(hit?.[1] || hit?.[2]) && !ELECTRIC_AND_ACOUSTIC.test(list);
    if (hit) out.push({ id, ...(electricOnly ? { electric: true } : {}), ...(id === 'brass' && /(?<![a-z0-9])vientos/.test(list) ? { wide: true } : {}) });
  }
  return out;
};

export interface ReadConditions {
  conditions?: Conditions;
  /** Los trozos de la frase que ya quedan explicados y no deben buscarse como palabras. */
  spans: Array<[number, number]>;
}

/**
 * Lee las condiciones de una frase ya normalizada (minúsculas y sin tildes, con el mismo largo).
 * `styled`: si lo que hay antes de «rápido» es un estilo o «canciones» y no un nombre.
 */
export function readConditions(norm: string, styled: (before: string) => boolean = () => true): ReadConditions {
  const spans: Array<[number, number]> = [];
  const found: Conditions = { without: [], with: [], notMood: [] };
  const free = (a: number, b: number) => !spans.some(([x, y]) => a < y && b > x);
  const each = (re: RegExp, use: (m: RegExpMatchArray) => boolean | void) => {
    for (const m of norm.matchAll(re)) {
      const end = m.index! + m[0].length;
      if (free(m.index!, end) && use(m) !== false) spans.push([m.index!, end]);
    }
  };
  /** Con la frase entera no queda nada que buscar: «Sin guitarra» a secas puede ser un título. */
  const alone = (m: RegExpMatchArray) => !(norm.slice(0, m.index) + norm.slice(m.index! + m[0].length)).replace(/[^a-z0-9]/g, '');
  const put = (list: SoundAsk[], more: SoundAsk[]) => { for (const s of more) if (!list.some((o) => o.id === s.id)) list.push(s); };

  each(WITHOUT, (m) => { if (alone(m)) return false; put(found.without, readSounds(m[1])); });
  each(LESS, (m) => { put(found.without, [{ id: m[1] === 'drum' ? 'drums' : m[1] === 'vocal' ? 'voice' : (m[1] as SoundId) }]); });
  // Lo que se pide «con» algo no se aparta: además de comprobarse, hay que buscarlo.
  for (const m of norm.matchAll(WITH)) if (free(m.index, m.index + m[0].length)) put(found.with, readSounds(m[1]).filter((s) => !found.without.some((o) => o.id === s.id)));

  each(LENGTH_BETWEEN, (m) => { found.length = { min: seconds(m[1], m[3]), max: seconds(m[2], m[3]) }; });
  each(LENGTH_MAX, (m) => { found.length = { ...found.length, max: seconds(m[1], m[2]) }; });
  each(LENGTH_MIN, (m) => { found.length = { ...found.length, min: seconds(m[1], m[2]) }; });
  if (!found.length) each(LONG, (m) => { found.length = /^(?:larg|long)/.test(m[1]) ? { min: 420 } : { max: 150 }; });

  each(BPM_BETWEEN, (m) => { found.bpm = { min: Math.min(+m[1], +m[2]), max: Math.max(+m[1], +m[2]) }; });
  each(BPM_LIMIT, (m) => { found.bpm = /^(?:no menos|mas|sobre|over|above|al)/.test(m[1]) ? { min: +m[2] } : { max: +m[2] }; });
  each(BPM_ONE, (m) => { found.bpm = { min: +m[1] - 6, max: +m[1] + 6 }; });

  each(NOT_MOOD, (m) => {
    const moods = [m[1], m[2]].filter((w): w is string => Boolean(w) && !RARE.test(w));
    if (!moods.length || alone(m)) return false;
    found.notMood.push(...moods);
  });
  if (!found.bpm) {
    each(FAST, (m) => { if (!styleBefore(norm.slice(0, m.index), styled)) return false; found.bpm = { min: 125 }; });
    each(SLOW, (m) => { if (!styleBefore(norm.slice(0, m.index), styled)) return false; found.bpm = { max: 92 }; });
  } else {
    // «Rápido a 150 bpm»: la cifra ya lo dice.
    each(FAST, () => undefined);
    each(SLOW, () => undefined);
  }

  each(NOT_LIVE, (m) => { if (alone(m)) return false; found.live = false; });
  if (found.live === undefined) each(LIVE, (m) => { if (alone(m) || PLAYED.test(norm.slice(0, m.index))) return false; found.live = true; });

  const any = found.without.length || found.with.length || found.length || found.bpm || found.live !== undefined || found.notMood.length;
  return any ? { conditions: found, spans } : { spans: [] };
}

const minutes = (s: number): string => (s % 60 === 0 ? `${s / 60} ${s === 60 ? 'minuto' : 'minutos'}` : s < 120 ? `${s} segundos` : `${Math.floor(s / 60)} min ${s % 60} s`);
const range = (r: Range, say: (n: number) => string): string =>
  r.min !== undefined && r.max !== undefined ? `entre ${say(r.min)} y ${say(r.max)}` : r.min !== undefined ? `más de ${say(r.min)}` : `menos de ${say(r.max!)}`;

const soundName = (s: SoundAsk): string => (s.electric ? `${SOUNDS[s.id].es} eléctricas` : SOUNDS[s.id].es);

/** Cada condición en palabras: «sin guitarras», «más de 10 minutos». Para la nota, los chips y tu IA. */
export function describeConditions(c: Conditions | undefined): string[] {
  if (!c) return [];
  return [
    ...c.without.map((s) => (s.id === 'voice' ? 'instrumental, sin voz' : `sin ${soundName(s)}`)),
    ...c.with.map((s) => `con ${soundName(s).replace(' ni ', ' o ')}`),
    ...(c.length ? [range(c.length, minutes)] : []),
    ...(c.bpm ? [`${range(c.bpm, String)} BPM`] : []),
    ...(c.live === undefined ? [] : [c.live ? 'grabada en vivo' : 'que no sea en vivo']),
    ...c.notMood.map((m) => `que no sea ${m.replace(/^melancolic/, 'melancólic').replace(/^romantic/, 'romántic').replace(/^rapid/, 'rápid')}`),
  ];
}

/** ¿Hay algo que un dato pueda contradecir? El ánimo es una opinión: se le pide a la IA, pero no se comprueba. */
export const isCheckable = (c: Conditions | undefined): c is Conditions => Boolean(c && (c.without.length || c.length || c.bpm || c.live !== undefined));
