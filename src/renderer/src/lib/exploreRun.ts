import { mergeLeftOut, type LeftOut } from './leftOut';
import { parseDoubts, PicksReader, readLeads, SceneReader, randomAngle, type AiJob, type SceneAiArtist } from '@shared/aiTasks';
import type { WikiKind } from '@shared/wikipedia';
import type { Track } from '@shared/types';
import { regionById } from '@shared/regions';
import { normalize } from '@shared/text';
import { bridge, errorMessage } from '@/platform/bridge';
import { countryByCode } from '@/data/countries';
import { useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { activeAi, AiRunError, authorLine, runAi } from './ai';
import { describeMethod, discover, scopeCriteria, type AiSource, type Criteria } from './discovery';
import { interpret, type Interpretation } from './interpret';
import { searchedArtist } from './relevance';
import { sceneIntent } from './sceneIntent';
import { findByEvidence, namedBy } from './evidence';
import { premiseOf, type Premise } from './premise';
import { isNamed, proven, withEvidence, type Asked } from './trust';
import { avoids } from './quality';
import { describeCodes, describeFilter, filterChip, ofPlace, placeScope } from './placeFilter';
import { runScenePipeline, type SceneAiSource } from './scenePipeline';

/** La nota que acompaña cada exploración: qué se entendió, un texto sobre el estilo y el criterio. */
export interface ExploreNote {
  title: string;
  interpretation: string;
  chips: string[];
  story: string;
  storyStatus: 'loading' | 'done' | 'none';
  source?: { kind: 'ai' | 'wikipedia'; label: string; url?: string };
  /** Aviso si la IA falló. */
  aiProblem?: string;
  /** La IA contestó bien, pero sin canciones de las que estuviera segura: no es una falla. */
  aiEmpty?: boolean;
  /** Cómo se armó la selección (sin IA, a partir de lo que se hizo). */
  method: string;
  /** Quiénes suenan: ciudades, estilos y épocas, con datos comprobados. */
  selection?: string;
  countries: string[];
  /** Países exigidos de forma estricta (se conservan para descartar hallazgos tardíos). */
  strictCountries?: string[];
  /** Cómo se dice ese conjunto de países, si son varios. */
  strictLabel?: string;
  /** De dónde se pidió que fuera el estilo, si los artistas son de otra parte («cueca chilena» sin chilenos). */
  styleFrom?: string;
  /** Se buscó un estilo lejos de su cuna: la ficha del artista puede hablar de otros géneros. */
  abroad?: boolean;
  /** Región concreta exigida («scotland»): no basta con el país. */
  strictRegion?: string;
  /** Géneros exigidos por una escena, incluidos sus nombres equivalentes. */
  strictGenres?: string[];
  /** Período explícito exigido (se conserva para descartar años fuera de rango y marcar «sin año»). */
  strictPeriod?: { from: number; to: number };
  /** Lo que una fuente debe demostrar de cada canción («canciones de películas chilenas»). */
  strictPremise?: string;
  /** Se buscó por su nombre: solo entra ese artista, o la canción que se llama así. */
  strictName?: { artist?: string; title?: string };
  /** Lo pedido que es una opinión y ninguna fuente comprueba («el ánimo», «el parecido»). */
  subjective?: string[];
  /** Artistas descartados por ser de otro país (incluidos los detectados en segundo plano). */
  droppedOtherCountry?: number;
  /** Ejemplos «Artista (País)» descartados por país. */
  droppedExamples?: string[];
  /** Lo que se encontró y no quedó en la lista, con su motivo. */
  leftOut?: LeftOut[];
  /** Fuentes que participaron en el flujo «escena primero», si se activó. */
  sceneSources?: string[];
  /** Si vino de la caché: cuándo se armó. */
  cachedAt?: number;
  /** Se armó al instante con canciones ya comprobadas en búsquedas anteriores (sin buscar de nuevo). */
  knowledge?: boolean;
  /** Exploración «Absolutamente nuevo». */
  novelty?: boolean;
  /** Playlist «Para mí» basada en gustos y escuchas (sin repetir conocidos). */
  forYou?: boolean;
  /** Una lista ya hecha (tuya o de una radio): no se buscó nada. */
  list?: boolean;
  /** Se armó a partir de otra lista: su nombre. */
  similarTo?: string;
  /** La escena la eligió tu IA al azar. */
  surprise?: boolean;
  /** Es un recorrido por los músicos de una ciudad (su nombre en el catálogo). */
  city?: { code: string; name: string };
}

export interface ExploreHooks {
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  onPartial?: (tracks: Track[]) => void;
  onNote?: (note: ExploreNote) => void;
  /** Otra selección para la misma petición (pide variedad a la IA). */
  variant?: number;
  /** Artistas que ya conoces (se dejan fuera y se le pide a la IA evitarlos). */
  known?: { artists: Set<string>; names: string[]; ids: Set<string> };
  /** Artistas que ya salieron en la selección anterior (para «Otra selección»). */
  avoidArtists?: string[];
  /** Al azar: la IA elige una escena rara del mundo. */
  surprise?: boolean;
  /** Ignorar la caché de escena (actualización manual). */
  fresh?: boolean;
}

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function baseNote(c: Criteria, interp: Interpretation | null): ExploreNote {
  const country = countryByCode(c.countryCode);
  // «chile» a secas: «Música de Chile».
  const scope = placeScope(c, interp);
  const named = interp?.places.length === 1 ? countryByCode(interp.places[0]) : undefined;
  const placeOnly = named && normalize(c.text).replace(/^musica (de |del )?/, '') === normalize(named.name);
  const title = placeOnly
    ? `Música de ${named.name}`
    : c.text.trim()
    ? capitalize(c.text.trim())
    : c.scene
      ? c.scene
      : country
        ? `Música de ${country.name}`
        : c.area
          ? `Música ${ofPlace(describeFilter(c.area))}`
          : 'Sorpresa del mundo';
  const chips = interp?.chips.length
    ? [...interp.chips]
    : [c.scene && country ? country.name : '', !c.scene && country ? country.name : '', c.decade ? `Años ${c.decade.slice(2)}` : ''].filter(Boolean);
  if (interp && country && !chips.includes(country.name)) chips.push(country.name);
  if (c.area) chips.push(filterChip(c.area));
  if (interp && c.decade && !interp.decade) chips.push(`Años ${c.decade.slice(2)}`);
  return {
    title,
    // «Música de Chile» ya lo dice todo: sin «de Chile» debajo.
    interpretation: placeOnly ? '' : [interp && scope.asked.length && !interp.area ? interp.summary.replace(/(^|, )de (?=[^,]+$)/, '$1estilo de ') : interp?.summary, interp && c.area && scope.filter && !interp.area ? `artistas ${ofPlace(scope.label)}` : ''].filter(Boolean).join('; '),
    chips,
    story: '',
    storyStatus: 'loading',
    method: '',
    countries: scope.several ? (scope.strict.length <= 60 ? scope.strict : []) : interp?.countries.length ? interp.countries : c.countryCode ? [c.countryCode] : [],
  };
}

export interface WikiTarget {
  topic: string;
  kind: WikiKind;
  hint?: string;
}

/**
 * Artículos que podrían explicar la búsqueda, del más preciso al más general. Se prueban en orden y
 * Wikipedia solo devuelve uno cuyo título corresponda: mejor ninguno que «Cumbia mexicana» para
 * «cumbia villera» o «Punk» para «Daft Punk». Vacío si la frase no tiene un tema enciclopédico.
 */
export function wikiTopics(c: Criteria, interp: Interpretation | null): WikiTarget[] {
  const country = countryByCode(c.countryCode || interp?.countries[0]);
  const region = regionById(interp?.regionId);
  const place = region?.label ?? country?.name;
  const text = c.text.trim();
  const out: WikiTarget[] = [];
  const add = (topic: string, kind: WikiKind, hint?: string) => {
    if (topic && !out.some((t) => t.kind === kind && normalize(t.topic) === normalize(topic))) out.push({ topic, kind, ...(hint ? { hint } : {}) });
  };

  if (c.scene && country) {
    const scene = normalize(c.scene);
    const name = normalize(country.name);
    const stem = name.slice(0, Math.max(4, name.length - 1));
    const hasCountry = scene.includes(name) || (stem.length >= 4 && scene.includes(stem));
    add(hasCountry ? c.scene : `${c.scene} ${country.name}`, 'music', country.name);
    add(country.name, 'country');
    return out;
  }
  if (interp?.instruments.length) return [{ topic: interp.instruments[0], kind: 'instrument' }];
  const short = text.split(/\s+/).length <= 4;
  if (interp?.free) {
    if (short && !place) add(text, 'artist');
    else if (place) add(place, 'country');
    return out;
  }
  const genre = interp?.genres?.length ? interp.chips[0] || interp.genres[0] : '';
  // Palabras que no se reconocen: un nombre («Daft Punk») o un subgénero («cumbia villera»). El
  // artículo del género a secas hablaría de otra cosa.
  if (interp?.rest.length && !place) {
    if (short && !interp.activity) {
      add(text, 'music');
      add(text, 'artist');
    }
    return out;
  }
  if (genre) {
    if (place) {
      if (short && text && !interp?.decade) add(text, 'music', place);
      add(`${genre} ${place}`, 'music', place);
      // «rap japonés» está en Wikipedia como «Hip hop japonés».
      const alias = interp!.genres!.find((g) => normalize(g) !== normalize(genre));
      if (alias) add(`${alias} ${place}`, 'music', place);
      add(place, 'country');
    } else add(genre, 'music');
    return out;
  }
  if (place) add(place, 'country');
  return out;
}

/** El primer artículo que corresponde de verdad a lo buscado (como mucho, cuatro consultas). */
export async function wikiStory(c: Criteria, interp: Interpretation | null): Promise<Pick<ExploreNote, 'story' | 'storyStatus' | 'source'> | null> {
  if (!bridge.knowledge?.summary) return null;
  for (const { topic, kind, hint } of wikiTopics(c, interp).slice(0, 4)) {
    const summary = await Promise.resolve().then(() => bridge.knowledge.summary(topic, { kind, hint })).catch(() => null);
    if (summary) return { story: summary.extract, storyStatus: 'done', source: { kind: 'wikipedia', label: `${summary.title}, en Wikipedia`, url: summary.url } };
  }
  return null;
}

/** Las notas guardadas antes de diciembre de 2026 repetían las dos primeras canciones de la lista. */
export const cleanStory = (story: string): string => story.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p && !p.startsWith('Para empezar, escucha')).join('\n\n');

