import { mergeLeftOut, type LeftOut } from './leftOut';
import { parseDoubts, PicksReader, readLeads, type Lead, SceneReader, randomAngle, type AiJob, type SceneAiArtist } from '@shared/aiTasks';
import type { WikiKind } from '@shared/wikipedia';
import type { AiPick, Track } from '@shared/types';
import { describeConditions, isCheckable, type Conditions } from '@shared/conditions';
import { songKey } from '@shared/trackMatch';
import { themeById } from '@shared/themes';
import { regionById } from '@shared/regions';
import { normalize } from '@shared/text';
import { bridge, errorMessage } from '@/platform/bridge';
import { countryByCode } from '@/data/countries';
import { useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { activeAi, AiRunError, authorLine, runAi } from './ai';
import { applyPopularity, artistKeyOf, describeMethod, discover, scopeCriteria, type AiSource, type Criteria } from './discovery';
import { interpret, type Interpretation } from './interpret';
import { searchedArtist } from './relevance';
import { sceneIntent } from './sceneIntent';
import { findAffinities } from './affinity';
import { findByEvidence, namedBy } from './evidence';
import { premiseOf, type Premise } from './premise';
import { isNamed, plausible, proven, withEvidence, type Asked } from './trust';
import { avoids, isExcluded, isHateMusic, mentionsAny } from './quality';
import { describeCodes, describeFilter, filterChip, ofPlace, placeScope } from './placeFilter';
import { findTouches, isBroad, isPlainly, styleOf, touchIn } from './touches';
import { runScenePipeline, type SceneAiSource } from './scenePipeline';
import { fitsSound, gatherFacts, noFacts, withSound } from './soundProof';
import { findBySound, moreFrom } from './soundSearch';
import type { Mix } from './mix';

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
  /** Cómo debe sonar o cuánto durar: se comprueba canción por canción (`soundProof.ts`). */
  conditions?: Conditions;
  /** Lo que una fuente debe demostrar de cada canción («canciones de películas chilenas»). */
  strictPremise?: string;
  /** Se buscó por su nombre: solo entra ese artista, o la canción que se llama así. */
  strictName?: { artist?: string; title?: string };
  /** Lo pedido que es una opinión y ninguna fuente comprueba («el ánimo», «el parecido»). */
  subjective?: string[];
  /** Otra lectura de lo mismo: un artista que se llama así, o el tema en vez del artista. */
  alternatives?: Array<{ label: string; text: string }>;
  /** Por dónde seguir: escenas y temas cercanos. */
  directions?: Array<{ label: string; text: string }>;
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
  /** «Tu mezcla»: lo elegido, para poder repetirla. */
  mix?: Mix;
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
  /** Playlist «✦ Locura» de máxima variedad global. */
  madness?: 'balanced' | 'wild' | 'rarities';
  /** La lista quedó corta porque YouTube dejó de contestar. */
  stalled?: boolean;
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
  /** Se reúnen más de las pedidas porque después se descartarán varias: las cuentas del texto no valen. */
  gathering?: boolean;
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
    interp.conditions?.notMood.length && `que no sea ${interp.conditions.notMood[0]}`,
    // Lo que se excluye por su sonido se comprueba aparte; el resto («sin autotune») solo se mira en los títulos.
    !interp.conditions?.without.length && interp.avoid.length && `que no tenga ${interp.avoid[0]}`,
  ].filter((x): x is string => Boolean(x));
}

/** Lo que se ofrece para seguir: el mismo tema en sus escenas y los temas de al lado. */
export function directionsFor(premise: Premise, interp: Interpretation): Array<{ label: string; text: string }> {
  const themes = interp.themes ?? [];
  const where = countryByCode([...premise.places, ...premise.artistPlaces][0]);
  const from = where ? ` de ${where.name}` : '';
  const style = interp.genres?.length ? interp.chips[0] : '';
  const scenes = themes.flatMap((t) => t.scenes).filter((s) => normalize(s) !== normalize(style) && !mentionsAny(s, interp.avoid)).slice(0, 4);
  const near = themes.flatMap((t) => t.near).filter((id) => !themes.some((t) => t.id === id)).slice(0, 2).flatMap((id) => themeById(id) ?? []);
  return [
    ...scenes.map((s) => ({ label: `${capitalize(s)}${from}`, text: `${s}${from}` })),
    ...near.map((t) => ({ label: style ? `${style}, ${t.label.toLowerCase()}` : `${t.label}${from}`, text: `${style || (/(?:ista|brera|sistema)$/i.test(t.label) ? 'música' : 'canciones')} ${/(?:ista|brera|sistema)$/i.test(t.label) ? '' : 'sobre '}${t.label.toLowerCase()}${from}` })),
  ].filter((d, i, all) => all.findIndex((o) => o.text === d.text) === i);
}

/**
 * Una búsqueda que ningún catálogo responde por sí solo: un tema, una obra, un parecido. Se abren todos los
 * caminos a la vez. Lo que una fuente demuestra va primero; lo que coincide por varios lados, después; y lo
 * que solo tiene una señal queda para explorar, dicho así. Fuera solo sale lo que un dato contradice.
 */
