import { describe, expect, it } from 'vitest';
import { interpret } from '@/lib/interpret';

describe('interpret (intérprete heurístico sin IA)', () => {
  it('"rock sin guitarras": estilo + avoid de guitarra', () => {
    const r = interpret('rock sin guitarras');
    expect(r.tags).toContain('rock');
    expect(r.avoid).toEqual(expect.arrayContaining(['guitar', 'guitarra']));
    expect(r.instruments).not.toContain('guitarra'); // negado: no cuenta como instrumento
    expect(r.summary).toContain('sin guitarras');
    expect(r.queries[0]).toMatch(/rock/);
  });

  it('"música para escuchar mientras hago aseo": actividad aseo, ánimo bailable, estilos genéricos', () => {
    const r = interpret('música para escuchar mientras hago aseo');
    expect(r.activity).toBe('aseo');
    expect(r.mood).toBe('baile');
    expect(r.tags).toEqual(expect.arrayContaining(['funk', 'disco']));
    expect(r.queries.some((q) => /funk|disco|cumbia|soul/.test(q))).toBe(true);
    expect(r.queries.join(' ')).not.toMatch(/limpiar/);
  });

  it('"rock con zampoñas": Andes, instrumento y queries del ejemplo', () => {
    const r = interpret('rock con zampoñas');
    expect(r.countries).toEqual(expect.arrayContaining(['BO', 'PE']));
    expect(r.instruments).toEqual(['zampoña']);
    expect(r.queries).toEqual(['rock andino zampoña', 'rock zampoña', 'rock fusión andina', 'andean rock pan flute']);
    expect(r.chips).toEqual(expect.arrayContaining(['Rock', 'Zampoña', 'Andes']));
    expect(r.summary).toBe('Rock, con zampoña (Andes: Bolivia, Perú)');
  });

  it('"cumbia psicodélica peruana de los 70": estilo, modificador, país y década', () => {
    const r = interpret('cumbia psicodélica peruana de los 70');
    expect(r.countries).toEqual(['PE']);
    expect(r.decade).toBe('1970');
    expect(r.tags).toEqual(expect.arrayContaining(['cumbia', 'psychedelic']));
    // Se busca con el gentilicio escrito, como titula la gente sus vídeos y listas.
    expect(r.queries[0]).toBe('cumbia psych peruana años 70');
    expect(r.queries.length).toBeGreaterThanOrEqual(3);
  });

  it('"jazz etíope" → ET', () => {
    const r = interpret('jazz etíope');
    expect(r.countries).toEqual(['ET']);
    expect(r.tags).toContain('jazz');
    expect(r.queries).toContain('ethio jazz');
  });

  it('"algo tranquilo para estudiar": mood calma, actividad y estilos instrumentales', () => {
    const r = interpret('algo tranquilo para estudiar');
    expect(r.mood).toBe('calma');
    expect(r.activity).toBe('estudiar');
    expect(r.tags).toEqual(expect.arrayContaining(['ambient']));
    expect(r.queries.some((q) => /ambient|lo-fi|jazz instrumental|piano/.test(q))).toBe(true);
  });

  it('"punk chileno ochentero": CL y 1980', () => {
    const r = interpret('punk chileno ochentero');
    expect(r.countries).toEqual(['CL']);
    expect(r.decade).toBe('1980');
    expect(r.tags).toContain('punk');
    expect(r.queries[0]).toBe('punk chileno años 80');
  });

  it('"música japonesa rara": JP, mood raro y escenas del país', () => {
    const r = interpret('música japonesa rara');
    expect(r.countries).toContain('JP');
    expect(r.mood).toBe('raro');
    expect(r.queries.length).toBeGreaterThanOrEqual(3);
  });

  it('"electrónica con kora": África occidental', () => {
    const r = interpret('electrónica con kora');
    expect(r.countries).toEqual(expect.arrayContaining(['ML', 'SN']));
    expect(r.countries.length).toBeLessThanOrEqual(4);
    expect(r.tags).toContain('electronic');
    expect(r.queries.some((q) => q.includes('kora'))).toBe(true);
  });

  it('"canciones de cuna de Mongolia": lullaby + MN', () => {
    const r = interpret('canciones de cuna de Mongolia');
    expect(r.countries).toEqual(['MN']);
    expect(r.tags).toContain('lullaby');
    expect(r.queries.some((q) => /lullaby/.test(q))).toBe(true);
  });

  it('"metal en sardo": idioma → IT y query con "en sardo"', () => {
    const r = interpret('metal en sardo');
    expect(r.countries).toEqual(['IT']);
    expect(r.tags).toContain('metal');
    expect(r.queries[0]).toBe('metal en sardo');
  });

  it('"para correr": actividad correr, mood intenso', () => {
    const r = interpret('para correr');
    expect(r.activity).toBe('correr');
    expect(r.mood).toBe('intenso');
    expect(r.confidence).toBeGreaterThan(0);
  });

  it('"para una cena con amigos": actividad cena con estilos de mesa', () => {
    const r = interpret('para una cena con amigos');
    expect(r.activity).toBe('cena');
    expect(r.tags).toEqual(expect.arrayContaining(['bossa nova', 'jazz']));
  });

  it('"boleros tristes": bolero + sensación triste', () => {
    const r = interpret('boleros tristes');
    expect(r.tags).toContain('bolero');
    expect(r.chips).toContain('Melancolía');
    expect(r.queries[0]).toBe('bolero triste');
  });

  it('"hip hop en quechua": PE, BO, EC', () => {
    const r = interpret('hip hop en quechua');
    expect(r.countries).toEqual(['PE', 'BO', 'EC']);
    expect(r.tags).toContain('hip hop');
    expect(r.queries[0]).toBe('hip hop en quechua');
  });

  it('frase sin sentido: confianza 0 y queries = [texto]', () => {
    const r = interpret('  asdf qwer zxcv ');
    expect(r.confidence).toBe(0);
    expect(r.queries).toEqual(['asdf qwer zxcv']);
    expect(r.summary).toBe('');
    expect(r.countries).toEqual([]);
  });

  it('"indie rock" no marca India; "indio" sí', () => {
    expect(interpret('indie rock').countries).toEqual([]);
    expect(interpret('música de India').countries).toEqual(['IN']);
    expect(interpret('rock indio').countries).toEqual(['IN']);
  });

  it('"chile" y "chileno" ambos dan CL; no hay confusión con palabras parecidas', () => {
    expect(interpret('rock de Chile').countries).toEqual(['CL']);
    expect(interpret('rock chileno').countries).toEqual(['CL']);
    expect(interpret('guinea ecuatorial').countries).toEqual(['GQ']);
    expect(interpret('nigeriano').countries).toEqual(['NG']);
  });

  it('gentilicios en género y número', () => {
    for (const [t, c] of [
      ['cantantes peruanas', 'PE'], ['bandas japonesas', 'JP'], ['un músico mongol', 'MN'],
      ['folk islandés', 'IS'], ['pop sueco', 'SE'], ['jazz francés', 'FR'], ['rock brasileño', 'BR'],
      ['música turca', 'TR'], ['bandas malienses', 'ML'], ['hip hop coreano', 'KR'],
    ] as const) {
      expect(interpret(t).countries, t).toContain(c);
    }
  });

  it('décadas en distintas formas', () => {
    expect(interpret('rock años 70').decade).toBe('1970');
    expect(interpret('funk setentero').decade).toBe('1970');
    expect(interpret('pop de los 80').decade).toBe('1980');
    expect(interpret('noventera').decade).toBe('1990');
    expect(interpret('disco 1985').decade).toBe('1980');
    expect(interpret('indie 2000s').decade).toBe('2000');
    expect(interpret('electrónica dosmilera').decade).toBe('2000');
    expect(interpret('rock 90s').decade).toBe('1990');
    expect(interpret('ochenta canciones').decade).toBeUndefined(); // "ochenta" suelto es un número
  });

  it('instrumentos con región', () => {
    expect(interpret('música con sitar').countries).toEqual(['IN']);
    expect(interpret('koto y shakuhachi').countries).toEqual(['JP']);
    expect(interpret('tango con bandoneón').countries).toEqual(expect.arrayContaining(['AR', 'UY']));
    expect(interpret('gamelán').countries).toEqual(['ID']);
    expect(interpret('steel drum').countries).toEqual(['TT']);
    expect(interpret('oud').countries).toEqual(expect.arrayContaining(['EG', 'LB']));
    expect(interpret('acordeón').countries).toEqual([]); // ambiguo: sin país
    expect(interpret('acordeón').instruments).toEqual(['acordeón']);
  });

  it('país explícito manda sobre los países implícitos del instrumento', () => {
    expect(interpret('rock peruano con zampoña').countries).toEqual(['PE']);
  });

  it('negaciones: voz/letra → instrumental; "no X"; "sin X ni Y"', () => {
    const v = interpret('jazz sin voz');
    expect(v.avoid).toEqual(expect.arrayContaining(['vocal', 'lyrics', 'letra']));
    expect(v.queries[0]).toContain('instrumental');
    const n = interpret('funk sin batería ni bajo');
    expect(n.avoid).toEqual(expect.arrayContaining(['drums', 'bass']));
    expect(interpret('electronic without vocals').avoid).toContain('vocal');
    expect(interpret('pop no piano').avoid).toContain('piano');
    expect(interpret('no tengo idea').avoid).toEqual([]);
  });

  it('actividades variadas en español e inglés', () => {
    expect(interpret('algo para dormir').activity).toBe('dormir');
    expect(interpret('música para meditar').activity).toBe('meditar');
    expect(interpret('para cocinar').activity).toBe('cocinar');
    expect(interpret('para el carrete del viernes').activity).toBe('fiesta');
    expect(interpret('viaje en auto por la carretera').activity).toBe('manejar');
    expect(interpret('music for studying').activity).toBe('estudiar');
  });

  it('el estilo genérico de la actividad no se usa si hay estilo explícito', () => {
    const r = interpret('cumbia para limpiar');
    expect(r.activity).toBe('aseo');
    expect(r.tags).toContain('cumbia');
    expect(r.tags).not.toContain('funk');
    expect(r.queries[0]).toMatch(/^cumbia/);
  });

  it('ánimo "poco conocido/oscuro"', () => {
    expect(interpret('rock poco conocido').mood).toBe('raro');
    expect(interpret('música oscura').mood).toBe('oscuro');
    expect(interpret('artistas oscuros de Chile').mood).toBe('raro');
  });

  it('es determinista y devuelve estructuras válidas para entrada vacía', () => {
    expect(interpret('kora y balafón del Mali')).toEqual(interpret('kora y balafón del Mali'));
    const e = interpret('');
    expect(e.confidence).toBe(0);
    expect(e.queries).toEqual([]);
    expect(interpret('x'.repeat(1000)).text.length).toBeLessThanOrEqual(300);
  });

  it('límites: máx. 4 países y 6 queries', () => {
    const r = interpret('jazz de Perú, Chile, Brasil, Argentina y Uruguay años 70 sin guitarras instrumental');
    expect(r.countries.length).toBeLessThanOrEqual(4);
    expect(r.queries.length).toBeLessThanOrEqual(6);
    expect(r.queries.length).toBeGreaterThanOrEqual(2);
  });
});

