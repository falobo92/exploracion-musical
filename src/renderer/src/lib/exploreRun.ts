import { modelLabel } from '@shared/aiModels';
import type { AiPlan, AiPlanRequest, Track } from '@shared/types';
import { normalize } from '@shared/text';
import { bridge, errorMessage, isLoginError } from '@/platform/bridge';
import { countryByCode } from '@/data/countries';
import { pickAi, useAccounts } from '@/stores/accounts';
import { aiModelFor, useSettings } from '@/stores/settings';
import { describeMethod, discover, type Criteria } from './discovery';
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

/**
 * Una exploración completa: nota (tu IA o Wikipedia) + canciones. No toca la interfaz:
 * avisa por los `hooks`, así sirve igual para lo que ves y para preparar algo en segundo plano.
 */
export async function runExploration(criteria: Criteria, hooks: ExploreHooks = {}): Promise<{ tracks: Track[]; note: ExploreNote }> {
  const interp = criteria.text.trim() ? interpret(criteria.text) : null;
  const country = countryByCode(criteria.countryCode);
  // País nombrado en la frase («chile», «rock chileno»): también se le pide a la IA que lo respete.
  const place = country ?? (interp?.places.length === 1 ? countryByCode(interp.places[0]) : undefined);
  let note = baseNote(criteria, interp);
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

  const ai = pickAi(useAccounts.getState().ai, useSettings.getState().aiProvider);
  let plan: Promise<AiPlan | null> | undefined;
  let story: Promise<void> = Promise.resolve();
  if (ai) {
    const request: AiPlanRequest = {
      text: criteria.text.trim() || (criteria.scene && country ? `${criteria.scene} de ${country.name}` : country ? `música poco conocida de ${country.name}` : ''),
      country: place?.code,
      placeName: place?.name,
      scene: criteria.scene || undefined,
      decade: criteria.decade || undefined,
      popularity: criteria.popularity,
      count: criteria.count,
      variant: hooks.variant || undefined,
      avoidArtists: hooks.known?.names.length ? hooks.known.names.slice(0, 60) : undefined,
    };
    const byModel = (model?: string) => {
      const name = modelLabel(model);
      if (ai.id === 'gateway') return `Escrito por ${name ?? 'la IA'} de tu cuenta de Vercel`;
      if (ai.id === 'geminiKey') return `Escrito por ${name ?? 'Gemini'} con tu clave de Google`;
      if (ai.id === 'ollama') return `Escrito por ${name ?? 'Ollama'} en tu equipo`;
      return `Escrito por ${name ?? ai.label} con tu cuenta`;
    };
    plan = bridge.ai.plan(request, ai.id, aiModelFor(ai.id)).then(
      (p) => {
        const by = byModel(p.model);
        patch({
          title: p.title || note.title,
          interpretation: p.interpretation || note.interpretation,
          story: p.story,
          storyStatus: p.story ? 'done' : 'none',
          source: { kind: 'ai', label: by },
          countries: p.countries.length ? p.countries : note.countries,
        });
        return p;
      },
      async (error) => {
        // El mensaje completo: en el escritorio incluye lo que dijo la herramienta (p. ej. «Please run /login»).
        const message = errorMessage(error) || `${ai.label} no tiene la sesión iniciada.`;
        story = fromWikipedia(message);
        if (isLoginError(error) && ai.id !== 'gateway' && ai.id !== 'geminiKey') void useAccounts.getState().refreshAi();
        return null;
      },
    );
  } else {
    story = fromWikipedia();
  }

  const known = hooks.known;
  const { tracks, log } = await discover(criteria, {
    bridge,
    accounts: useAccounts.getState().accounts,
    signal: hooks.signal,
    interpretation: interp,
    plan,
    onProgress: hooks.onProgress,
    onPartial: hooks.onPartial,
    exclude: known ? (t) => known.ids.has(t.id) || known.artists.has(normalize(t.artist.split(',')[0] ?? t.artist)) : undefined,
  });
  // Que la nota (Wikipedia) llegue antes de guardar la exploración.
  await Promise.race([story, new Promise((r) => setTimeout(r, 4000))]);
  patch({ method: describeMethod(criteria, log), selection: log.selection || undefined });
  return { tracks, note };
}