async function runPaths(premise: Premise, criteria: Criteria, interp: Interpretation, hooks: ExploreHooks, base: ExploreNote, name: Promise<ExploreNote['strictName'] | null>): Promise<{ tracks: Track[]; note: ExploreNote }> {
  const scope = placeScope(criteria, interp);
  const themes = interp.themes ?? [];
  const fixed = interp.fixed?.length ? `Busqué «${interp.fixed.map((f) => f.to).join(' ')}». ` : '';
  let note: ExploreNote = {
    ...base, strictPremise: premise.text, storyStatus: 'none', subjective: undefined,
    title: capitalize(premise.text.replace(/^musica(?=\s|$)/i, 'música')) || base.title,
    interpretation: `${fixed}${themes.length ? `Busqué también en ${new Intl.ListFormat('es').format(themes[0].scenes.filter((s) => !mentionsAny(s, interp.avoid)).slice(0, 3))}.` : interp.likeTo ? `Música afín a ${interp.likeTo}.` : ''}`.trim(),
    directions: directionsFor(premise, interp),
  };
  const patch = (p: Partial<ExploreNote>) => {
    note = { ...note, ...p };
    if (!hooks.signal?.aborted) hooks.onNote?.(note);
  };
  patch({});
  void name.then((found) => {
    if (found?.artist) patch({ alternatives: [{ label: `al artista ${found.artist}`, text: `"${found.artist}"` }] });
    else if (found?.title) patch({ alternatives: [{ label: `la canción «${found.title}»`, text: `"${found.title}"` }] });
  }).catch(() => undefined);
  // De tan lejos no hay canciones fechadas en ninguna fuente: se dice al momento.
  if (premise.years && premise.years.to < 1100) return { tracks: [], note };

  const ai = activeAi();
  const avoidArtists = [...new Set([...(interp.excludeArtists ?? []), ...(hooks.avoidArtists ?? [])])];
  const exclude = (t: Track) => isExcluded(t.artist, avoidArtists) || avoids(t, interp.avoid) || isHateMusic(t.artist, [], t.title);
  // «Que no sea chilena», «latinoamericana» o lo elegido en el mapa: vale para todos los caminos.
  const artistsFrom = scope.filter ? scope.strict : undefined;
  const notFrom = scope.filter?.mode === 'except' ? describeCodes(scope.filter.codes) : undefined;
  if (artistsFrom) note = { ...note, strictCountries: artistsFrom, strictLabel: scope.label };

  let proved: Track[] = [];
  let likely: Track[] = [];
  /** Lo demostrado manda; lo demás completa sin repetir canción. */
  const together = (): Track[] => {
    const songs = new Set(proved.map((t) => `${artistKeyOf(t.artist)}|${songKey(t.title)}`));
    const ids = new Set(proved.map((t) => t.id));
    return [...proved, ...likely.filter((t) => !ids.has(t.id) && !songs.has(`${artistKeyOf(t.artist)}|${songKey(t.title)}`))];
  };
  const show = () => { if (!hooks.signal?.aborted) hooks.onPartial?.(together().slice(0, criteria.count)); };

  // Una sola consulta a tu IA alimenta dos caminos: sus canciones se buscan, y además se intentan demostrar.
  const byTheme = themes.some((t) => t.id !== 'cine') || Boolean(interp.likeTo);
  const heard: AiPick[] = [];
  let leads: Promise<Lead[]> = Promise.resolve([]);
  const listeners: Array<(pick: AiPick) => void> = [];
  const propose = (pick: AiPick) => { heard.push(pick); listeners.forEach((l) => l(pick)); };
  // El contexto de Wikipedia, si tu IA no lo escribe o falla: el del tema o el de su escena principal.
  const loadWikiStory = async () => {
    if (!themes.length || !bridge.knowledge?.summary || note.story) return;
    for (const topic of [themes[0].scenes[0], themes[0].label]) {
      const found = await Promise.resolve().then(() => bridge.knowledge.summary(topic, { kind: 'music' })).catch(() => null);
      if (found) {
        patch({ story: found.extract, storyStatus: 'done', source: { kind: 'wikipedia', label: `${found.title}, en Wikipedia`, url: found.url } });
        return;
      }
    }
  };
  let story: Promise<void> = !ai ? loadWikiStory().catch(() => undefined) : Promise.resolve();

  if (ai) {
    const failed = (error: unknown): Lead[] => {
      if (!hooks.signal?.aborted) {
        const empty = error instanceof AiRunError && error.kind === 'empty';
        patch({
          aiProblem: `${errorMessage(error)} Seguí con los demás caminos.`,
          ...(empty || !heard.length ? { aiEmpty: true } : {}),
        });
        if (!note.story) story = loadWikiStory().catch(() => undefined);
      }
      return [];
    };
    leads = byTheme
      ? askPicks().then(() => heard.map((p) => ({ artist: p.artist, title: p.title, link: p.why ?? '', pages: [] })), failed)
      : runAi({ task: 'leads', input: { text: criteria.text.trim() || premise.text, count: Math.min(40, criteria.count + 10), avoidArtists: avoidArtists.slice(0, 60), conditions: asConditions(interp) } }, { signal: hooks.signal, fresh: hooks.fresh }).then((answer) => {
          const found = readLeads(answer.text);
          for (const l of found) propose({ artist: l.artist, title: l.title, why: l.link || undefined });
          return found;
        }).catch(failed);
  }
  async function askPicks(): Promise<void> {
    const seen = new Set<string>();
    let consumed = '';
    const read = () => new PicksReader(
      (meta) => {
        const withRegions = [...note.chips];
        for (const reg of meta.regions ?? []) {
          if (!withRegions.some((c) => normalize(c) === normalize(reg))) withRegions.push(reg);
        }
        patch({
          interpretation: note.interpretation || meta.interpretation || '',
          countries: note.countries.length ? note.countries : meta.countries,
          chips: withRegions.slice(0, 5),
        });
      },
      (pick) => { const id = normalize(`${pick.artist}::${pick.title}`); if (!seen.has(id)) { seen.add(id); propose(pick); } },
      (_, storyText) => patch({ story: storyText, storyStatus: 'done', source: { kind: 'ai', label: authorLine(ai!) } }),
    );
    let reader = read();
    const place = countryByCode([...premise.places, ...premise.artistPlaces][0]);
    patch({ storyStatus: 'loading' });
    try {
      const result = await runAi({ task: 'picks', input: {
        text: criteria.text.trim() || premise.text, notFrom, country: place?.code, placeName: scope.several ? scope.label : place?.name, manyPlaces: scope.several || undefined,
        theme: themes.length ? { label: themes.map((t) => t.label).join(' y '), words: [...new Set(themes.flatMap((t) => t.es.slice(0, 5)))].slice(0, 8), scenes: [...new Set(themes.flatMap((t) => t.scenes))].slice(0, 6) } : undefined,
        like: interp.likeTo, decade: criteria.decade || interp.decade || undefined, popularity: criteria.popularity, count: criteria.count, catalogCompletion: true,
        variant: hooks.variant || undefined, angle: hooks.variant ? randomAngle() : undefined, avoidArtists: avoidArtists.slice(0, 80),
        conditions: asConditions(interp), instruments: Boolean(interp.conditions?.without.length || interp.instruments.length) || undefined, tempo: Boolean(interp.conditions?.bpm) || undefined,
      } }, { signal: hooks.signal, fresh: hooks.fresh, onText: (text) => {
        if (!text.startsWith(consumed)) { reader = read(); consumed = ''; }
        reader.push(text.slice(consumed.length));
        consumed = text;
      } });
      if (reader.story) patch({ story: reader.story, storyStatus: 'done', source: { kind: 'ai', label: authorLine(result.provider, result.model) } });
      else if (!note.story) story = loadWikiStory().catch(() => undefined);
    } finally {
      if (note.storyStatus === 'loading') patch({ storyStatus: 'none' });
    }
  }

  // Se cierra al cancelar, o cuando los demás caminos terminaron y las fuentes siguen sin contestar.
  const closing = new AbortController();
  hooks.signal?.addEventListener('abort', () => closing.abort(), { once: true });
  const quiet: Evidenced = { tracks: [], leftOut: [], sources: [], method: '', unreachable: false, unsearched: 0 };
  const search = (of: Premise, count: number, more: Partial<Parameters<typeof findByEvidence>[0]>) => findByEvidence({
    bridge, premise: of, count, popularity: criteria.popularity, artistsFrom, variant: hooks.variant, signal: closing.signal, exclude, ...more,
  });
  const byEvidence = !premise.terms.length && (!premise.years || interp.likeTo) ? Promise.resolve(quiet) : search(premise, criteria.count, {
    onProgress: hooks.onProgress,
    onPartial: (tracks) => { proved = tracks; show(); },
    leads: ai ? () => leads : undefined,
    judge: ai ? async (items) => parseDoubts((await runAi({ task: 'doubts', input: { text: premise.text, items } }, { signal: hooks.signal })).text, items.length) : undefined,
  });
  // El tema de al lado, con las mismas exigencias: «de protesta» para «antisistema». Se dice de cuál se trata.
  const beside = themes.flatMap((t) => t.near).filter((id) => !themes.some((t) => t.id === id)).slice(0, 2).flatMap((id) => themeById(id) ?? []);
  const byAffinity = findAffinities({
    bridge, premise, interp, count: criteria.count, popularity: criteria.popularity, artistsFrom, variant: hooks.variant, signal: hooks.signal, exclude,
    onProgress: hooks.onProgress,
    onUpdate: (tracks) => { likely = tracks; show(); },
    picks: ai ? async (onPick) => { heard.forEach(onPick); listeners.push(onPick); await leads; } : undefined,
    neighbours: beside.length ? async (onSong) => {
      await Promise.all(beside.map((theme) => {
        const sent = new Set<string>();
        const send = (list: Track[]) => { for (const t of list) if (!sent.has(t.id)) { sent.add(t.id); onSong(t, theme); } };
        const of = { ...premise, text: `canciones de ${theme.es[0]}`, terms: [theme.es[0]], typed: {}, headed: true, topical: true, onlyArtist: false, ofArtist: false };
        return search(of, Math.max(4, Math.ceil(criteria.count / 5)), { onPartial: send }).then((r) => send(r.tracks)).catch(() => undefined);
      }));
    } : undefined,
  });
  byEvidence.catch(() => undefined);
  const affinity = await byAffinity;
  // Lo demostrado hasta aquí no se pierde. El tope corre desde que la afinidad termina: con una IA lenta,
  // contarlo desde el inicio dejaba sus propuestas sin comprobar.
  let stopLate: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Evidenced>((done) => {
    stopLate = setTimeout(() => done({ ...quiet, tracks: proved, method: 'Las fuentes tardaron demasiado y me quedé con lo que alcanzaron a demostrar.' }), affinity.silent ? 1500 : 12_000);
  });
  const evidence = await Promise.race([byEvidence.catch(() => quiet), late]);
  clearTimeout(stopLate);
  closing.abort();
  hooks.signal?.throwIfAborted();
  await Promise.race([story, new Promise((r) => setTimeout(r, 800))]);
  await Promise.race([name.catch(() => null), new Promise((r) => setTimeout(r, 800))]);
  proved = evidence.tracks;
  likely = affinity.tracks;
  const all = together();
  const tracks = all.slice(0, criteria.count);
  // Un grupo que se llama como el tema («Antisistema»): quizá era eso lo buscado. Se ofrece, no se impone.
  const twin = !note.alternatives && [...all, ...affinity.leftOut.map((r) => r.track)].map((t) => t.artist.split(',')[0].trim()).find((a) => themes.some((t) => t.es.includes(normalize(a)) || t.en.includes(normalize(a))));
  if (twin) patch({ alternatives: [{ label: `al artista ${twin}`, text: `"${twin}"` }] });
  if (!tracks.length && affinity.silent) throw new Error(evidence.unreachable ? 'No contesta ninguna fuente ni YouTube Music. Revisa tu conexión y vuelve a intentarlo.' : 'YouTube Music no responde y no pude buscar canciones. Vuelve a intentarlo en un momento.');
  if (!tracks.length && evidence.unsearched) throw new Error('Encontré canciones que cumplen, pero YouTube Music no responde y no pude buscar sus grabaciones. Vuelve a intentarlo en un momento.');
  const unheard = tracks.filter((t) => !t.videoId).length;
  patch({
    ...(unheard ? { interpretation: `YouTube Music está frenando las consultas: ${unheard === 1 ? 'una canción se busca' : `${unheard} canciones se buscan`} al tocarla${unheard === 1 ? '' : 's'}.` } : evidence.unsearched ? { interpretation: 'YouTube Music dejó de responder y la lista quedó corta. Prueba «Buscar de nuevo» en un momento.' } : {}),
    method: [evidence.method, affinity.method].filter(Boolean).join(' '),
    sceneSources: evidence.sources.length ? evidence.sources.slice(0, 12) : undefined,
    leftOut: mergeLeftOut(tracks, [], all.slice(criteria.count).map((track): LeftOut => ({ track, why: 'spare' })), evidence.leftOut, affinity.leftOut),
  });
  return { tracks, note };
}
type Evidenced = Awaited<ReturnType<typeof findByEvidence>>;

