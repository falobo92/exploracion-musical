import { PicksReader, randomAngle, type AiJob } from '@shared/aiTasks';
import type { WikiKind } from '@shared/wikipedia';
import type { Track } from '@shared/types';
import { normalize } from '@shared/text';
import { bridge, errorMessage } from '@/platform/bridge';
import { countryByCode } from '@/data/countries';
import { useAccounts } from '@/stores/accounts';
import { activeAi, authorLine, runAi } from './ai';
import { describeMethod, discover, scopeCriteria, type AiSource, type Criteria } from './discovery';
import { interpret, type Interpretation } from './interpret';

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
  /** Cómo se armó la selección (sin IA, a partir de lo que se hizo). */
  method: string;
  /** Quiénes suenan: ciudades, estilos y épocas, con datos comprobados. */
  selection?: string;
  countries: string[];
  /** Si vino de la caché: cuándo se armó. */
  cachedAt?: number;
  /** Exploración «Absolutamente nuevo». */
  novelty?: boolean;
  /** La escena la eligió tu IA al azar. */
  surprise?: boolean;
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
}

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function baseNote(c: Criteria, interp: Interpretation | null): ExploreNote {
  const country = countryByCode(c.countryCode);
  // «chile» a secas: «Música de Chile».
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
        : 'Sorpresa del mundo';
  const chips = interp?.chips.length
    ? [...interp.chips]
    : [c.scene && country ? country.name : '', !c.scene && country ? country.name : '', c.decade ? `Años ${c.decade.slice(2)}` : ''].filter(Boolean);
  if (interp && country && !chips.includes(country.name)) chips.push(country.name);
  if (interp && c.decade && !interp.decade) chips.push(`Años ${c.decade.slice(2)}`);
  return {
    title,
    // «Música de Chile» ya lo dice todo: sin «de Chile» debajo.
    interpretation: placeOnly ? '' : interp?.summary ?? '',
    chips,
    story: '',
    storyStatus: 'loading',
    method: '',
    countries: interp?.countries.length ? interp.countries : c.countryCode ? [c.countryCode] : [],
  };
}

/** Tema y tipo de artículo que se busca en Wikipedia cuando no hay IA (null si es frase abierta sin tema enciclopédico). */
export function wikiTopic(c: Criteria, interp: Interpretation | null): { topic: string; kind: WikiKind; hint?: string } | null {
  const country = countryByCode(c.countryCode || interp?.countries[0]);
  if (c.scene && country) {
    const sceneNorm = normalize(c.scene);
    const countryNorm = normalize(country.name);
    const stem = countryNorm.slice(0, Math.max(4, countryNorm.length - 1));
    const hasCountry = sceneNorm.includes(countryNorm) || (stem.length >= 4 && sceneNorm.includes(stem));
    return { topic: hasCountry ? c.scene : `${c.scene} ${country.name}`, kind: 'music', hint: country.name };
  }
  if (interp?.instruments.length) return { topic: interp.instruments[0], kind: 'instrument' };
  const genres = interp?.genres ?? [];
  if (genres.length) {
    if (genres[0] !== 'rock' && genres[0] !== 'pop') {
      const base = interp?.chips[0] || genres[0];
      const topic = country && !normalize(base).includes(normalize(country.name)) ? `${base} ${country.name}` : base;
      return { topic, kind: 'music', hint: country?.name };
    }
    if (country) {
      return { topic: `${interp?.chips[0] || genres[0]} ${country.name}`, kind: 'music', hint: country.name };
    }
    return { topic: interp?.chips[0] || genres[0], kind: 'music' };
  }
  if (country) return { topic: country.name, kind: 'country' };
  if (interp?.free && c.text.trim().split(/\s+/).length <= 4) {
    return { topic: c.text.trim(), kind: 'artist' };
  }
  return null;
}

/** Clave estable de una exploración (para la caché y las predicciones). */
export function explorationKey(c: Criteria): string {
  return JSON.stringify([normalize(c.text), c.countryCode, c.scene, c.decade, c.popularity, c.count]);
}

/** Añade exclusivamente ejemplos que hayan pasado todos los filtros de la selección. */
function examples(tracks: Track[]): string {
  const artists = new Set<string>();
  const choices: string[] = [];
  for (const t of tracks) {
    if (artists.has(t.artist)) continue;
    artists.add(t.artist);
    const year = t.year && !t.estimatedYear ? ` (${t.year})` : '';
    choices.push(`«${t.title}» de ${t.artist}${year}`);
    if (choices.length === 2) break;
  }
  return choices.length ? `Para empezar, escucha ${choices.join(' y ')}.` : '';
}

/**
 * Una exploración completa: nota (tu IA o Wikipedia) + canciones. No toca la interfaz:
 * avisa por los `hooks`, así sirve igual para lo que ves y para preparar algo en segundo plano.
 */
