import { normalize } from './text';

/**
 * De qué trata la música, como lo diría quien la conoce: «antisistema», «contra la policía», «desamor».
 * Un tema se escribe de muchas maneras y tiene sus propias escenas, así que se busca por la idea y no por la
 * palabra. Es vocabulario general: lo que no esté aquí se busca igual, con las palabras que se escribieron.
 */
export interface Theme {
  id: string;
  /** Cómo se dice en la interfaz: «Contra la policía». */
  label: string;
  /** Formas de decirlo, normalizadas y sin el signo «~». La primera de cada idioma es la que se usa para buscar. */
  es: string[];
  en: string[];
  /** Estilos y movimientos donde ese tema es la razón de ser. El primero es el más propio. */
  scenes: string[];
  /** Etiquetas de catálogo que por sí solas hablan del tema («anarcho-punk»). */
  tags: string[];
  /** Temas vecinos, del más cercano al menos. */
  near: string[];
}

// «~» delante: la palabra también es un lugar, un momento o parte de un nombre, y solo cuenta si se pide como tema.
// id | cómo se dice | en español | en inglés | escenas | etiquetas que ya lo dicen | temas vecinos
const ROWS = `
antisistema | Antisistema | antisistema, anti sistema, contra el sistema, contra del sistema, contra lo establecido, insurrecto, insurgente, insumiso | anti-establishment, antiestablishment, anti system, anti-system, against the system, anti-authoritarian | anarcopunk, punk político, rock radical vasco, rap conciencia, crust punk, ska punk | anarcho-punk, crust punk, political hip hop, conscious hip hop, rock radical vasco | anarquia, protesta, policia, anticapitalismo
anarquia | Anarquista | anarquista, anarquismo, anarquia, acrata, ~libertario | anarchist, anarchism, anarchy | anarcopunk, crust punk, himnos anarquistas | anarcho-punk, crust punk | antisistema, protesta, obrera
anticapitalismo | Anticapitalista | anticapitalista, anticapitalismo, contra el capitalismo, contra el capital | anti-capitalist, anticapitalist, anti-capitalism | punk político, rap político, ska punk | anarcho-punk, political hip hop | antisistema, obrera, protesta
antifascismo | Antifascista | antifascista, antifascismo, antifa, partisana, partisano, contra el fascismo | anti-fascist, antifascist, antifa, partisan | punk antifascista, ska punk, canto partisano | anarcho-punk | antisistema, guerra, protesta
policia | Contra la policía | policia, policias, policial, pacos, yuta, represion, abuso policial | police, police brutality, cops, acab | punk, rap político, gangsta rap | political hip hop, anarcho-punk | antisistema, protesta, carcel
protesta | Protesta | protesta, contestataria, contestatario, denuncia, reivindicativa, ~rebelde, rebeldia, ~lucha, comprometida, critica social, mal que esta el mundo, mal esta el mundo, injusticias | protest, resistance, ~rebel, social criticism | nueva canción, canción protesta, canto nuevo, rap conciencia | protest, nueva cancion, canto nuevo, political hip hop, conscious hip hop | antisistema, revolucion, dictadura, politica
politica | Política | politica, politico, politizada, ~gobierno, corrupcion, corruptos | political, politics, government, corruption | rap político, canción protesta, punk político | political hip hop, protest, anarcho-punk | protesta, antisistema
revolucion | Revolución | ~revolucion, revolucionaria, revolucionario, guerrilla, guerrillera | ~revolution, revolutionary, guerrilla | cantos revolucionarios, nueva canción, corridos revolucionarios | nueva cancion, protest | protesta, antiimperialismo, guerra
antiimperialismo | Antiimperialista | antiimperialista, antiimperialismo, anticolonial, anticolonialista, descolonial, contra el imperio | anti-imperialist, anti-colonial, anticolonial | nueva canción, roots reggae, afrobeat, rap político | nueva cancion, political hip hop | revolucion, protesta
obrera | Obrera | obrera, obrero, clase obrera, clase trabajadora, ~trabajadores, sindical, sindicato, minero, mineria, mineros, huelga, explotacion laboral | working class, labor, labour, ~union, ~workers, miners, strike | canto obrero, oi! punk, canciones mineras, folk obrero | oi!, protest | protesta, anticapitalismo, pobreza
pobreza | Pobreza y barrio | pobreza, ~pobres, marginal, marginalidad, desigualdad, injusticia, ~barrio, ~poblacion, ~villa, favela, callejera, callejero | poverty, inequality, injustice, ghetto, ~street life | cumbia villera, rap callejero, punk, rap conciencia | cumbia villera, conscious hip hop | protesta, obrera, carcel
dictadura | Dictadura y resistencia | dictadura, regimen militar, junta militar, gobierno militar, golpe militar, golpe de estado, clandestina | dictatorship, military regime, military junta, coup | canto nuevo, nueva canción, rock de la transición | canto nuevo, nueva cancion | protesta, exilio, revolucion
exilio | Exilio | ~exilio, exiliado, exiliada, destierro, desterrado | ~exile, exiled | nueva canción, fado, morna | nueva cancion | dictadura, migracion
migracion | Migración | migracion, migrante, migrantes, inmigrante, inmigrantes, inmigracion, emigrante, emigrantes, ~frontera, indocumentado, refugiado, refugiados | immigration, migration, immigrant, migrant, refugee, ~border | corridos de migrantes, rap migrante, mestizaje, chaabi del exilio | | exilio, pobreza, viaje
guerra | Guerra y paz | ~guerra, antibelica, antibelico, antibelicista, contra la guerra, ~paz, pacifista | ~war, anti-war, antiwar, ~peace, pacifist | canción antibélica, folk de protesta, crust punk | protest, crust punk | revolucion, protesta
feminismo | Feminista | feminista, feminismo, mujeres en lucha, contra el machismo, patriarcado, violencia de genero, femicidio, feminicidio | feminist, feminism, riot grrrl, patriarchy, women's rights | riot grrrl, rap feminista, cantautoras feministas, cumbia feminista | riot grrrl | queer, protesta
queer | Queer y disidencias | queer, lgbt, lgbtq, lgbtiq, gay, gays, lesbiana, lesbianas, ~trans, travesti, disidencia, disidencias, homosexual | queer, gay, lesbian, transgender, lgbt | queercore, pop queer, ballroom vogue, cumbia queer | queercore | feminismo
ecologia | Ecología | ecologista, ecologia, ecologico, medio ambiente, medioambiental, cambio climatico, contaminacion, ~naturaleza, madre tierra, pachamama | environmental, ecology, climate change, pollution, ~nature | folk ecologista, roots reggae, canción andina | | indigena, campo
indigena | Pueblos originarios | indigena, indigenas, pueblos originarios, pueblo originario, ancestral, ~nativa, aborigen | indigenous, ~native, aboriginal, first nations | rap indígena, canto indígena, folk fusión indígena, rock indígena | indigenous | ecologia, antiimperialismo
antirracismo | Antirracista | antirracista, antirracismo, racismo, racista, contra el racismo, negritud, esclavitud, esclavos | anti-racist, racism, racist, slavery, black power, civil rights | soul de derechos civiles, afrobeat, roots reggae, rap conciencia | political hip hop, conscious hip hop | antiimperialismo, protesta
carcel | Cárcel | carcel, carceles, presos, preso, prision, tumbera, canera, penitenciaria, ~prisionero, ~prisioneros | prison, jail, ~prisoner, prisoners | canciones de cárcel, rap carcelario, work songs | | policia, pobreza
libertad | Libertad | ~libertad, ~libre, liberacion | ~freedom, liberty, liberation | himnos de libertad, soul, roots reggae | | protesta, revolucion
amor | Amor | amor, enamorada, enamorado, romantica, romantico, romance | love, romantic, romance | bolero, balada romántica, soul romántico | bolero | desamor, erotismo
desamor | Desamor | desamor, despecho, ~ruptura, corazon roto, cortavenas, ~abandono, traicion, infidelidad | heartbreak, breakup, broken heart, betrayal | bolero de despecho, ranchera, bachata, vals peruano | | amor, tristeza
erotismo | Erotismo | erotica, erotico, ~sensual, ~sexual, sexo, ~deseo | erotic, ~sensual, ~sexual, sex, ~desire | r&b sensual, bossa nova, dancehall | | amor
tristeza | Tristeza | tristeza, llorar, llanto, ~lagrimas, ~pena, ~penas, ~soledad, ~solitario | sad songs, sadness, crying, ~cry, ~tears, sorrow, loneliness, ~lonely | slowcore, fado, saudade, bolero triste | slowcore, fado | desamor, salud mental, muerte
alegria | Alegría | alegria, ~alegre, ~alegres, ~feliz, felicidad, optimista | happiness, ~happy, joy, joyful, uplifting | highlife, ska, cumbia alegre, soukous | highlife | fiesta
muerte | Muerte | ~muerte, ~muerto, ~muertos, ~morir, cementerio, asesinato, asesinatos | ~death, ~dead, dying, murder, graveyard | murder ballads, corridos de muerte, death rock | deathrock | luto, tristeza, ocultismo
luto | Luto | luto, duelo, funeral, funebre, funeraria, velorio, ~requiem, difunto | mourning, funeral, grief, lament, ~requiem | lamentos fúnebres, réquiem, marcha fúnebre, jazz funeral | requiem | muerte, tristeza
salud mental | Salud mental | salud mental, depresion, depresiva, ansiedad, ~locura | mental health, depression, anxiety, ~madness | emo, post-punk, slowcore | | tristeza
drogas | Drogas | drogas, ~droga, drogado, marihuana, cannabis, cocaina, ~heroina, lisergica, ~acida | drugs, drug, marijuana, weed, cocaine, ~heroin | psicodelia, stoner rock, narcocorrido, roots reggae | stoner rock | alcohol, carcel
alcohol | Alcohol y cantina | alcohol, borracho, borrachos, borrachera, cantina, ~bar, ~vino, ~cerveza, aguardiente | drinking, drunk, alcohol, ~beer, ~wine, whiskey | ranchera de cantina, cueca brava, rebetiko, tango | | fiesta, desamor
religion | Religión y fe | religion, religiosa, religioso, espiritual, espirituales, sagrada, sacra, sacro, ~fe, devocional, ~dios | religious, spiritual, sacred, devotional, ~faith, ~god | gospel, qawwali, canto sacro, música devocional | gospel, qawwali, devotional | muerte, luto
ocultismo | Ocultismo | ocultismo, satanica, satanico, ~diablo, ~demonio, brujeria, brujas, vudu, esoterica | occult, satanic, ~satan, ~devil, ~demon, witchcraft, witches, voodoo | occult rock, black metal, doom metal | occult rock, black metal | muerte, religion
futbol | Fútbol | futbol, hinchada, hinchas, ~barra brava, ~estadio, ~mundial de futbol | football, soccer, world cup, ~stadium | cánticos de fútbol, cumbia de cancha, himnos de fútbol | | fiesta
campo | Campo | ~campo, campesina, campesino, campesinos, rural, ruralidad, gaucho, gauchesca | rural, countryside, peasant, ~farm | música campesina, tonada, chamamé, música guajira | | ecologia, obrera
ciudad | Ciudad | ~ciudad, ~ciudades, metropolis, ~calles | ~city, ~streets, urban life | rock urbano, hip hop, tango | | pobreza, noche
mar | Mar y puertos | ~mar, oceano, ~puerto, marinero, marineros, pescador, pescadores, navegante | ~sea, ~ocean, harbour, sailor, sailors, fishermen, sea shanty | sea shanty, fado, música marinera, surf rock | sea shanty | viaje
viaje | Viaje | ~viaje, ~viajes, ~viajar, ~viajero, ~camino, ~caminos, ~tren, ~trenes, ferrocarril | ~travel, ~travelling, ~journey, ~train, ~trains, railway | train songs, desert blues, krautrock | desert blues | migracion, mar
lluvia | Lluvia | ~lluvia, ~lluvias, ~tormenta, aguacero | ~rain, ~storm, raindrops | canciones de lluvia, bossa nova, jazz nocturno | | tristeza, noche
noche | Noche | ~noche, ~noches, ~luna, ~insomnio | ~night, ~moon, ~midnight | jazz nocturno, synthwave, bolero nocturno | | lluvia, ciudad
infancia | Infancia | infancia, ~infantil, ~infantiles, ~ninos, ~ninas, ~cuna, ~nana, ~nanas | childhood, ~children, nursery, ~lullaby, ~lullabies | canciones infantiles, canciones de cuna | children's music, lullaby | familia
familia | Familia | ~familia, ~madre, ~mama, ~padre, ~papa, ~hijo, ~hija, ~abuela, ~abuelo, ~hermano, ~hermana | ~family, ~mother, ~father, ~son, ~daughter, ~grandmother, ~brother, ~sister | canciones a la madre, ranchera, soul | | infancia, amor
amistad | Amistad | amistad, ~amigo, ~amigos, ~amiga, ~amigas, companerismo | friendship, ~friend, ~friends | canción de autor, folk, ska | | familia, alegria
espacio | Espacio | espacio exterior, espacial, astronauta, ~cosmos, ~cosmica, ~cosmico, planetas, extraterrestres, ovnis | outer space, astronaut, ~cosmos, ~cosmic, planets, aliens, ufo | space rock, space disco, cosmic jazz, kosmische | space rock, space disco | noche
cine | Cine | pelicula, peliculas, ~film, ~cinta, largometraje, ~cine, cinematografica | ~film, movie, movies, ~cinema, films | banda sonora, tema de película | | 
trabajo | Trabajo | trabajo rutinario, ~oficio, ~jefe, ~jefes | ~work, ~working, ~boss, nine to five | work songs, canto de trabajo | | obrera
tecnologia | Tecnología | tecnologia, ~robots, ~robot, ~maquinas, inteligencia artificial, computadores, ~internet | technology, ~robots, ~machines, ~computers, artificial intelligence | electro, synth punk, krautrock | electro | ciudad
humor | Humor | ~humor, humoristica, comica, comico, parodia, satirica, satira, absurda | ~humor, ~funny, comedy, parody, satire, satirical | canción humorística, rock cómico, murga | comedy, parody | 
tierra | Territorio y raíces | territorio, ~raices, ~identidad, patria, nacionalista | homeland, ~roots, identity, ~land | folk fusión, nueva canción | | indigena, campo
`;