/** «Parecido a Víctor Jara»: no hay nada que demostrar, solo afinidad. */
const likenessPremise = (interp: Interpretation): Premise => ({
  text: (interp.said ?? interp.text).trim(), terms: [], typed: {}, places: [], artistPlaces: interp.places, genres: interp.genres ?? [], topical: false, ofArtist: false, onlyArtist: false, name: '', headed: false,
  years: interp.intent?.released ?? (interp.decade ? { from: Number(interp.decade), to: Number(interp.decade) + 9 } : undefined),
});

/** Las condiciones en palabras, para tu IA. */
const asConditions = (interp: Interpretation | null): string[] | undefined => {
  const list = describeConditions(interp?.conditions);
  return list.length ? list : undefined;
};

/** Cuántas se reúnen cuando después hay que descartar las que no suenan como se pidió. */
const poolFor = (count: number) => Math.min(50, Math.max(24, count * 2));

/**
 * «Rock sin guitarras», «más de 10 minutos», «a 150 bpm»: la búsqueda de siempre reúne candidatas de más y
 * aquí se comprueba cada una. Nada que un dato contradiga llega a la lista, tampoco mientras se busca. A la
 * vez se buscan grupos que las fuentes describen así, que es lo único que responde cuando no hay IA.
 */
async function exploreSound(criteria: Criteria, conditions: Conditions, interp: Interpretation, hooks: ExploreHooks): Promise<{ tracks: Track[]; note: ExploreNote }> {
  const { count } = criteria;
  const facts = noFacts();
  const judged = new Map<string, Track>();
  let note: ExploreNote | undefined;
  let found: Track[] = [];
  let extra: Track[] = [];
  const same = (t: Track) => `${normalize(t.artist.split(',')[0])}|${songKey(t.title)}`;
  /** Primero lo que consta, después lo que solo se dice; sin repetir canción ni pasar de tres por artista. */
  const choose = (tracks: Track[]): Track[] => {
    const songs = new Set<string>();
    const fit = tracks.map((t) => judged.get(t.id) ?? t).filter((t) => fitsSound(t) && !songs.has(same(t)) && songs.add(same(t)));
    return [...fit.filter((t) => t.sound!.state === 'ok'), ...fit.filter((t) => t.sound!.state !== 'ok')];
  };
  const judge = async (tracks: Track[]) => {
    await gatherFacts(bridge, tracks, conditions, facts, hooks.signal);
    for (const t of tracks) judged.set(t.id, withSound(t, conditions, facts));
  };
  // Una comprobación a la vez, siempre con lo último que llegó.
  let busy: Promise<void> | null = null;
  let again = false;
  const pump = (): Promise<void> => {
    if (busy) { again = true; return busy; }
    busy = (async () => {
      do {
        again = false;
        await judge([...found, ...extra].filter((t) => !judged.has(t.id)));
        if (!hooks.signal?.aborted) {
          const list = choose([...found, ...extra]).slice(0, count);
          if (list.length) hooks.onPartial?.(list);
        }
      } while (again && !hooks.signal?.aborted);
    })().finally(() => { busy = null; });
    return busy;
  };
  // Cuando YouTube frena, cada consulta tarda en fallar: seguir insistiendo solo alarga la espera y el castigo.
  const giveUp = new AbortController();
  let slack: ReturnType<typeof setTimeout> | undefined;
  const inner: ExploreHooks = {
    ...hooks, gathering: true, signal: hooks.signal ? AbortSignal.any([hooks.signal, giveUp.signal]) : giveUp.signal,
    onNote: (n) => { facts.named = Boolean(n.strictName); note = { ...n, conditions }; hooks.onNote?.(note); },
    onPartial: (tracks) => { found = tracks; void pump(); },
  };
  let failure: unknown;
  let silences = 0;
  const usual = explore({ ...criteria, count: poolFor(count) }, inner).catch((error: unknown) => {
    if (hooks.signal?.aborted) throw error;
    failure = error;
    return null;
  });
  // Un tema, un parecido o un nombre piden algo más que un sonido: ahí este camino traería otra cosa.
  const plain = !interp.themes && !interp.likeTo && !interp.semantic && !interp.free && !interp.open.length;
  const bySound = plain && conditions.without.length ? findBySound({
    bridge, conditions, interp, criteria, facts, signal: hooks.signal,
    exclude: (t) => isExcluded(t.artist, [...(interp.excludeArtists ?? []), ...(hooks.avoidArtists ?? [])]) || avoids(t, interp.avoid) || isHateMusic(t.artist, [], t.title) || Boolean(hooks.known?.ids.has(t.id) || hooks.known?.artists.has(normalize(t.artist.split(',')[0]))),
    onUpdate: (tracks) => { extra = tracks; void pump(); },
    onSilence: () => {
      silences++;
      if (silences > 2 && !slack) slack = setTimeout(() => { if (!found.length && !extra.length) giveUp.abort(); }, 12_000);
    },
  }).catch((error: unknown) => {
    if (hooks.signal?.aborted) throw error;
    console.warn('[explorar] No pude buscar grupos por cómo suenan', error);
    return [] as Track[];
  }) : Promise.resolve([] as Track[]);
  const [result, others] = await Promise.all([usual, bySound]);
  clearTimeout(slack);
  hooks.signal?.throwIfAborted();
  extra = others;
  // «0 canciones» cuando en realidad nadie contestó haría pensar que no existen.
  if (!result?.tracks.length && !extra.length && silences > 2) throw new Error('Encontré artistas que cumplen, pero YouTube Music está frenando las consultas y no pude buscar sus canciones. Vuelve a intentarlo en unos minutos.');
  if (!result && !extra.length) throw failure;
  note = { ...(result?.note ?? note ?? baseNote(criteria, interp)), conditions, selection: undefined };
  facts.named = Boolean(note.strictName);
  judged.clear();
  // Las que cumplían y no cupieron también se miran: aquí sobran sitios.
  const spares = (note.leftOut ?? []).filter((r) => r.why === 'spare').map((r) => r.track);
  found = [...(result?.tracks ?? []), ...spares];
  hooks.onProgress?.('Comprobando cómo suena cada canción…');
  // Lo que espera otro dato (su país, su estilo) puede entrar más tarde: también se mira cómo suena.
  const pending = (note.leftOut ?? []).filter((r) => r.why === 'unsure').map((r) => r.track);
  await busy;
  await judge([...found, ...extra, ...pending]);
  let list = choose([...found, ...extra]);
  if (list.length < count && !hooks.signal?.aborted) {
    hooks.onProgress?.('Buscando más de quienes cumplen…');
    const more = await moreFrom({ bridge, conditions, from: [...list, ...found].map((t) => judged.get(t.id) ?? t), need: count - list.length, have: new Set([...judged.values()].map(same)), signal: hooks.signal, length: conditions.length, avoid: interp.avoid }).catch(() => [] as Track[]);
    await judge(more);
    extra = [...extra, ...more];
    list = choose([...found, ...extra]);
  }
  hooks.signal?.throwIfAborted();
  const seen = (t: Track) => judged.get(t.id) ?? t;
  const all = [...new Map([...found, ...extra].map((t) => [t.id, judged.get(t.id) ?? t])).values()];
  const against = [...all, ...pending.map(seen)].filter((t) => t.sound?.state === 'against');
  const asked: Asked = { ...note, popularity: criteria.popularity };
  // Lo demostrado entero va delante de lo que aún espera un dato, sea este u otro.
  const split = proven(list, asked);
  const tracks = [...split.kept, ...split.short].slice(0, count);
  const sure = tracks.filter((t) => t.sound?.state === 'ok').length;
  const what = describeConditions({ ...conditions, notMood: [], with: [] }).join(', ');
  note = {
    ...note,
    method: [
      !tracks.length ? `Pediste ${what}: miré ${new Set([...all, ...pending].map((t) => t.id)).size} canciones y de ninguna pude confirmar que cumpla.${against.length ? ` Un dato contradice ${against.length}; las verás entre lo descartado.` : ''}`
      : `Pediste ${what}: miré ${new Set([...all, ...pending].map((t) => t.id)).size} canciones una por una. En ${sure} de las ${tracks.length} elegidas consta${conditions.without.length ? ' en los créditos o en la formación que publica Wikipedia' : ''}${tracks.length > sure ? ', y las demás van aparte porque nada lo confirma' : ''}.${against.length ? ` Descarté ${against.length} que un dato contradice.` : ''}`,
      note.method,
    ].filter(Boolean).join(' '),
    leftOut: mergeLeftOut(tracks, [],
      against.map((track): LeftOut => ({ track, why: 'sound' })),
      list.filter((t) => !tracks.includes(t)).map((track): LeftOut => ({ track, why: 'spare' })),
      all.filter((t) => !fitsSound(t) && t.sound?.state !== 'against').map((track): LeftOut => ({ track, why: 'unsure' })),
      (note.leftOut ?? []).filter((r) => r.why !== 'spare').map((r) => ({ ...r, track: seen(r.track) })).filter((r) => r.track.sound?.state !== 'against')),
  };
  // Sin tu IA, Wikipedia solo describe el estilo a secas. Lo que se pidió lo cuentan los propios hallazgos.
  if (note.source?.kind !== 'ai' && conditions.without.length) {
    const who = [...new Map(tracks.filter((t) => t.sound?.state === 'ok' && t.sound.source === 'wikipedia').map((t) => [normalize(t.artist), t])).values()].slice(0, 5)
      .map((t) => { const about = [t.style, countryByCode(t.countryCode)?.name].filter(Boolean).join(', '); return `${t.artist.split(',')[0]}${about ? ` (${about})` : ''}`; });
    if (who.length > 1) note = { ...note, story: [`${capitalize(what)}, según Wikipedia: ${new Intl.ListFormat('es').format(who)}. Toca una canción para ver la frase que lo dice.`, note.story].filter(Boolean).join('\n\n'), storyStatus: 'done', source: note.source ?? { kind: 'wikipedia', label: 'Wikipedia', url: tracks.find((t) => t.sound?.url)?.sound?.url } };
  }
  hooks.onNote?.(note);
  return { tracks: withEvidence(tracks, asked, criteria.text.trim() || note.title), note };
}

