import { GATEWAY_MODELS } from '@shared/types';
import { TIER_CHOICES, isTiered, modelLabel, type TieredProvider } from '@shared/aiModels';
import { ArrowLeft, ArrowUpRight, Bookmark, Play, RefreshCw, Share, Sparkles } from 'lucide-react';
import { countryByCode } from '@/data/countries';
import { hasAnyFilter, popularityInfo } from '@/lib/discovery';
import { formatAgo, plural } from '@/lib/format';
import { cx } from '@/lib/cx';
import { hoverIntent } from '@/lib/intent';
import { bridge, isDesktop } from '@/platform/bridge';
import { useAccounts, useActiveAi } from '@/stores/accounts';
import { useExplore, type ExploreNote } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { EXAMPLES, Filters, SearchBox, submitExplore } from '@/components/Search';
import { TrackList } from '@/components/tracks';
import { Button, Chip, EmptyState, Spinner } from '@/components/ui';

/* ─────────────── Portada ─────────────── */

/** «Claude Opus con tu cuenta», «Gemini 3 Flash con tu clave»… */
function useAiName(ai: ReturnType<typeof useActiveAi>): string {
  const tiers = useSettings((s) => s.aiTiers);
  const geminiModel = useSettings((s) => s.geminiModel);
  const gatewayModel = useSettings((s) => s.gatewayModel);
  const ollamaModel = useSettings((s) => s.ollamaModel);
  const agyModel = useSettings((s) => s.agyModel);
  if (!ai) return '';
  if (ai.id === 'gemini') return `${(ai.models ?? []).includes(agyModel) ? modelLabel(agyModel) : 'Gemini'} con tu cuenta de Google`;
  if (ai.id === 'geminiKey') return `${modelLabel(geminiModel) ?? 'Gemini'} con tu clave`;
  if (ai.id === 'gateway') return `${GATEWAY_MODELS.find((m) => m.id === gatewayModel)?.label ?? 'La IA'} de Vercel`;
  if (ai.id === 'ollama') return `${ollamaModel || ai.account || 'Ollama'} en tu equipo`;
  const tier = isTiered(ai.id) ? TIER_CHOICES[ai.id].find((c) => c.id && c.id === tiers[ai.id as TieredProvider]) : undefined;
  if (!tier) return `${ai.label} con tu cuenta`;
  return ai.id === 'chatgpt' ? `ChatGPT (${tier.label.toLowerCase()}) con tu cuenta` : `${ai.label} ${tier.label} con tu cuenta`;
}

function AiLine() {
  const ai = useActiveAi();
  const name = useAiName(ai);
  const checked = useAccounts((s) => s.aiChecked);
  if (!checked && isDesktop) return <span />;
  return (
    <p className="text-[13px] leading-relaxed text-ink-3">
      {ai ? (
        <>
          <span className="mr-1.5 inline-block size-1.5 translate-y-[-1px] rounded-full bg-accent" />
          {name} escribirá una nota sobre el estilo y elegirá canciones concretas.{' '}
          <button type="button" onClick={() => useUi.getState().setView('settings')} className="text-ink-3 underline decoration-line-2 underline-offset-2 hover:text-ink">
            Cambiar modelo
          </button>
        </>
      ) : (
        <>
          Sin IA conectada, la nota sale de Wikipedia.{' '}
          <button type="button" onClick={() => useUi.getState().setView('settings')} className="text-accent hover:underline">
            {isDesktop ? 'Conectar Claude, ChatGPT o Gemini' : 'Activar Gemini gratis'}
          </button>
        </>
      )}
    </p>
  );
}

