/**
 * Atlas de escenas: para cada país, algunas escenas/géneros característicos (y otros menos obvios).
 * Sirve para explorar un país sin IA: cada escena trae términos de búsqueda para YouTube Music
 * y etiquetas de MusicBrainz para encontrar artistas reales de ahí.
 */
export interface Scene {
  label: string;
  /** Lo que se busca en YouTube Music (sin el nombre del país; se añade solo si hace falta). */
  query: string;
  /** Etiquetas (en inglés) de MusicBrainz. */
  tags: string[];
}

const s = (label: string, query: string, tags: string[] = []): Scene => ({ label, query, tags });

export const SCENES: Record<string, Scene[]> = {
  // ── Sudamérica ──
  AR: [s('Tango nuevo', 'tango electrónico argentino', ['tango', 'electrotango']), s('Chamamé', 'chamamé', ['chamamé']), s('Rock nacional', 'rock nacional argentino 80s', ['rock nacional']), s('Cumbia villera', 'cumbia villera', ['cumbia villera']), s('Folklore experimental', 'folklore argentino experimental', ['folk', 'experimental'])],
  BO: [s('Morenada', 'morenada bolivia', ['morenada']), s('Música andina', 'música andina boliviana charango', ['andean']), s('Cumbia boliviana', 'cumbia boliviana', ['cumbia'])],
  BR: [s('Tropicália', 'tropicália', ['tropicália']), s('Baile funk', 'funk carioca mandelão', ['baile funk', 'funk carioca']), s('Forró', 'forró pé de serra', ['forró']), s('MPB setentera', 'mpb anos 70', ['mpb']), s('Manguebeat', 'manguebeat', ['manguebeat']), s('Samba-rock', 'samba rock', ['samba-rock'])],
  CL: [s('Nueva canción', 'nueva canción chilena', ['nueva canción']), s('Cumbia chilena', 'cumbia chilena', ['cumbia']), s('Post-punk chileno', 'post punk chileno', ['post-punk', 'new wave']), s('Electrónica mínima', 'minimal techno chile', ['minimal techno', 'electronic']), s('Rock chileno 80s', 'rock chileno ochentas', ['rock'])],
  CO: [s('Champeta', 'champeta', ['champeta']), s('Cumbia colombiana', 'cumbia colombiana clásica', ['cumbia']), s('Vallenato', 'vallenato', ['vallenato']), s('Currulao', 'currulao marimba pacífico', ['currulao']), s('Salsa caleña', 'salsa caleña', ['salsa'])],
  EC: [s('Pasillo', 'pasillo ecuatoriano', ['pasillo']), s('Bomba del Chota', 'bomba del chota', ['bomba']), s('Rockola', 'música rockolera ecuador', [])],
  PY: [s('Polca paraguaya', 'polca paraguaya arpa', ['polka']), s('Guarania', 'guarania', ['guarania'])],
  PE: [s('Chicha', 'chicha peruana', ['chicha', 'cumbia']), s('Cumbia amazónica', 'cumbia amazónica psicodélica', ['cumbia', 'psychedelic']), s('Huayno', 'huayno', ['huayno']), s('Música criolla', 'vals criollo peruano', ['música criolla']), s('Rock peruano 60s', 'rock peruano años 60 garage', ['garage rock'])],
  UY: [s('Candombe', 'candombe', ['candombe']), s('Murga', 'murga uruguaya', ['murga']), s('Rock uruguayo', 'rock uruguayo 60s', ['rock'])],
  VE: [s('Joropo', 'joropo llanero', ['joropo']), s('Gaita zuliana', 'gaita zuliana', ['gaita']), s('Salsa venezolana', 'salsa venezolana 70s', ['salsa'])],

  // ── Norte, Centroamérica y Caribe ──
  CU: [s('Son cubano', 'son cubano', ['son cubano']), s('Timba', 'timba cubana', ['timba']), s('Filin', 'filin cubano', ['filin']), s('Rumba', 'rumba guaguancó', ['rumba'])],
  DO: [s('Bachata', 'bachata clásica', ['bachata']), s('Merengue típico', 'merengue típico perico ripiao', ['merengue']), s('Dembow', 'dembow dominicano', ['dembow'])],
  HT: [s('Kompa', 'kompa haitiano', ['kompa']), s('Rara', 'rara haiti', ['rara']), s('Twoubadou', 'twoubadou', [])],
  JM: [s('Rocksteady', 'rocksteady', ['rocksteady']), s('Dub', 'dub jamaica', ['dub']), s('Mento', 'mento jamaica', ['mento']), s('Dancehall 80s', 'dancehall 80s', ['dancehall'])],
  MX: [s('Son jarocho', 'son jarocho', ['son jarocho']), s('Cumbia sonidera', 'cumbia sonidera', ['cumbia']), s('Rock rupestre', 'rock rupestre', ['rock']), s('Nortec', 'nortec collective', ['electronic']), s('Corridos tumbados', 'corridos tumbados', ['corridos'])],
  PA: [s('Típico panameño', 'música típica panameña acordeón', []), s('Reggae en español', 'reggae en español panamá', ['reggae'])],
  PR: [s('Bomba y plena', 'bomba plena puerto rico', ['plena']), s('Salsa brava', 'salsa brava', ['salsa']), s('Reggaetón temprano', 'underground reggaeton 90s', ['reggaeton'])],
  TT: [s('Calypso', 'calypso trinidad', ['calypso']), s('Soca', 'soca', ['soca']), s('Steelpan', 'steelpan', ['steelpan'])],
  GT: [s('Marimba', 'marimba guatemala', ['marimba'])],
  NI: [s('Palo de mayo', 'palo de mayo nicaragua', [])],
  CA: [s('Indie de Montreal', 'montreal indie rock', ['indie rock']), s('Música inuit', 'inuit throat singing', ['inuit']), s('Folk acadiano', 'acadian folk', ['folk'])],
  US: [s('Delta blues', 'delta blues', ['delta blues']), s('Zydeco', 'zydeco', ['zydeco']), s('Footwork', 'chicago footwork', ['footwork']), s('Appalachian folk', 'appalachian folk', ['appalachian']), s('Spiritual jazz', 'spiritual jazz', ['spiritual jazz']), s('Chicano soul', 'chicano soul', ['chicano soul'])],

  // ── Europa ──
  AL: [s('Iso-polifonía', 'albanian iso polyphony', ['polyphony'])],
  AT: [s('Wienerlied', 'wienerlied', []), s('Austropop', 'austropop', ['austropop'])],
  BE: [s('New beat', 'new beat belgium', ['new beat']), s('EBM belga', 'belgian ebm', ['ebm'])],
  BG: [s('Coro búlgaro', 'bulgarian voices choir', ['bulgarian folk']), s('Chalga', 'chalga', ['chalga'])],
  HR: [s('Klapa', 'klapa', ['klapa'])],
  CZ: [s('Underground checo', 'czech underground plastic people', ['psychedelic rock'])],
  DK: [s('Rock danés 70s', 'danish prog rock 70s', ['progressive rock'])],
  EE: [s('Regilaul', 'estonian runo song', ['folk'])],
  FI: [s('Humppa', 'humppa', ['humppa']), s('Iskelmä', 'iskelmä', ['iskelmä']), s('Jazz finlandés', 'finnish jazz 70s', ['jazz'])],
  FR: [s('Yé-yé', 'yé-yé', ['yé-yé']), s('Chanson', 'chanson française 60s', ['chanson']), s('French touch', 'french touch house', ['french house']), s('Cold wave', 'cold wave française', ['cold wave'])],
  DE: [s('Krautrock', 'krautrock', ['krautrock']), s('Neue Deutsche Welle', 'neue deutsche welle', ['neue deutsche welle']), s('Techno berlinés', 'berlin techno', ['techno']), s('Schlager raro', 'schlager 70s', ['schlager'])],
  GR: [s('Rebetiko', 'rebetiko', ['rebetiko']), s('Laïko', 'laiko', ['laïko']), s('Psicodelia griega', 'greek psych rock 70s', ['psychedelic rock'])],
  HU: [s('Táncház', 'hungarian folk táncház', ['folk']), s('Beat húngaro', 'hungarian beat 60s', ['beat'])],
  IS: [s('Post-rock islandés', 'icelandic post rock', ['post-rock']), s('Rímur', 'rímur', ['folk'])],
  IE: [s('Sean-nós', 'sean nós singing', ['irish traditional']), s('Folk irlandés 70s', 'irish folk rock 70s', ['folk rock'])],
  IT: [s('Italo disco', 'italo disco', ['italo disco']), s('Prog italiano', 'rock progressivo italiano', ['progressive rock']), s('Library italiana', 'italian library music', ['library music']), s('Canzone napoletana', 'canzone napoletana', [])],
  LT: [s('Sutartinės', 'sutartinės', ['folk'])],
  NL: [s('Gabber', 'gabber hardcore', ['gabber']), s('Nederbeat', 'nederbeat 60s', ['beat'])],
  NO: [s('Black metal', 'norwegian black metal', ['black metal']), s('Joik', 'sami joik', ['joik']), s('Jazz nórdico', 'ECM norwegian jazz', ['jazz'])],
  PL: [s('Jazz polaco', 'polish jazz 60s', ['jazz']), s('Disco polo', 'disco polo', ['disco polo'])],
  PT: [s('Fado', 'fado', ['fado']), s('Música de intervención', 'música de intervenção portugal', ['folk']), s('Kuduro lisboeta', 'príncipe discos batida', ['kuduro'])],
  RO: [s('Manele', 'manele', ['manele']), s('Lăutari', 'lautari taraf', ['romani'])],
  RS: [s('Turbo-folk', 'turbo folk', ['turbo-folk']), s('Trompetas balcánicas', 'serbian brass band guča', ['balkan brass'])],
  RU: [s('Canto difónico (Tuvá)', 'tuvan throat singing', ['throat singing']), s('Post-punk ruso', 'russian post punk', ['post-punk']), s('Bard', 'soviet bard songs', ['bard']), s('Synth soviético', 'soviet synth 80s', ['synthpop'])],
  ES: [s('Flamenco nuevo', 'nuevo flamenco', ['flamenco']), s('Movida madrileña', 'movida madrileña', ['new wave']), s('Rumba catalana', 'rumba catalana', ['rumba']), s('Bakalao', 'ruta del bakalao', ['techno'])],
  SE: [s('Proggg sueco', 'swedish progg 70s', ['progressive rock']), s('Nyckelharpa', 'nyckelharpa', ['folk'])],
  CH: [s('Yodel', 'swiss yodel', ['yodel'])],
  TR: [s('Anatolian rock', 'anadolu rock', ['anatolian rock']), s('Arabesk', 'arabesk', ['arabesk']), s('Saz psicodélico', 'turkish psych 70s', ['psychedelic rock'])],
  UA: [s('Polifonía ucraniana', 'ukrainian polyphonic folk', ['folk']), s('Electrónica de Kiev', 'kyiv techno', ['techno'])],
  GB: [s('Northern soul', 'northern soul', ['northern soul']), s('Jungle', 'jungle 94', ['jungle']), s('Folk británico', 'british folk 70s', ['folk']), s('Grime', 'grime', ['grime']), s('Post-punk', 'post punk 1980', ['post-punk'])],
  GE: [s('Polifonía georgiana', 'georgian polyphony', ['polyphony'])],
  AM: [s('Duduk', 'armenian duduk', ['folk']), s('Jazz armenio', 'armenian jazz', ['jazz'])],
  AZ: [s('Mugam', 'azerbaijani mugham', ['mugham'])],

  // ── África ──
  DZ: [s('Raï', 'raï', ['raï']), s('Chaâbi', 'chaabi algérien', ['chaabi'])],
  AO: [s('Semba', 'semba angola', ['semba']), s('Kuduro', 'kuduro', ['kuduro'])],
  BJ: [s('Vodún funk', 'benin vodun funk 70s orchestre poly rythmo', ['afro-funk'])],
  BF: [s('Música mandinga', 'burkina faso balafon', ['folk'])],
  CM: [s('Makossa', 'makossa', ['makossa']), s('Bikutsi', 'bikutsi', ['bikutsi'])],
  CV: [s('Morna', 'morna', ['morna']), s('Funaná', 'funaná', ['funaná'])],
  CD: [s('Rumba congoleña', 'rumba congolaise', ['soukous']), s('Soukous', 'soukous', ['soukous'])],
  CI: [s('Coupé-décalé', 'coupé décalé', ['coupé-décalé']), s('Zouglou', 'zouglou', ['zouglou'])],
  EG: [s('Mahraganat', 'mahraganat', ['mahraganat']), s('Tarab', 'egyptian tarab', ['arabic classical'])],
  ET: [s('Ethio-jazz', 'ethio jazz', ['ethio-jazz']), s('Éthiopiques', 'ethiopiques', ['ethiopian'])],
  GH: [s('Highlife', 'highlife', ['highlife']), s('Burger-highlife', 'burger highlife', ['highlife']), s('Hiplife', 'hiplife', ['hiplife'])],
  GN: [s('Orquestas de Guinea', 'bembeya jazz national', ['afro-cuban'])],
  KE: [s('Benga', 'benga kenya', ['benga']), s('Gengetone', 'gengetone', ['gengetone'])],
  MG: [s('Salegy', 'salegy', ['salegy']), s('Valiha', 'valiha', ['folk'])],
  ML: [s('Blues del desierto', 'desert blues mali', ['desert blues']), s('Wassoulou', 'wassoulou', ['wassoulou'])],
  MA: [s('Gnawa', 'gnawa', ['gnawa']), s('Chaabi marroquí', 'chaabi marocain', ['chaabi'])],
  MZ: [s('Marrabenta', 'marrabenta', ['marrabenta'])],
  NE: [s('Guitarra tuareg', 'tuareg guitar niger', ['tishoumaren'])],
  NG: [s('Afrobeat', 'afrobeat fela era', ['afrobeat']), s('Jùjú', 'juju music', ['jùjú']), s('Fuji', 'fuji music', ['fuji']), s('Disco nigeriano', 'nigerian disco 80s', ['disco']), s('Alté', 'alté nigeria', ['alté'])],
  SN: [s('Mbalax', 'mbalax', ['mbalax']), s('Afro-cubano senegalés', 'orchestra baobab', ['afro-cuban'])],
  ZA: [s('Amapiano', 'amapiano', ['amapiano']), s('Gqom', 'gqom', ['gqom']), s('Kwaito', 'kwaito', ['kwaito']), s('Bubblegum', 'south african bubblegum 80s', ['bubblegum']), s('Mbaqanga', 'mbaqanga', ['mbaqanga'])],
  SD: [s('Pop sudanés', 'sudanese music 70s', [])],
  TZ: [s('Bongo flava', 'bongo flava', ['bongo flava']), s('Taarab', 'taarab zanzibar', ['taarab']), s('Singeli', 'singeli', ['singeli'])],
  UG: [s('Electrónica de Kampala', 'nyege nyege tapes', ['electronic'])],
  ZM: [s('Zamrock', 'zamrock', ['zamrock'])],
  ZW: [s('Chimurenga', 'chimurenga', ['chimurenga']), s('Mbira', 'mbira', ['mbira']), s('Sungura', 'sungura', ['sungura'])],
  SO: [s('Funk somalí', 'somali funk 70s', ['funk'])],

  // ── Asia ──
  AF: [s('Pop afgano 70s', 'afghan pop 70s', [])],
  BD: [s('Baul', 'baul gaan', ['baul'])],
  KH: [s('Rock jemer 60s', 'cambodian rock 60s', ['cambodian rock'])],
  CN: [s('Shidaiqu', 'shanghai jazz 1930s', ['c-pop']), s('Rock chino 90s', 'chinese rock 90s', ['rock']), s('Música del Tíbet', 'tibetan folk songs', ['tibetan'])],
  IN: [s('Qawwali', 'qawwali', ['qawwali']), s('Bollywood funk', 'bollywood funk 70s', ['filmi']), s('Carnática', 'carnatic', ['carnatic']), s('Baile de Goa', 'goa trance', ['goa trance'])],
  ID: [s('Dangdut', 'dangdut', ['dangdut']), s('Gamelan', 'gamelan', ['gamelan']), s('Funkot', 'funkot', ['funkot']), s('Pop indonesio 70s', 'indonesian pop 70s', [])],
  IR: [s('Pop persa pre-1979', 'persian pop 70s googoosh era', ['persian pop']), s('Música clásica persa', 'persian classical setar', ['persian classical'])],
  IQ: [s('Maqam iraquí', 'iraqi maqam', ['maqam'])],
  IL: [s('Mizrahi', 'mizrahi music', ['mizrahi'])],
  JP: [s('City pop', 'city pop', ['city pop']), s('Enka', 'enka', ['enka']), s('Shibuya-kei', 'shibuya-kei', ['shibuya-kei']), s('Noise japonés', 'japanoise', ['noise']), s('Kankyō ongaku', 'kankyō ongaku', ['ambient'])],
  KZ: [s('Dombra', 'kazakh dombra', ['folk'])],
  KG: [s('Komuz', 'kyrgyz komuz', ['folk'])],
  LB: [s('Pop árabe clásico', 'lebanese music 60s', ['arabic'])],
  MY: [s('Pop yeh-yeh', 'pop yeh yeh malaysia', ['pop'])],
  MN: [s('Canto difónico', 'khöömii mongolia', ['throat singing']), s('Rock mongol', 'mongolian folk metal', ['folk metal']), s('Hip hop mongol', 'mongolian hip hop', ['hip hop'])],
  MM: [s('Saung gauk', 'burmese harp saung', ['folk'])],
  NP: [s('Folk nepalí', 'nepali folk song', ['folk'])],
  KP: [s('Pop norcoreano', 'moranbong band', [])],
  KR: [s('Psicodelia coreana', 'shin jung hyun psychedelic', ['psychedelic rock']), s('Trot', 'trot', ['trot']), s('Pansori', 'pansori', ['pansori']), s('Indie coreano', 'korean indie', ['indie'])],
  PK: [s('Qawwali', 'nusrat qawwali', ['qawwali']), s('Pop paquistaní 80s', 'pakistani pop 80s', [])],
  PH: [s('OPM', 'opm 70s', ['opm']), s('Kundiman', 'kundiman', [])],
  SA: [s('Khaliji', 'khaliji', ['khaliji'])],
  SY: [s('Dabke', 'dabke', ['dabke'])],
  TW: [s('Hokkien pop', 'taiwanese hokkien pop', ['hokkien pop'])],
  TH: [s('Molam', 'molam', ['mor lam']), s('Luk thung', 'luk thung', ['luk thung'])],
  UZ: [s('Shashmaqam', 'shashmaqam', ['maqam']), s('Estrada uzbeka', 'uzbek estrada 70s', [])],
  VN: [s('Pop saigonés 60s', 'saigon 60s pop', []), s('Vọng cổ', 'vọng cổ', [])],
  YE: [s('Música yemení', 'yemeni music oud', [])],

  // ── Oceanía ──
  AU: [s('Pub rock australiano', 'aussie pub rock', ['pub rock']), s('Música aborigen', 'yolngu songs', ['indigenous australian']), s('Psicodelia australiana', 'australian psych', ['psychedelic rock'])],
  NZ: [s('Dunedin sound', 'dunedin sound', ['dunedin sound']), s('Música maorí', 'maori music', ['maori'])],
  PG: [s('Stringband', 'papua new guinea stringband', [])],
  FJ: [s('Música fiyiana', 'fijian music', [])],
  WS: [s('Pop samoano', 'samoan music', [])],
};

/** Escenas sorpresa para cuando no eliges nada: rarezas de todas partes. */
export function randomSceneSeeds(count: number, random: () => number = Math.random): Array<{ countryCode: string; scene: Scene }> {
  const pairs = Object.entries(SCENES).flatMap(([countryCode, scenes]) => scenes.map((scene) => ({ countryCode, scene })));
  const picked: Array<{ countryCode: string; scene: Scene }> = [];
  const usedCountries = new Set<string>();
  let guard = 0;
  while (picked.length < count && guard++ < 500) {
    const pair = pairs[Math.floor(random() * pairs.length)];
    if (usedCountries.has(pair.countryCode)) continue;
    usedCountries.add(pair.countryCode);
    picked.push(pair);
  }
  return picked;
}