/** Una exploración, comprobando además cómo suena cada canción si se pidió. */
export async function runExploration(criteria: Criteria, hooks: ExploreHooks = {}): Promise<{ tracks: Track[]; note: ExploreNote }> {
  const interp = criteria.text.trim() && !hooks.surprise ? interpret(criteria.text) : null;
  return interp && isCheckable(interp.conditions) ? exploreSound(criteria, interp.conditions, interp, hooks) : explore(criteria, hooks);
}

/**
 * Una exploración completa: nota (tu IA o Wikipedia) + canciones. No toca la interfaz:
 * avisa por los `hooks`, así sirve igual para lo que ves y para preparar algo en segundo plano.
 */
async function explore(criteria: Criteria, hooks: ExploreHooks = {}): Promise<{ tracks: Track[]; note: ExploreNote }> {
  const typed = criteria.text;
  let interp = typed.trim() ? interpret(typed) : null;
  const special = Boolean(hooks.surprise || hooks.known);
  // «Rock con toques de cueca»: el estilo es la cueca, y el lugar y lo demás, los de quien la toma.
  let said = special || interp?.likeTo ? null : touchIn(typed);
  const taken = said && interpret(said.of);
  if (said && !taken?.genres?.length && !/^(?:m[uú]sica|ritmos?|cantos?|danzas?)\s/i.test(said.of)) {
    // «Inspirado en Víctor Jara» habla de una persona: es lo mismo que pedir algo parecido.
    const alike = said.host ? null : interpret(`música parecida a ${said.of}`);
    if (alike?.likeTo) interp = alike;
    said = null;
  }
  const touch = said && taken ? { host: styleOf(interpret(said.host || ' ')), of: styleOf(taken) || (normalize(said.of).split(' ').length <= 4 ? said.of.toLowerCase() : '') } : null;
  if (touch?.of && interp && taken) {
    const who = said?.host ? interpret(said.host) : null;
    const mergedIntent = interp.intent && taken.intent
      ? {
          bands: interp.intent.bands || taken.intent.bands,
          emerging: interp.intent.emerging || taken.intent.emerging,
          formation: interp.intent.formation || taken.intent.formation,
          released: interp.intent.released ?? taken.intent.released,
          formed: interp.intent.formed ?? taken.intent.formed,
        }
      : interp.intent ?? taken.intent;
    const mergedConditions = interp.conditions && taken.conditions
      ? {
          ...taken.conditions,
          ...interp.conditions,
          with: [...new Set([...(interp.conditions.with ?? []), ...(taken.conditions.with ?? [])])],
          without: [...new Map([...(interp.conditions.without ?? []), ...(taken.conditions.without ?? [])].map((s) => [s.id, s])).values()],
          notMood: [...new Set([...(interp.conditions.notMood ?? []), ...(taken.conditions.notMood ?? [])])],
        }
      : interp.conditions ?? taken.conditions;
    interp = {
      ...interp,
      area: interp.area ?? taken.area,
      places: who?.places ?? [],
      countries: who?.countries ?? [],
      genres: taken.genres,
      decade: interp.decade ?? taken.decade,
      intent: mergedIntent,
      conditions: mergedConditions,
      avoid: [...new Set([...interp.avoid, ...taken.avoid])],
      rest: [],
      free: false,
      styleFrom: undefined,
      summary: `Inspirada en ${touch.of} o con toques suyos`,
    };
  }
  const touching = touch?.of ? touch : null;
  // Un nombre escrito no hereda el país ni la década que quedaron marcados en el mapa (ni para la IA).
  criteria = scopeCriteria(criteria, interp);
  const premise = special || touching ? null : interp?.likeTo ? likenessPremise(interp) : premiseOf(criteria, interp);
  let strictName: ExploreNote['strictName'];
  let alternatives: ExploreNote['alternatives'];
  if (premise && interp) {
    const base = baseNote(criteria, interp);
    hooks.onNote?.(base);
    hooks.onProgress?.('Entendiendo lo que pides…');
    const quoted = /^\s*["«“].+["»”]\s*$/.test(typed);
    // Un tema conocido («antisistema») se busca como tema, aunque alguien se llame así: se ofrece aparte.
    const name = premise.terms.length ? namedBy(bridge, premise, typed, hooks.signal) : Promise.resolve(null);
    // «Callejeros» a secas: si la enciclopedia lo conoce como grupo, es el grupo, y el tema queda a un toque.
    const alone = !premise.headed && !premise.genres.length && !premise.places.length && typed.trim().split(/\s+/).length <= 3;
    const meant = interp.themes && !quoted && alone ? await name : null;
    if (interp.likeTo || (interp.themes && !quoted && !meant?.known)) return runPaths(premise, criteria, interp, hooks, base, name);
    const found = await name;
    strictName = found ? { artist: found.artist, title: found.title } : undefined;
    if (strictName?.artist && interp.themes && !quoted) alternatives = [{ label: `canciones sobre ${interp.themes[0].label.toLowerCase()}`, text: `canciones que hablen de ${interp.themes[0].es[0]}` }];
    if (!strictName) return runPaths(premise, criteria, interp, hooks, base, Promise.resolve(null));
    // «Canciones de Violeta Parra» se busca como «Violeta Parra».
    if (strictName.artist) {
      if (premise.headed && !quoted) alternatives = [{ label: `canciones que hablen de ${premise.name}`, text: `canciones que hablen de ${premise.name}` }];
      if (strictName.artist !== criteria.text) {
        criteria = { ...criteria, text: strictName.artist };
        interp = interpret(strictName.artist);
      }
    }
  }
  const country = countryByCode(criteria.countryCode);
  // País nombrado en la frase («chile», «rock chileno»): también se le pide a la IA que lo respete.
  const scope = placeScope(criteria, interp);
  const place = !scope.several && scope.strict.length === 1 ? countryByCode(scope.strict[0]) : undefined;
  const surprise = Boolean(hooks.surprise) && !criteria.text.trim();
  const scenePlan = touching || surprise ? null : sceneIntent(criteria, interp);
  /** El estilo cuyos ecos también sirven. Una época de formación o «emergentes» son datos: ahí no se estira nada. */
  const style = touching?.of ?? (scenePlan?.genres.length && !strictName && !scenePlan.emerging && !scenePlan.bands && !scenePlan.formation && !scenePlan.formed ? styleOf(interp) || scenePlan.genres[0] : '');
  const echoes = Boolean(style) && (Boolean(touching) || scope.origin.length > 0 || !isBroad(style));
  /** Lo que tu IA propuso como cercano y no como el estilo mismo. */
  const touched: AiPick[] = [];
  let note = baseNote(criteria, interp);
  if (surprise) {
    const dest = criteria.scene || (country ? `Música de ${country.name}` : 'Sorpresa');
    note = { ...note, title: dest, surprise: true };
  }
  const subjective = strictName ? [] : subjectiveOf(interp);
  note = { ...note, alternatives, strictName, subjective: subjective.length ? subjective : undefined, strictCountries: scope.strict.length ? scope.strict : undefined, strictRegion: interp?.regionId, strictPeriod: interp?.intent?.released };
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
        touches: echoes ? style : undefined,
        touchOnly: Boolean(touching) || undefined,
        scene: criteria.scene || undefined,
        decade: criteria.decade || interp?.decade || undefined,
        popularity: criteria.popularity,
        // Unas pocas de más: alguna no estará en YouTube Music.
        count: missing < criteria.count ? Math.min(criteria.count, missing + 3) : criteria.count,
        // Las coincidencias literales de una escena no son un respaldo fiable para llenar el cupo.
        catalogCompletion: !interp?.semantic && (surprise || !scenePlan?.genres.length),
        variant: hooks.variant || undefined,
        // Otra selección: un enfoque distinto cada vez, para que no se repita.
        angle: hooks.variant && !interp?.intent?.released && !interp?.intent?.emerging ? randomAngle() : undefined,
        avoidArtists: [...new Set([...(interp?.excludeArtists ?? []), ...covered, ...(hooks.avoidArtists ?? []), ...(hooks.known?.names ?? [])])].slice(0, 80),
        surprise: surprise || undefined,
        // Datos que solo se piden (y se pagan) si la frase habla de ellos.
        tempo: Boolean(interp?.activity || interp?.mood || interp?.conditions?.bpm) || undefined,
        instruments: Boolean(interp?.instruments.length || interp?.conditions?.without.length) || undefined,
        conditions: asConditions(interp),
      },
    });
    // Lo que Atlas entendió por su cuenta: vuelve si la IA no entrega canciones (su resumen no es fiable).
    const ownInterpretation = note.interpretation;
    const ownTitle = note.title;
    const ownCountries = note.countries;
    const ownChips = note.chips;
    source = {
      run: async ({ onMeta, onPick }) => {
        aiStarted = true;
        const seen = new Set<string>();
        let consumed = '';
        const newReader = () => new PicksReader(
          (meta) => {
            const metaCountries = (meta.countries ?? []).filter((code) => Boolean(countryByCode(code)));
            const nextCountries = surprise && metaCountries.length
              ? metaCountries
              : interp?.places.length || country || scope.several
                ? note.countries
                : meta.countries;
            const nextTitle = meta.title || note.title;
            // En sorpresa nunca se duplica `meta.title` como primer chip; si la IA cambia el país de respaldo, se sustituye.
            const changedCountry = Boolean(surprise && metaCountries.length && country && !metaCountries.includes(country.code));
            const baseChips = note.chips.filter((c) => {
              if (surprise && meta.title && normalize(c) === normalize(meta.title)) return false;
              if (changedCountry && country && normalize(c) === normalize(country.name)) return false;
              return true;
            });
            const withRegions = [...baseChips];
            if (surprise && metaCountries.length) {
              for (const code of metaCountries) {
                const name = countryByCode(code)?.name;
                if (name && !withRegions.some((c) => normalize(c) === normalize(name))) withRegions.push(name);
              }
            }
            for (const reg of meta.regions ?? []) {
              if (!withRegions.some((c) => normalize(c) === normalize(reg)) && (!surprise || normalize(reg) !== normalize(nextTitle))) withRegions.push(reg);
            }
            patch({
              title: nextTitle,
              interpretation: focused && note.interpretation ? note.interpretation : meta.interpretation || note.interpretation,
              countries: nextCountries,
              chips: withRegions.slice(0, 5),
            });
            onMeta(meta);
          },
          (pick) => {
            const id = normalize(`${pick.artist}::${pick.title}`);
            if (seen.has(id) || seen.size >= 50) return;
            seen.add(id);
            if (pick.touch && echoes && !touching) touched.push(pick);
            else onPick(pick);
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
          const result = await runAi(picks(), { signal: hooks.signal, fresh: hooks.fresh, onText: feed });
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
          if (!seen.size && (note.interpretation !== ownInterpretation || note.title !== ownTitle || note.countries !== ownCountries)) patch({ interpretation: ownInterpretation, title: ownTitle, countries: ownCountries, chips: ownChips });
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
  // Al reunir de más, la lista siempre parece corta: investigar en la web gastaría el cupo por nada.
  const aiWebEnabled = Boolean(!hooks.gathering && !known && !surprise && useSettings.getState().aiWebScene && sceneCli && scenePlan?.canUseAiWeb);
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
      sceneMethod = `Escena primero (${originNote}): ${verifiedCount}${hooks.gathering ? '' : ` de ${criteria.count}`} verificadas.`;
    }
    if (sceneResult.meta.aiFailed && sceneResult.meta.aiProblem && !note.aiProblem) {
      patch({ aiProblem: sceneResult.meta.aiProblem });
    }
  }

  /** Lo inspirado en el estilo, para lo que falte. `have`: lo que ya está en la lista. */
  const nearby = async (have: Track[], picks?: (onPick: (pick: AiPick) => void) => Promise<void>) => {
    const songs = new Set(have.map((t) => `${leadOf(t)}|${songKey(t.title)}`));
    const fresh = (list: Track[]) => list.filter((t) => !songs.has(`${leadOf(t)}|${songKey(t.title)}`));
    hooks.onProgress?.(`Buscando también lo inspirado en ${style}…`);
    const found = await findTouches({
      bridge, style, host: touching?.host || undefined, interp: interp ?? interpret(style)!,
      artistsFrom: scope.strict.length ? scope.strict : undefined, abroad: scope.origin.length > 0,
      years: scenePlan?.released ?? interp?.intent?.released ?? (interp?.decade || criteria.decade ? { from: Number(interp?.decade || criteria.decade), to: Number(interp?.decade || criteria.decade) + 9 } : undefined),
      count: criteria.count, popularity: criteria.popularity, picks, variant: hooks.variant, signal: hooks.signal,
      exclude: (t) => isExcluded(t.artist, [...(interp?.excludeArtists ?? []), ...(hooks.avoidArtists ?? [])]) || avoids(t, interp?.avoid ?? []),
      onProgress: hooks.onProgress,
      onUpdate: (list) => { if (!hooks.signal?.aborted) hooks.onPartial?.([...have, ...fresh(list)].slice(0, criteria.count)); },
    });
    return { ...found, tracks: fresh(found.tracks) };
  };
  let around: Awaited<ReturnType<typeof nearby>> | undefined;
  if (touching) {
    around = await nearby([], source ? (onPick) => source!.run({ onMeta: () => undefined, onPick }) : undefined);
    if (!around.tracks.length && around.silent) throw new Error('YouTube Music no responde y no pude buscar canciones. Vuelve a intentarlo en un momento.');
  }

  let tracks = sceneTracks;
  let method = sceneMethod;
  let selection: string | undefined;
  let strictCountries = scope.several ? scope.strict : scenePlan?.countryCode ? [scenePlan.countryCode] : undefined;
  let droppedOtherCountry: number | undefined;
  let droppedExamples: string[] | undefined;

  if (!touching && extra === undefined && sceneTracks.length < criteria.count && !hooks.signal?.aborted) await complete();
  if (extra) {
    tracks = together();
    method = [sceneMethod, hooks.gathering ? describeMethod(criteria, extra.log).replace(/^Encontré \d+ de \d+ canciones\.\s*/, '') : describeMethod(criteria, extra.log)].filter(Boolean).join(' ');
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
    method: [method, strictGenres && !hooks.gathering && tracks.length < criteria.count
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
  // Lo que cumple va primero. Si no alcanza, lo que solo espera un dato completa la lista, dicho así:
  // solo queda fuera lo que un dato contradice o lo que no tiene ninguno a favor.
  // Lejos de su cuna, casi nadie escribe que la suya es la variante de allá: basta con que conste quién es y qué hace.
  const settled = (t: Track) => !scope.strict.length || Boolean(t.countryCode && !t.countryUnchecked && scope.strict.includes(t.countryCode));
  const fill = strictName ? [] : short.filter((t) => plausible(t, wants()) && (!note.abroad || (settled(t) && (t.titleSays || t.genreSource))));
  const own = (t: Track) => !touching && settled(t) && isPlainly(t, style);
  // Se titula «Cueca…» y es de donde se pidió: que el catálogo no conteste no la hace otra cosa.
  const have = new Set([...kept, ...fill].map((t) => t.id));
  const titled = !echoes || touching ? [] : applyPopularity((extra?.leftOut ?? []).filter((r) => r.why === 'unsure' && own(r.track) && !have.has(r.track.id)).map((r): Track => ({ ...r.track, titleSays: r.track.titleSays ?? 'style' })), criteria.popularity, criteria.count).kept;
  const sure = touching ? [] : [...kept, ...fill, ...titled];
  if (!touching && echoes && sure.length < criteria.count && !hooks.signal?.aborted) {
    // Si este camino falla, lo ya encontrado se queda.
    around = await nearby(sure, touched.length ? async (onPick) => touched.forEach(onPick) : undefined).catch((error: unknown) => {
      if (hooks.signal?.aborted) throw error;
      console.warn('[explorar] No pude buscar lo cercano al estilo', error);
      return undefined;
    });
  }
  const named = (around?.tracks ?? []).filter(own).map((t): Track => ({ ...t, match: undefined, evidence: undefined, titleSays: 'style' }));
  const echo = (around?.tracks ?? []).filter((t) => !own(t));
  const listed = [...sure, ...named, ...echo].slice(0, criteria.count);
  if (around?.method && echo.length) patch({ method: [note.method, `Completé con lo inspirado en ${style}. ${around.method}`].filter(Boolean).join(' ') });
  patch({
    leftOut: mergeLeftOut(
      listed, [],
      short.map((track): LeftOut => ({ track, why: strictName && !isNamed(track, strictName) ? 'other' : 'unsure' })),
      kept.slice(criteria.count).map((track): LeftOut => ({ track, why: 'spare' })),
      [...named, ...echo].map((track): LeftOut => ({ track, why: 'spare' })),
      sceneLeftOut, extra?.leftOut, around?.leftOut,
    ),
  });
  return { tracks: withEvidence(listed, wants(), typed.trim() || note.title), note };
}
