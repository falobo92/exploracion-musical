import { PicksReader, cleanNote, randomAngle, type AiJob } from '@shared/aiTasks';
import type { Track } from '@shared/types';
import { normalize } from '@shared/text';
import { bridge, errorMessage } from '@/platform/bridge';
import { countryByCode } from '@/data/countries';
import { useAccounts } from '@/stores/accounts';
import { activeAi, authorLine, runAi } from './ai';
import { describeMethod, discover, type AiSource, type Criteria } from './discovery';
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

/** Tema que se busca en Wikipedia cuando no hay IA. */
function wikiTopic(c: Criteria, interp: Interpretation | null): string {
  const country = countryByCode(c.countryCode ?? interp?.countries[0]);
  if (c.scene && country) return `${c.scene} ${country.name}`;
  if (interp?.instruments.length) return interp.instruments[0];
  if (interp?.tags.length && interp.tags[0] !== 'rock' && interp.tags[0] !== 'pop') return [interp.chips[0], country?.name].filter(Boolean).join(' ');
  if (country) return `Música de ${country.name}`;
  if (interp?.chips.length) return interp.chips[0];
  return c.text.trim();
}

/** Clave estable de una exploración (para la caché y las predicciones). */
export function explorationKey(c: Criteria): string {
  return JSON.stringify([normalize(c.text), c.countryCode, c.scene, c.decade, c.popularity, c.count]);
}

/** La nota no depende de la popularidad ni de cuántas canciones: se guarda por tema (30 días). */
const NOTE_TTL = 30 * 24 * 3600_000;

export function noteJob(criteria: Criteria, interp: Interpretation | null, textOverride?: string): AiJob {
  const country = countryByCode(criteria.countryCode);
  const place = country ?? (interp?.places.length === 1 ? countryByCode(interp.places[0]) : undefined);
  return {
    task: 'note',
    input: {
      text: textOverride ?? criteria.text.trim(),
      country: place?.code,
      placeName: place?.name,
      scene: criteria.scene || undefined,
      decade: criteria.decade || undefined,
    },
  };
}

/**
 * Una exploración completa: nota (tu IA o Wikipedia) + canciones. No toca la interfaz:
 * avisa por los `hooks`, así sirve igual para lo que ves y para preparar algo en segundo plano.
 */
export async function runExploration(criteria: Criteria, hooks: ExploreHooks = {}): Promise<{ tracks: Track[]; note: ExploreNote }> {
  const interp = criteria.text.trim() ? interpret(criteria.text) : null;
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
    const topic = wikiTopic(criteria, interp);
    const summary = topic ? await bridge.knowledge.summary(topic).catch(() => null) : null;
    if (summary) patch({ story: summary.extract, storyStatus: 'done', aiProblem: problem, source: { kind: 'wikipedia', label: `Wikipedia · ${summary.title}`, url: summary.url } });
    else patch({ storyStatus: 'none', aiProblem: problem });
  };

  const ai = activeAi();
  let story: Promise<void> = Promise.resolve();
  let source: AiSource | undefined;

  /** La nota: en paralelo con las canciones, guardada por tema. */
  const writeNote = (job: AiJob) =>
    runAi(job, {
      signal: hooks.signal,
      cacheMs: NOTE_TTL,
      onText: (text) => {
        const story = cleanNote(text);
        if (story) patch({ story, storyStatus: 'loading' });
      },
    }).then(
      (result) => {
        const story = cleanNote(result.text);
        patch({ story, storyStatus: story ? 'done' : 'none', source: { kind: 'ai', label: authorLine(result.provider, result.model) } });
      },
      (error) => {
        if (hooks.signal?.aborted) return;
        // El mensaje completo: en el escritorio incluye lo que dijo la herramienta (p. ej. «Please run /login»).
        return fromWikipedia(errorMessage(error) || `${ai?.label ?? 'La IA'} no respondió.`);
      },
    );

  if (ai) {
    const fallbackText = criteria.scene && country ? `${criteria.scene} de ${country.name}` : country ? `música poco conocida de ${country.name}` : '';
    const picks: AiJob = {
      task: 'picks',
      input: {
        text: criteria.text.trim() || fallbackText,
        country: place?.code,
        placeName: place?.name,
        scene: criteria.scene || undefined,
        decade: criteria.decade || undefined,
        popularity: criteria.popularity,
        count: criteria.count,
        variant: hooks.variant || undefined,
        // Otra selección: un enfoque distinto cada vez, para que no se repita.
        angle: hooks.variant ? randomAngle() : undefined,
        avoidArtists: [...new Set([...(hooks.avoidArtists ?? []), ...(hooks.known?.names ?? [])])].slice(0, 80) || undefined,
        surprise: surprise || undefined,
      },
    };
    // Con sorpresa, el tema lo elige la IA: la nota espera a saberlo.
    let noteStarted = false;
    if (!surprise) {
      noteStarted = true;
      story = writeNote(noteJob(criteria, interp));
    }
    source = {
      run: async ({ onMeta, onPick }) => {
        let consumed = '';
        let reader = new PicksReader(
          (meta) => {
            patch({
              title: meta.title || note.title,
              interpretation: meta.interpretation || note.interpretation,
              countries: meta.countries.length ? meta.countries : note.countries,
              chips: surprise && meta.title ? [meta.title, ...note.chips].slice(0, 4) : note.chips,
            });
            if (!noteStarted) {
              noteStarted = true;
              story = writeNote(noteJob({ ...criteria, countryCode: meta.countries[0] ?? criteria.countryCode }, null, meta.title || meta.interpretation));
            }
            onMeta(meta);
          },
          (pick) => onPick(pick),
        );
        const feed = (text: string) => {
          if (text.startsWith(consumed)) reader.push(text.slice(consumed.length));
          else {
            // La herramienta reescribió la respuesta (p. ej. un reintento): se relee entera (sin repetir canciones).
            const seen = new Set(reader.picks.map((p) => `${p.artist.toLowerCase()}::${p.title.toLowerCase()}`));
            reader = new PicksReader(undefined, (pick) => !seen.has(`${pick.artist.toLowerCase()}::${pick.title.toLowerCase()}`) && onPick(pick));
            reader.push(text);
          }
          consumed = text;
        };
        try {
          await runAi(picks, { signal: hooks.signal, onText: feed });
        } catch (error) {
          if (!noteStarted) {
            noteStarted = true;
            story = fromWikipedia(errorMessage(error));
          } else if (!note.aiProblem) patch({ aiProblem: errorMessage(error) });
          throw error;
        }
        if (!noteStarted) {
          noteStarted = true;
          story = fromWikipedia();
        }
      },
    };
  } else {
    story = fromWikipedia();
  }

  const known = hooks.known;
  const { tracks, log } = await discover(criteria, {
    bridge,
    accounts: useAccounts.getState().accounts,
    signal: hooks.signal,
    interpretation: interp,
    ai: source,
    onProgress: hooks.onProgress,
    onPartial: hooks.onPartial,
    exclude: known ? (t) => known.ids.has(t.id) || known.artists.has(normalize(t.artist.split(',')[0] ?? t.artist)) : undefined,
  });
  // Que la nota llegue antes de guardar la exploración (sin esperar de más).
  await Promise.race([story, new Promise((r) => setTimeout(r, 6000))]);
  patch({ method: describeMethod(criteria, log), selection: log.selection || undefined });
  return { tracks, note };
}