export async function runExploration(criteria: Criteria, hooks: ExploreHooks = {}): Promise<{ tracks: Track[]; note: ExploreNote }> {
  const interp = criteria.text.trim() ? interpret(criteria.text) : null;
  // Un nombre escrito no hereda el país ni la década que quedaron marcados en el mapa (ni para la IA).
  criteria = scopeCriteria(criteria, interp);
  const country = countryByCode(criteria.countryCode);
  // País nombrado en la frase («chile», «rock chileno»): también se le pide a la IA que lo respete.
  const place = country ?? (interp?.places.length === 1 ? countryByCode(interp.places[0]) : undefined);
  const surprise = Boolean(hooks.surprise) && !criteria.text.trim() && !criteria.scene;
  let note = baseNote(criteria, interp);
  if (surprise) note = { ...note, title: 'Sorpresa', surprise: true };
  const patch = (p: Partial<ExploreNote>) => {
    note = { ...note, ...p };
    if (!hooks.signal?.aborted) hooks.onNote?.(note);
  };
  hooks.onNote?.(note);

  const fromWikipedia = async (problem?: string) => {
    const target = wikiTopic(criteria, interp);
    const summary = target ? await bridge.knowledge.summary(target.topic, { kind: target.kind, hint: target.hint }).catch(() => null) : null;
    if (summary) patch({ story: summary.extract, storyStatus: 'done', aiProblem: problem, source: { kind: 'wikipedia', label: `Wikipedia · ${summary.title}`, url: summary.url } });
    else patch({ storyStatus: 'none', aiProblem: problem });
  };

  const ai = activeAi();
  let source: AiSource | undefined;
  let context = '';
  let author: string | undefined;
  // Una ficha general del país no describe una escena de un período concreto.
  const focused = Boolean(interp?.intent?.emerging || interp?.intent?.released || interp?.intent?.formed || interp?.decade || criteria.decade);
  const wikipedia = !ai && !focused ? fromWikipedia() : undefined;

  if (ai) {
    const fallbackText = criteria.scene && country ? `${criteria.scene} de ${country.name}` : country ? `música poco conocida de ${country.name}` : '';
    const picks: AiJob = {
      task: 'picks',
      input: {
        text: criteria.text.trim() || fallbackText,
        country: place?.code,
        placeName: place?.name,
        scene: criteria.scene || undefined,
        decade: criteria.decade || interp?.decade || undefined,
        popularity: criteria.popularity,
        count: criteria.count,
        variant: hooks.variant || undefined,
        // Otra selección: un enfoque distinto cada vez, para que no se repita.
        angle: hooks.variant && !interp?.intent?.released && !interp?.intent?.emerging ? randomAngle() : undefined,
        avoidArtists: [...new Set([...(hooks.avoidArtists ?? []), ...(hooks.known?.names ?? [])])].slice(0, 80),
        surprise: surprise || undefined,
      },
    };
    source = {
      run: async ({ onMeta, onPick }) => {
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
              countries: interp?.places.length || country ? note.countries : meta.countries,
              chips: withRegions.slice(0, 5),
            });
            onMeta(meta);
          },
          (pick) => {
            const id = normalize(`${pick.artist}::${pick.title}`);
            if (seen.has(id) || seen.size >= 40) return;
            seen.add(id);
            onPick(pick);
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
          const result = await runAi(picks, { signal: hooks.signal, onText: feed });
          context = reader.story;
          author = authorLine(result.provider, result.model);
          if (context) patch({ story: context, storyStatus: 'done', source: { kind: 'ai', label: author } });
          if (!seen.size && !reader.meta) throw new Error(`${ai.label} no devolvió una selección válida. Probé con los catálogos musicales.`);
        } catch (error) {
          if (hooks.signal?.aborted) return;
          patch({ storyStatus: 'none', aiProblem: errorMessage(error) });
          // La búsqueda en catálogos sigue incluso si el proveedor no devolvió canciones.
        }
      },
    };
  }

  const known = hooks.known;
  const previous = new Set(hooks.avoidArtists?.map(normalize));
  const { tracks, log } = await discover(criteria, {
    bridge,
    accounts: useAccounts.getState().accounts,
    signal: hooks.signal,
    interpretation: interp,
    ai: source,
    onProgress: hooks.onProgress,
    onPartial: hooks.onPartial,
    exclude: known || previous.size ? (t) => {
      const artist = normalize(t.artist.split(',')[0]);
      return previous.has(artist) || Boolean(known && (known.ids.has(t.id) || known.artists.has(artist)));
    } : undefined,
  });
  if (wikipedia && note.storyStatus === 'loading') {
    // El contexto opcional no retiene las canciones durante seis segundos.
    await Promise.race([wikipedia, new Promise((r) => setTimeout(r, 600))]);
  }
  if (ai || note.storyStatus !== 'done') {
    const story = [context, examples(tracks)].filter(Boolean).join('\n\n');
    patch({ story, storyStatus: story ? 'done' : 'none', source: context && author ? { kind: 'ai', label: author } : undefined });
  }
  patch({ method: describeMethod(criteria, log), selection: log.selection || undefined });
  return { tracks, note };
}