describe('períodos y bandas emergentes', () => {
  it('mantiene país, género, período e intención en cada consulta', () => {
    const i = interpret('bandas chilenas de rock emergente entre 2024 y 2026');
    expect(i.intent).toMatchObject({ bands: true, emerging: true, released: { from: 2024, to: 2026 } });
    expect(i.decade).toBeUndefined();
    expect(i.places).toEqual(['CL']);
    expect(i.genres).toEqual(['rock']);
    expect(i.chips).toEqual(['Rock', 'Chile', 'Emergente', '2024–2026']);
    for (const q of i.queries) {
      expect(q).toMatch(/2024.*2026/);
      expect(q).toMatch(/Chile/i);
      expect(q).toMatch(/rock/i);
      expect(q).toMatch(/emergente/);
    }
  });

  it('separa publicación, década y formación', () => {
    expect(interpret('pop 2025').intent?.released).toEqual({ from: 2025, to: 2025 });
    expect(interpret('rock de los años 2000').intent?.released).toBeUndefined();
    for (const text of ['rock 1998-2004', 'pop de 1998 a 2004', 'jazz 1998–2004']) {
      expect(interpret(text).intent?.released).toEqual({ from: 1998, to: 2004 });
    }
    expect(interpret('grupos mexicanos formados entre 1998 y 2004').intent?.formed).toEqual({ from: 1998, to: 2004 });
    expect(interpret('bandas sonoras de 2025').intent?.bands).toBe(false);
  });

  it('detecta artistas excluidos y consultas semánticas de letra', () => {
    const r = interpret('musica que diga victor jara en su letra, que no sea de Victor Jara');
    expect(r.excludeArtists).toEqual(['victor jara']);
    expect(r.semantic).toBe(true);

    const r2 = interpret('rock argentino de los 80 excepto Soda Stereo');
    expect(r2.excludeArtists).toEqual(['soda stereo']);
    expect(r2.semantic).toBe(true);

    // Un artista corto sin negaciones ni pistas conceptuales sigue siendo búsqueda directa.
    expect(interpret('Mauricio Redolés').semantic).toBeUndefined();
    expect(interpret('rock chileno de los 80').semantic).toBeUndefined();
  });

  it('no desfasa typedHit.pos cuando hay condiciones/exclusiones antes del gentilicio', () => {
    const es = interpret('sin guitarras rock japonés');
    expect(es.countries).toEqual(['JP']);
    // «japonés» lleva tilde: no debe confundirse con gentilicio inglés.
    expect(es.queries[0]).not.toMatch(/\bjapones rock\b/);

    const de = interpret('sin guitarras rock alemán');
    expect(de.countries).toEqual(['DE']);
    expect(de.queries[0]).not.toMatch(/\baleman rock\b/);

    const en = interpret('without guitars japanese rock');
    expect(en.countries).toEqual(['JP']);
  });

  it('no activa mood raro con «under pressure» ni «songs under 3 minutes»', () => {
    expect(interpret('songs under 3 minutes').mood).toBeUndefined();
    expect(interpret('under pressure').mood).toBeUndefined();
    expect(interpret('under the bridge').mood).toBeUndefined();
    expect(interpret('rock under').mood).toBe('raro');
  });

  it('no mete «bajo» en avoid cuando se niega el instrumento', () => {
    const r = interpret('funk sin batería ni bajo');
    expect(r.avoid).toContain('bass');
    expect(r.avoid).not.toContain('bajo');
  });
});