function Hero() {
  const recent = useExplore((s) => s.recent);
  // Tus búsquedas recientes primero (salen al instante, desde la caché) y luego ejemplos.
  const chips = [...new Set([...recent.slice(0, 4).map((r) => r.text), ...EXAMPLES])].slice(0, 8);
  return (
    <div className="mx-auto flex min-h-full max-w-[960px] flex-col justify-center px-6 py-12 sm:px-10">
      <div className="stagger flex flex-col">
        <p className="kicker animate-rise">Música poco conocida de todo el mundo</p>
        <h1 className="mt-4 animate-rise font-display text-[52px] leading-[0.95] tracking-[-0.015em] text-ink sm:text-[76px]">
          ¿Qué quieres <span className="italic">descubrir</span>?
        </h1>
        <div className="relative z-20 mt-10 animate-rise">
          <SearchBox variant="hero" />
        </div>
        <Filters className="mt-4 animate-rise" />
        <div className="mt-10 animate-rise">
          <p className="kicker mb-3">{recent.length ? 'Vuelve a' : 'Prueba con'}</p>
          <div className="flex flex-wrap gap-x-1.5 gap-y-2">
            {chips.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => submitExplore(e)}
                {...hoverIntent(() => useExplore.getState().prefetch({ text: e }))}
                className="rounded-full border border-line px-3 py-1 font-serif text-[15px] italic text-ink-2 transition-colors hover:border-accent hover:text-accent"
              >
                {e}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-12 flex animate-rise flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
          <AiLine />
          <button
            type="button"
            onClick={() => useUi.getState().setView('map')}
            className="inline-flex items-center gap-1 text-[13px] text-ink-2 transition-colors hover:text-accent"
          >
            O explora desde el mapa <ArrowUpRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─────────────── Nota (IA o Wikipedia) ─────────────── */

function StorySkeleton({ label }: { label: string }) {
  return (
    <div className="mt-5" aria-live="polite">
      <div className="flex items-center gap-2 text-[12.5px] text-ink-3">
        <Spinner size={12} /> {label}
      </div>
      <div className="mt-4 flex flex-col gap-2.5">
        {[100, 94, 97, 62].map((w, i) => (
          <div key={i} className="h-3 animate-pulse rounded-full bg-sunken" style={{ width: `${w}%`, animationDelay: `${i * 120}ms` }} />
        ))}
      </div>
    </div>
  );
}

function Note({ note }: { note: ExploreNote }) {
  const ai = useActiveAi();
  const paragraphs = note.story
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const countries = note.countries.map((c) => countryByCode(c)).filter((c): c is NonNullable<typeof c> => Boolean(c));
  return (
    <article className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {note.novelty ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-2.5 py-0.5 text-[12px] font-medium text-accent">
            <Sparkles size={12} /> Nuevo para ti
          </span>
        ) : (
          <p className="kicker">Nota</p>
        )}
        {note.cachedAt && (
          <span className="text-[12px] text-ink-3" title="Esta exploración se guardó en tu equipo para que salga al instante">
            Guardada {formatAgo(note.cachedAt)}
          </span>
        )}
      </div>
      <h1 className="mt-2 font-display text-[40px] leading-[1] tracking-[-0.01em] text-ink sm:text-[46px]">{note.title}</h1>
      {note.interpretation && <p className="mt-3 text-[14px] leading-relaxed text-ink-2">{note.interpretation}</p>}
      {note.chips.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {note.chips.map((c) => (
            <Chip key={c}>{c}</Chip>
          ))}
        </div>
      )}

      {note.storyStatus === 'loading' && <StorySkeleton label={ai ? `${ai.label} está escribiendo…` : 'Buscando contexto…'} />}
      {note.storyStatus === 'done' && paragraphs.length > 0 && (
        <div className="prose-note mt-5 animate-fade">
          {paragraphs.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      )}
      {note.source && note.storyStatus === 'done' && (
        <p className="mt-3 text-[12px] text-ink-3">
          {note.source.url ? (
            <button type="button" className="hover:text-accent hover:underline" onClick={() => void bridge.system.openExternal(note.source!.url!)}>
              {note.source.label}
            </button>
          ) : (
            note.source.label
          )}
        </p>
      )}
      {note.aiProblem && (
        <p className="mt-3 rounded-lg bg-sunken px-3 py-2 text-[12.5px] leading-snug text-ink-2">
          La IA no respondió: {note.aiProblem}{' '}
          <button type="button" className="text-accent hover:underline" onClick={() => useUi.getState().setView('settings')}>
            Revisar
          </button>
        </p>
      )}

      {note.selection && (
        <div className="mt-5 border-t border-line pt-4">
          <p className="kicker mb-1.5">En esta selección</p>
          <p className="text-[13px] leading-relaxed text-ink-2">{note.selection}</p>
        </div>
      )}

      {note.method && (
        <details className="group mt-6 border-t border-line pt-4">
          <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-medium text-ink [&::-webkit-details-marker]:hidden">
            Cómo elegí estas canciones
            <span className="text-[16px] leading-none text-ink-3 transition-transform group-open:rotate-45">+</span>
          </summary>
          <p className="mt-2 whitespace-pre-line text-[13px] leading-relaxed text-ink-2">{note.method}</p>
        </details>
      )}

      {countries.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <p className="kicker mb-2">En el mapa</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {countries.slice(0, 6).map((c) => (
              <button
                key={c.code}
                type="button"
                onClick={() => {
                  useUi.getState().setMapCountry(c.code);
                  useUi.getState().setView('map');
                }}
                className="text-[13px] text-accent hover:underline"
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

/* ─────────────── Resultados ─────────────── */

function Results() {
  const results = useExplore((s) => s.results);
  const note = useExplore((s) => s.note);
  const status = useExplore((s) => s.status);
  const progress = useExplore((s) => s.progress);
  const error = useExplore((s) => s.error);
  const popularity = useExplore((s) => s.criteria.popularity);
  const canRepeat = useExplore((s) => hasAnyFilter(s.criteria));
  const novelty = Boolean(note?.novelty);
  const running = status === 'running';
  const title = note?.title ?? 'Exploración';
  const pop = popularityInfo(popularity);

  return (
    <div className="mx-auto max-w-[1240px] px-5 pb-16 pt-6 sm:px-8">
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => useExplore.getState().clear()}
          aria-label="Nueva búsqueda"
          title="Nueva búsqueda"
          className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-sunken hover:text-ink"
        >
          <ArrowLeft size={17} />
        </button>
        <div className="min-w-0 flex-1">
          <SearchBox variant="compact" />
          <Filters className="mt-3" autoRun />
        </div>
      </div>

      <div className="mt-10 grid gap-10 @min-[1100px]:grid-cols-[minmax(320px,380px)_1fr] @min-[1100px]:gap-14">
        <aside className="max-w-[680px] @min-[1100px]:sticky @min-[1100px]:top-6 @min-[1100px]:self-start">{note && <Note note={note} />}</aside>

        <section className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div className="min-w-0">
              <div className="text-[14px] font-medium text-ink">
                {results.length ? plural(results.length, 'canción', 'canciones') : running ? 'Buscando canciones' : 'Sin canciones'}
              </div>
              <div className="truncate text-[12.5px] text-ink-3" aria-live="polite">
                {running ? progress || 'Explorando…' : `${pop.label} · ${pop.hint.toLowerCase()}`}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {running && (
                <Button size="sm" variant="ghost" onClick={() => useExplore.getState().cancel()}>
                  Detener
                </Button>
              )}
              {!running && results.length > 0 && (novelty || canRepeat) && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={novelty ? <Sparkles size={14} /> : <RefreshCw size={14} />}
                  title={novelty ? 'Otro país que nunca escuchaste' : 'Otras canciones para la misma búsqueda'}
                  onClick={() => void (novelty ? useExplore.getState().discoverNew() : useExplore.getState().again())}
                  {...(novelty ? hoverIntent(() => useExplore.getState().prepareNew(), 200) : {})}
                >
                  <span className="max-sm:hidden">{novelty ? 'Otro nuevo' : 'Otra selección'}</span>
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                icon={<Share size={14} />}
                disabled={!results.length}
                aria-label="Exportar"
                onClick={() => useUi.getState().openDialog('export', title, results)}
              >
                <span className="max-sm:hidden">Exportar</span>
              </Button>
              <Button size="sm" icon={<Bookmark size={14} />} disabled={!results.length} onClick={() => useUi.getState().openDialog('save', title, results)}>
                Guardar
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={<Play size={13} className="fill-current" />}
                disabled={!results.length}
                onClick={() => usePlayer.getState().playList(results, 0, title)}
              >
                Reproducir
              </Button>
            </div>
          </div>
          {running && <div className="loading-line" />}

          {results.length > 0 ? (
            <TrackList tracks={results} label={title} className={cx('mt-1')} />
          ) : running ? (
            <div className="flex flex-col gap-1 pt-3" aria-hidden>
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="flex items-center gap-3 py-2">
                  <div className="size-10 animate-pulse rounded-md bg-sunken" />
                  <div className="flex-1">
                    <div className="h-3 w-1/3 animate-pulse rounded-full bg-sunken" />
                    <div className="mt-2 h-2.5 w-1/5 animate-pulse rounded-full bg-sunken" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              title="Nada por aquí"
              action={
                popularity !== 'any' ? (
                  <Button variant="primary" onClick={() => void useExplore.getState().run({ popularity: 'any' })}>
                    Probar con cualquier popularidad
                  </Button>
                ) : undefined
              }
            >
              {error ?? 'No encontré canciones con esa combinación.'}
            </EmptyState>
          )}
        </section>
      </div>
    </div>
  );
}

export function ExploreView() {
  const hasResults = useExplore((s) => s.status !== 'idle' || s.results.length > 0);
  return (
    <div data-scroll className="@container h-full overflow-y-auto">
      {hasResults ? <Results /> : <Hero />}
    </div>
  );
}