/** Lo que se pidió y solo se puede apreciar escuchando: se dice, y nunca cuenta como comprobado. */
export function subjectiveOf(interp: Interpretation | null): string[] {
  if (!interp) return [];
  return [
    interp.activity && 'el momento',
    interp.mood && 'el ánimo',
    interp.likeness && 'el parecido',
    interp.chips.some((c) => /^instrumental/i.test(c)) && 'que sea instrumental',
    interp.avoid.length && `que no tenga ${interp.avoid[0]}`,
  ].filter((x): x is string => Boolean(x));
}

/** Una premisa que ningún catálogo comprueba: se investiga en las fuentes y solo entra lo que ellas demuestran. */
async function runPremise(premise: Premise, criteria: Criteria, interp: Interpretation, hooks: ExploreHooks, base: ExploreNote): Promise<{ tracks: Track[]; note: ExploreNote }> {
  const scope = placeScope(criteria, interp);
  let note: ExploreNote = { ...base, strictPremise: premise.text, storyStatus: 'none', subjective: undefined, interpretation: 'Solo canciones que una fuente une con lo que pediste.' };
  const patch = (p: Partial<ExploreNote>) => {
    note = { ...note, ...p };
    if (!hooks.signal?.aborted) hooks.onNote?.(note);
  };
  patch({});
  // De tan lejos no hay canciones fechadas en ninguna fuente: se dice al momento.
  if (premise.years && premise.years.to < 1100) return { tracks: [], note };
  const ai = activeAi();
  const avoidArtists = [...new Set([...(interp.excludeArtists ?? []), ...(hooks.avoidArtists ?? [])])];
  const out = new Set(avoidArtists.map(normalize));
  const result = await findByEvidence({
    bridge, premise, count: criteria.count, popularity: criteria.popularity,
    artistsFrom: criteria.area ? scope.strict : undefined,
    variant: hooks.variant, signal: hooks.signal, onProgress: hooks.onProgress, onPartial: hooks.onPartial,
    exclude: (t) => out.has(normalize(t.artist.split(',')[0])) || avoids(t, interp.avoid),
    leads: ai ? async () => {
      try {
        const answer = await runAi({ task: 'leads', input: { text: premise.text, count: Math.min(40, criteria.count + 10), avoidArtists: avoidArtists.slice(0, 60) } }, { signal: hooks.signal });
        return readLeads(answer.text);
      } catch (error) {
        if (!hooks.signal?.aborted) patch({ aiProblem: `${errorMessage(error)} Seguí solo con las fuentes.` });
        return [];
      }
    } : undefined,
    judge: ai ? async (items) => parseDoubts((await runAi({ task: 'doubts', input: { text: premise.text, items } }, { signal: hooks.signal })).text, items.length) : undefined,
  });
  hooks.signal?.throwIfAborted();
  if (result.unreachable) throw new Error('No pude abrir las fuentes que demuestran esta búsqueda. Revisa tu conexión y vuelve a intentarlo.');
  if (!result.tracks.length && result.unsearched) throw new Error('Encontré canciones que cumplen, pero YouTube Music no responde y no pude buscar sus grabaciones. Vuelve a intentarlo en un momento.');
  let leftOut = result.leftOut;
  if (result.tracks.length < criteria.count) {
    // Lo que aparece solo por sus palabras se deja a la vista, sin darlo por bueno.
    const loose = await bridge.ytm.search(criteria.text, { limit: 15, kinds: ['song'] }).catch(() => [] as Track[]);
    leftOut = [...leftOut, ...loose.map((track): LeftOut => ({ track, why: 'unproven' }))];
  }
  if (result.unsearched) patch({ interpretation: 'YouTube Music dejó de responder y la lista quedó corta. Prueba «Buscar de nuevo» en un momento.' });
  patch({ method: result.method, sceneSources: result.sources.length ? result.sources.slice(0, 12) : undefined, leftOut: mergeLeftOut(result.tracks, [], leftOut) });
  return { tracks: result.tracks, note };
}