const list = (cell: string | undefined): string[] => (cell ?? '').split(',').map((s) => s.trim()).filter(Boolean);
/** Formas que solo valen como tema si la frase lo pide así («canciones de…», «que hablen de…»). */
const shy = new Set<string>();
const flat = (s: string): string => normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const THEMES: Theme[] = ROWS.trim().split('\n').map((row) => {
  const [id, label, es, en, scenes, tags, near] = row.split('|').map((c) => c.trim());
  const forms = (cell: string) => list(cell).map((f) => { if (f.startsWith('~')) shy.add(flat(f)); return flat(f); });
  return { id, label, es: forms(es), en: forms(en), scenes: list(scenes), tags: list(tags).map(flat), near: list(near) };
});
export const isShy = (form: string): boolean => shy.has(form);
const byId = new Map(THEMES.map((t) => [t.id, t]));
export const themeById = (id: string | undefined): Theme | undefined => (id ? byId.get(id) : undefined);

/** Las formas, de la más larga a la más corta: «contra del sistema» antes que «sistema». */
const FORMS = THEMES.flatMap((theme) => [...new Set([...theme.es, ...theme.en])].map((form) => ({ theme, form })))
  .sort((a, b) => b.form.length - a.form.length)
  .map(({ theme, form }) => ({ theme, form, re: new RegExp(`(?<![a-z0-9])${form.replace(/ /g, '[^a-z0-9]+')}(?:s|es)?(?![a-z0-9])`, 'g') }));

export interface ThemeHit {
  theme: Theme;
  start: number;
  end: number;
  text: string;
}

/** Los temas que nombra un texto ya normalizado, con el sitio que ocupa cada uno. */
export function themesIn(norm: string, taken: (start: number, end: number) => boolean = () => false, asTopic: (start: number) => boolean = () => false): ThemeHit[] {
  const hits: ThemeHit[] = [];
  for (const { theme, form, re } of FORMS) {
    for (const m of norm.matchAll(re)) {
      const end = m.index + m[0].length;
      if (taken(m.index, end) || (shy.has(form) && !asTopic(m.index)) || hits.some((h) => m.index < h.end && end > h.start)) continue;
      hits.push({ theme, start: m.index, end, text: m[0] });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** ¿El texto nombra el tema con alguna de sus palabras? */
export function namesTheme(text: string, theme: Theme): boolean {
  const norm = flat(text);
  return FORMS.some((f) => f.theme === theme && norm.search(f.re) >= 0);
}