/**
 * Una exploración completa: nota (tu IA o Wikipedia) + canciones. No toca la interfaz:
 * avisa por los `hooks`, así sirve igual para lo que ves y para preparar algo en segundo plano.
 */
export async function runExploration(criteria: Criteria, hooks: ExploreHooks = {}): Promise<{ tracks: Track[]; note: ExploreNote }> {
  const typed = criteria.text;
  let interp = typed.trim() ? interpret(typed) : null;
  // Un nombre escrito no hereda el país ni la década que quedaron marcados en el mapa (ni para la IA).
  criteria = scopeCriteria(criteria, interp);
  // ¿Pide algo que ningún catálogo comprueba? Entonces se demuestra con fuentes, salvo que sea un nombre.
  const premise = hooks.surprise || hooks.known ? null : premiseOf(criteria, interp);
  let strictName: ExploreNote['strictName'];
  if (premise && interp) {
    hooks.onNote?.(baseNote(criteria, interp));
    hooks.onProgress?.('Entendiendo lo que pides…');
    strictName = !premise.terms.length ? undefined : (await namedBy(bridge, premise, typed, hooks.signal)) ?? undefined;
    if (!strictName) return runPremise(premise, criteria, interp, hooks, baseNote(criteria, interp));
    // «Canciones de Violeta Parra» se busca como «Violeta Parra».
    if (strictName.artist && strictName.artist !== criteria.text) {
      criteria = { ...criteria, text: strictName.artist };
      interp = interpret(strictName.artist);
    }
  }
  const country = countryByCode(criteria.countryCode);
  // País nombrado en la frase («chile», «rock chileno»): también se le pide a la IA que lo respete.
  const scope = placeScope(criteria, interp);
  const place = !scope.several && scope.strict.length === 1 ? countryByCode(scope.strict[0]) : undefined;
  const surprise = Boolean(hooks.surprise) && !criteria.text.trim() && !criteria.scene;
  const scenePlan = sceneIntent(criteria, interp);
  let note = baseNote(criteria, interp);
  if (surprise) note = { ...note, title: 'Sorpresa', surprise: true };
  const subjective = strictName ? [] : subjectiveOf(interp);
  note = { ...note, strictName, subjective: subjective.length ? subjective : undefined, strictCountries: scope.strict.length ? scope.strict : undefined, strictRegion: interp?.regionId, strictPeriod: interp?.intent?.released };
  if (scenePlan) {
    note = {
      ...note,
      strictCountries: scope.several ? scope.strict : scenePlan.countryCode ? [scenePlan.countryCode] : undefined,
      strictGenres: scenePlan.genres.length ? scenePlan.genres : undefined,
      strictPeriod: scenePlan.released,
    };
  }
  const patch = (p: Partial<ExploreNote>) => {
    note = { ...note, ...p };
    if (!hooks.signal?.aborted) hooks.onNote?.(note);
  };
  hooks.onNote?.(note);
  /** Lo pedido, para separar lo demostrado de lo que falta. */
  const wants = (): Asked => ({ ...note, popularity: criteria.popularity });
  /** Mientras se busca, solo se enseña lo que ya cumple: nada entra para salir después. */
  const showProven = (tracks: Track[]) => hooks.onPartial?.(proven(tracks, wants()).kept);

  /** Wikipedia: tema sin IA, o respaldo cuando la IA falla (el aviso de la IA se conserva). */
  const fromWikipedia = async (problem?: string) => {
    patch({ ...((await wikiStory(criteria, interp)) ?? { storyStatus: 'none' }), aiProblem: problem });
  };

  const ai = activeAi();
  let source: AiSource | undefined;
  let context = '';
  let author: string | undefined;
  // Una ficha general del país no describe una escena de un período concreto.
  const focused = Boolean(interp?.intent?.emerging || interp?.intent?.released || interp?.intent?.formed || interp?.decade || criteria.decade);
  let wikipedia: Promise<void> | undefined = !ai && !focused ? fromWikipedia() : undefined;
  /** Respaldo con Wikipedia si la IA falla o no trae descripción (salvo en un período concreto). */
  let wikiFallback = false;
  let aiStarted = false;
  /** Lo que ya aportó la escena: a la IA solo se le pide lo que falta, sin repetir artistas. */
  let missing = criteria.count;
  let covered: string[] = [];

  if (ai) {
    // El nivel de popularidad ya viaja en su propio campo.
    const fallbackText = country ? `${criteria.scene || 'Música'} de ${country.name}` : scope.several ? `Música ${ofPlace(scope.label)}` : '';
    const picks = (): AiJob => ({
      task: 'picks',
      input: {
        text: criteria.text.trim() || fallbackText,
        country: place?.code,
        placeName: scope.several ? scope.label : regionById(interp?.regionId)?.label ?? place?.name,
        manyPlaces: scope.several || undefined,
        notFrom: scope.filter?.mode === 'except' ? describeCodes(scope.filter.codes) : undefined,
        styleFrom: scope.asked.length ? describeCodes(scope.asked) : undefined,
        scene: criteria.scene || undefined,
        decade: criteria.decade || interp?.decade || undefined,
        popularity: criteria.popularity,
        // Unas pocas de más: alguna no estará en YouTube Music.
        count: missing < criteria.count ? Math.min(criteria.count, missing + 3) : criteria.count,
        // Las coincidencias literales de una escena no son un respaldo fiable para llenar el cupo.
        catalogCompletion: !interp?.semantic && !surprise && !scenePlan?.genres.length,
        variant: hooks.variant || undefined,
        // Otra selección: un enfoque distinto cada vez, para que no se repita.
        angle: hooks.variant && !interp?.intent?.released && !interp?.intent?.emerging ? randomAngle() : undefined,
        avoidArtists: [...new Set([...(interp?.excludeArtists ?? []), ...covered, ...(hooks.avoidArtists ?? []), ...(hooks.known?.names ?? [])])].slice(0, 80),
        surprise: surprise || undefined,
        // Datos que solo se piden (y se pagan) si la frase habla de ellos.
        tempo: Boolean(interp?.activity || interp?.mood) || undefined,
        instruments: Boolean(interp?.instruments.length) || undefined,
      },
    });
    // Lo que Atlas entendió por su cuenta: vuelve si la IA no entrega canciones (su resumen no es fiable).
    const ownInterpretation = note.interpretation;
    const ownTitle = note.title;
    source = {
      run: async ({ onMeta, onPick }) => {
        aiStarted = true;
        const seen = new Set<string>();
        let consumed = '';
        const newReader = () => new PicksReader(
          (meta) => {
            const baseChips = surprise && meta.title ? [meta.title, ...note.chips] : note.chips;
            const withRegions = [...baseChips];
            for (const reg of meta.regions ?? []) {
              if (!withRegions.some((c) => normalize(c) === normalize(reg))) withRegions.push(reg);
            }
            patch({
              title: meta.title || note.title,
              interpretation: focused && note.interpretation ? note.interpretation : meta.interpretation || note.interpretation,
              countries: interp?.places.length || country || scope.several ? note.countries : meta.countries,
              chips: withRegions.slice(0, 5),
            });
            onMeta(meta);
          },
          (pick) => {
            const id = normalize(`${pick.artist}::${pick.title}`);
            if (seen.has(id) || seen.size >= 50) return;
            seen.add(id);
            onPick(pick);
          },
          // La descripción va primero: se muestra en cuanto está completa, sin esperar las canciones.
          (_, story) => {
            patch({ story, storyStatus: 'done', source: { kind: 'ai', label: authorLine(ai) } });
            hooks.onProgress?.('Buscando las canciones en YouTube Music…');
          },
        );
        let reader = newReader();
        const feed = (text: string) => {
          if (!text.startsWith(consumed)) {
            reader = newReader();
            consumed = '';
          }
          reader.push(text.slice(consumed.length));
          consumed = text;
        };
        try {
          const result = await runAi(picks(), { signal: hooks.signal, onText: feed });
          context = reader.story;
          author = authorLine(result.provider, result.model);
          // Contestó el respaldo: se dice, para que la autoría no sorprenda.
          const backup = result.provider.id !== ai.id ? `${ai.label} no respondió, así que contestó ${result.provider.label}.` : undefined;
          if (backup) patch({ aiProblem: backup });
          if (context) patch({ story: context, storyStatus: 'done', source: { kind: 'ai', label: author } });
          else if (!focused) {
            wikiFallback = true;
            wikipedia = fromWikipedia(backup);
          }
          if (!seen.size) throw new Error(`${ai.label} no devolvió canciones válidas. Probé con los catálogos musicales.`);
        } catch (error) {
          if (hooks.signal?.aborted) return;
          const problem = errorMessage(error);
          if (error instanceof AiRunError && error.kind === 'empty' && consumed.trim()) patch({ aiEmpty: true });
          // Sin canciones, el modelo a veces escribe en «interpretation» por qué no propuso nada: no se muestra.
          // Tampoco su título: nombraría una selección que no hizo.
          if (!seen.size && (note.interpretation !== ownInterpretation || note.title !== ownTitle)) patch({ interpretation: ownInterpretation, title: ownTitle });
          // Si el texto se cortó, se conserva la descripción que alcanzó a escribirse.
          const partial = context || reader.partialStory();
          if (partial) {
            context = partial;
            author ??= authorLine(ai);
            patch({ story: partial, storyStatus: 'done', aiProblem: problem, source: { kind: 'ai', label: author } });
          } else if (!focused) {
            // Sin descripción de la IA: Wikipedia, y el aviso de la IA se mantiene.
            patch({ aiProblem: problem });
            wikiFallback = true;
            wikipedia = fromWikipedia(problem);
          } else {
            patch({ storyStatus: 'none', aiProblem: problem });
          }
          // La búsqueda en catálogos sigue incluso si el proveedor no devolvió canciones.
        }
      },
    };
  }

  const known = hooks.known;
  const previous = new Set(hooks.avoidArtists?.map(normalize));
  const sceneCli = ai && ['claude', 'chatgpt', 'gemini'].includes(ai.id) ? ai : null;
  const aiWebEnabled = Boolean(!known && !surprise && useSettings.getState().aiWebScene && sceneCli && scenePlan?.canUseAiWeb);
  // «Cumbia psicodélica»: casi ninguna ficha dice las dos cosas, y buscar primero artistas traería cumbia
  // a secas. Las listas y canciones con esas palabras aciertan más; quién es cada uno se comprueba igual.
  const mixed = Boolean(interp?.mixed && !scenePlan?.emerging && !scenePlan?.bands && !scenePlan?.formed);
  const useScene = Boolean(!known && !surprise && !mixed && scenePlan && !scenePlan.several && (bridge.knowledge.scene || aiWebEnabled));

  let sceneTracks: Track[] = [];
  let sceneLeftOut: LeftOut[] | undefined;
  let sceneMethod = '';
  /** La búsqueda general, que completa lo que la escena no dio. */
  let extra: Awaited<ReturnType<typeof discover>> | null | undefined;
  let extraTracks: Track[] = [];
  const leadOf = (t: Track) => normalize(t.artist.split(',')[0]);
  const together = (): Track[] => {
    if (!sceneTracks.length) return extraTracks.slice(0, criteria.count);
    const ids = new Set(sceneTracks.map((t) => t.id));
    const artists = new Set(sceneTracks.map(leadOf));
    return [...sceneTracks, ...extraTracks.filter((t) => !ids.has(t.id) && !artists.has(leadOf(t)))].slice(0, criteria.count);
  };
  const complete = async (): Promise<void> => {
    const sceneArtists = new Set(sceneTracks.map(leadOf));
    missing = criteria.count - sceneTracks.length;
    covered = [...new Set(sceneTracks.map((t) => t.artist.split(',')[0].trim()))];
    extra = await discover(sceneTracks.length ? { ...criteria, count: missing } : criteria, {
      bridge,
      accounts: useAccounts.getState().accounts,
      signal: hooks.signal,
      interpretation: interp,
      ai: source,
      indieDone: useScene,
      onProgress: hooks.onProgress,
      onPartial: (partial) => {
        extraTracks = partial;
        showProven(together());
      },
      exclude: known || previous.size || sceneArtists.size
        ? (t) => {
            const artist = leadOf(t);
            return sceneArtists.has(artist) || previous.has(artist) || Boolean(known && (known.ids.has(t.id) || known.artists.has(artist)));
          }
        : undefined,
    }).catch((error: unknown) => {
      if (!sceneTracks.length || hooks.signal?.aborted) throw error;
      // La segunda búsqueda solo completa el cupo. Conserva lo comprobado de la primera.
      console.warn('[explorar] No pude completar la selección de la escena', error);
      return null;
    });
    extraTracks = extra?.tracks ?? [];
  };
  let sceneSources: string[] | undefined;

  if (useScene && scenePlan) {
    const createSceneReader = (seen: Set<string>, onArtist: (artist: SceneAiArtist) => void) =>
      new SceneReader((artist) => {
        const key = normalize(artist.name);
        if (seen.has(key)) return;
        seen.add(key);
        onArtist(artist);
      });
    const aiWeb: SceneAiSource | undefined = aiWebEnabled && sceneCli
      ? {
          provider: sceneCli.id,
          model: useSettings.getState().aiChoices[sceneCli.id]?.model || undefined,
          run: async ({ plan, signal, onArtist }) => {
            const seen = new Set<string>();
            let consumed = '';
            let reader = createSceneReader(seen, onArtist);
            const job: AiJob = {
              task: 'scene',
              input: {
                genre: plan.genre,
                country: plan.countryCode,
                placeName: plan.placeName,
                formedFrom: plan.formed?.from,
                formedTo: plan.formed?.to,
                releasedFrom: plan.released?.from,
                releasedTo: plan.released?.to,
                emerging: plan.emerging || undefined,
                bands: plan.bands || undefined,
                avoidArtists: [...new Set([...(hooks.avoidArtists ?? []), ...(known?.names ?? [])])].slice(0, 40),
              },
            };
            await runAi(job, {
              signal,
              onText: (text) => {
                if (!text.startsWith(consumed)) {
                  reader = createSceneReader(seen, onArtist);
                  consumed = '';
                }
                reader.push(text.slice(consumed.length));
                consumed = text;
              },
            });
          },
        }
      : undefined;

    const sceneResult = await runScenePipeline({
      bridge,
      accounts: useAccounts.getState().accounts,
      plan: scenePlan,
      count: criteria.count,
      popularity: criteria.popularity,
      avoid: interp?.avoid ?? [],
      signal: hooks.signal,
      fresh: hooks.fresh,
      aiWeb,
      // Las canciones que tu IA conoce y los catálogos salen en segundos; investigar en la web, en minutos.
      // Se deja para cuando de verdad falta, y no gasta tu plan por unas pocas canciones.
      beforeWeb: async (partial) => {
        sceneTracks = partial;
        if (partial.length < criteria.count) await complete();
        const short = criteria.count - together().length;
        return short > criteria.count * 0.4 ? short : 0;
      },
      artistQuery: scenePlan.countryCode || scenePlan.genres.length
        ? {
            countryCode: scenePlan.countryCode,
            tags: scenePlan.genres.slice(0, 2),
            groupsOnly: scenePlan.bands || Boolean(scenePlan.formed),
            beginFrom: scenePlan.formed?.from,
            beginTo: scenePlan.formed?.to ?? scenePlan.released?.to,
            fame: criteria.popularity === 'hidden' || criteria.popularity === 'cult' ? 'low' : 'high',
            limit: 60,
          }
        : undefined,
      exclude: known || previous.size
        ? (t) => {
            const artist = normalize(t.artist.split(',')[0]);
            return previous.has(artist) || Boolean(known && (known.ids.has(t.id) || known.artists.has(artist)));
          }
        : undefined,
      onProgress: hooks.onProgress,
      onUpdate: (partial, meta) => {
        sceneTracks = partial;
        if (meta.sources.length) sceneSources = meta.sources;
        showProven(together());
      },
    });
    sceneTracks = sceneResult.tracks;
    sceneLeftOut = sceneResult.leftOut;
    sceneSources = sceneResult.meta.sources.length ? sceneResult.meta.sources : undefined;
    if (sceneResult.tracks.length || sceneSources) {
      const originNote = sceneSources?.length ? sceneSources.join(', ') : 'catálogos';
      const verifiedCount = sceneResult.tracks.filter((t) => !t.countryUnchecked).length;
      sceneMethod = `Escena primero (${originNote}): ${verifiedCount} de ${criteria.count} verificadas.`;
    }
    if (sceneResult.meta.aiFailed && sceneResult.meta.aiProblem && !note.aiProblem) {
      patch({ aiProblem: sceneResult.meta.aiProblem });
    }
  }

  let tracks = sceneTracks;
  let method = sceneMethod;
  let selection: string | undefined;
  let strictCountries = scope.several ? scope.strict : scenePlan?.countryCode ? [scenePlan.countryCode] : undefined;
  let droppedOtherCountry: number | undefined;
  let droppedExamples: string[] | undefined;

  if (extra === undefined && sceneTracks.length < criteria.count && !hooks.signal?.aborted) await complete();
  if (extra) {
    tracks = together();
    method = [sceneMethod, describeMethod(criteria, extra.log)].filter(Boolean).join(' ');
    selection = extra.log.selection || undefined;
    strictCountries = extra.log.strict.length ? extra.log.strict : strictCountries;
    droppedOtherCountry = extra.log.droppedOtherCountry || undefined;
    droppedExamples = extra.log.droppedExamples.length ? extra.log.droppedExamples : undefined;
  } else if (extra === null) {
    method = `${sceneMethod} No pude conseguir más canciones en los catálogos.`;
  }

  // La escena se completó con los catálogos: la IA no hizo falta y la descripción es la de Wikipedia.
  if (ai && !aiStarted && !focused && note.storyStatus === 'loading') {
    wikiFallback = true;
    wikipedia = fromWikipedia();
  }
  if (wikipedia && note.storyStatus === 'loading') {
    // El contexto opcional no retiene las canciones mucho tiempo; como respaldo de la IA (que arrancó
    // tarde) se espera algo más, y se espera aquí para que la nota tardía llegue antes de devolver.
    await Promise.race([wikipedia, new Promise((r) => setTimeout(r, wikiFallback ? 2500 : 600))]);
  }
  // Si Wikipedia hizo de respaldo de la IA, su texto se queda tal cual (como cuando no hay IA).
  const keepWikipedia = !context && note.source?.kind === 'wikipedia' && note.storyStatus === 'done';
  if (!keepWikipedia && (ai || note.storyStatus !== 'done')) {
    patch({ story: context, storyStatus: context ? 'done' : 'none', source: context && author ? { kind: 'ai', label: author } : undefined });
  }
  const artist = searchedArtist(criteria.text, tracks);
  if (artist || strictName?.artist) patch({ title: artist ?? strictName!.artist!, interpretation: `Canciones de ${artist ?? strictName!.artist}`, chips: ['Artista'] });
  // Un artista buscado por su nombre: si faltan canciones suyas, se piden a su propia página.
  if (strictName?.artist && tracks.filter((t) => isNamed(t, strictName!)).length < criteria.count && !hooks.signal?.aborted) {
    const own = await bridge.ytm.artistSongs(strictName.artist, criteria.count).catch(() => [] as Track[]);
    const ids = new Set(tracks.map((t) => t.id));
    tracks = [...tracks.filter((t) => isNamed(t, strictName!)), ...own.filter((t) => !ids.has(t.id) && isNamed(t, strictName!)), ...tracks.filter((t) => !isNamed(t, strictName!))];
  }
  const strictGenres = !artist && !strictName && scenePlan?.genres.length ? scenePlan.genres : undefined;
  patch({
    method: [method, strictGenres && tracks.length < criteria.count
      ? `Encontré ${tracks.length} de ${criteria.count} canciones con evidencia de la escena y compatibles con los filtros elegidos.`
      : ''].filter(Boolean).join(' '),
    selection,
    sceneSources,
    strictCountries,
    strictLabel: scope.several ? scope.label : undefined,
    styleFrom: scope.asked.length ? describeCodes(scope.asked) : undefined,
    abroad: scope.origin.length > 0 || undefined,
    strictGenres,
    strictPeriod: scenePlan?.released ?? interp?.intent?.released,
    strictRegion: interp?.regionId,
    droppedOtherCountry,
    droppedExamples,
  });
  const { kept, short } = proven(tracks, wants());
  const listed = kept.slice(0, criteria.count);
  patch({
    leftOut: mergeLeftOut(
      listed, [],
      short.map((track): LeftOut => ({ track, why: strictName && !isNamed(track, strictName) ? 'other' : 'unsure' })),
      kept.slice(criteria.count).map((track): LeftOut => ({ track, why: 'spare' })),
      sceneLeftOut, extra?.leftOut,
    ),
  });
  return { tracks: withEvidence(listed, wants(), typed.trim() || note.title), note };
}
