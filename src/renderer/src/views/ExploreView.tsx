import { useState } from 'react';
import { modelChoices, resolveChoice } from '@shared/aiModels';
import { ArrowLeft, ArrowUpRight, AudioLines, Bookmark, ChevronDown, Clock, Globe2, MapPin, Play, RefreshCw, Search, Share, Sparkles } from 'lucide-react';
import cityPop from '@/assets/city-pop.webp';
import ethioJazz from '@/assets/ethio-jazz.webp';
import tropicalia from '@/assets/tropicalia.webp';
import postPunk from '@/assets/post-punk.webp';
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
import { useUsageSummary } from '@/components/AiUsageMonitor';
import { Button, Chip, EmptyState, Spinner } from '@/components/ui';

/* ─────────────── Portada ─────────────── */

/** «Sonnet · razonamiento bajo con tu cuenta», «Gemini 3 Flash con tu clave»… */
function useAiName(ai: ReturnType<typeof useActiveAi>): string {
  const saved = useSettings((s) => (ai ? s.aiChoices[ai.id] : undefined));
  if (!ai) return '';
  const resolved = resolveChoice(ai, saved);
  const model = modelChoices(ai).find((m) => m.id === resolved.model);
  const name = model?.id ? (ai.id === 'claude' ? `Claude ${model.label}` : model.label) : ai.id === 'geminiKey' ? 'Gemini' : ai.id === 'gateway' ? 'La IA' : ai.label;
  const where = ai.id === 'gemini' ? 'con tu cuenta de Google' : ai.id === 'geminiKey' ? 'con tu clave' : ai.id === 'gateway' ? 'de Vercel' : ai.id === 'ollama' ? 'en tu equipo' : 'con tu cuenta';
  return `${name} ${where}`;
}

function AiLine() {
  const ai = useActiveAi();
  const name = useAiName(ai);
  const usage = useUsageSummary(ai?.id);
  const checked = useAccounts((s) => s.aiChecked);
  if (!checked && isDesktop) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-4 text-[12.5px] leading-relaxed text-ink-3">
      <Sparkles size={14} className="text-accent" aria-hidden />
      {ai ? (
        <span>Selección y notas de {name}{usage && ` · ${usage}`}</span>
      ) : (
        <span>Notas de Wikipedia</span>
      )}
      <button type="button" onClick={() => useUi.getState().setView('settings')} className="inline-flex items-center gap-1 font-medium text-ink-2 hover:text-accent">
        {ai ? 'Cambiar modelo' : isDesktop ? 'Conectar IA' : 'Activar Gemini'} <ArrowUpRight size={13} />
      </button>
    </div>
  );
}

const FEATURED_SCENES = [
  { code: 'JP', scene: 'City pop', image: cityPop },
  { code: 'ET', scene: 'Ethio-jazz', image: ethioJazz },
  { code: 'BR', scene: 'Tropicália', image: tropicalia },
  { code: 'CL', scene: 'Post-punk chileno', label: 'Post-punk', image: postPunk },
];

function FeaturedScenes() {
  return (
    <section aria-labelledby="featured-heading">
      <div className="mb-3 flex items-center justify-between gap-2 sm:mb-4">
        <h2 id="featured-heading" className="text-[18px] font-semibold tracking-tight sm:text-[21px]">Escenas del mundo</h2>
        <button
          type="button"
          onClick={() => useUi.getState().setView('map')}
          className="flex h-9 items-center gap-1.5 text-[13px] font-medium text-accent transition-colors hover:text-accent-strong"
        >
          <Globe2 size={15} className="max-[375px]:hidden" /> Ver mapa <ArrowUpRight size={14} />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 @min-[680px]:grid-cols-4 @min-[880px]:gap-4">
        {FEATURED_SCENES.map(({ code, scene, image, label }) => (
          <button
            type="button"
            key={code}
            onClick={() => void useExplore.getState().run({ text: '', countryCode: code, scene })}
            className="group relative isolate flex aspect-[1.34] min-w-0 flex-col items-start justify-end overflow-hidden rounded-2xl bg-sunken p-3.5 text-left text-white @min-[900px]:p-[18px] @min-[1100px]:aspect-[1.55]"
          >
            <img src={image} alt="" draggable={false} className="absolute inset-0 -z-20 size-full object-cover transition-transform duration-500 group-hover:scale-105 group-focus-visible:scale-105" />
            <span className="absolute inset-0 -z-10 bg-linear-to-t from-black/90 via-black/25 to-transparent" />
            <span className="absolute top-3 right-3 grid size-8 translate-y-1 place-items-center rounded-full bg-black/45 opacity-0 backdrop-blur-sm transition-all group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
              <ArrowUpRight size={17} />
            </span>
            <span className="text-[16px] leading-tight font-semibold tracking-[-0.02em] @min-[900px]:text-[19px]">
              {label ?? scene}
            </span>
            <span className="mt-1 flex items-center gap-1 text-[12px] text-white/90 @min-[900px]:text-[13px]">
              <MapPin size={13} aria-hidden /> {countryByCode(code)?.name}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function SearchIdeas() {
  const recent = useExplore((s) => s.recent);
  const [offset, setOffset] = useState(0);
  const examples = [...EXAMPLES.slice(offset), ...EXAMPLES.slice(0, offset)];
  const searches = recent.slice(0, 3);
  const ideas = examples.filter((e) => !searches.some((r) => r.text === e)).slice(0, 5 - searches.length);
  return (
    <section aria-labelledby="ideas-heading">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="ideas-heading" className="text-[18px] font-semibold tracking-tight sm:text-[20px]">
          {searches.length ? 'Búsquedas e ideas' : 'Ideas para buscar'}
        </h2>
        <button
          type="button"
          onClick={() => setOffset((offset + ideas.length) % EXAMPLES.length)}
          className="flex h-9 items-center gap-1.5 text-[13px] font-medium text-ink-2 hover:text-accent"
        >
          <RefreshCw size={14} /> Otras ideas
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {searches.map(({ text, criteria }) => (
          <button key={text} type="button" onClick={() => void useExplore.getState().run(criteria)} className="search-idea" title={text}>
            <Clock size={14} /> <span className="truncate">{text}</span>
          </button>
        ))}
        {ideas.map((idea) => (
          <button
            key={idea}
            type="button"
            onClick={() => submitExplore(idea)}
            {...hoverIntent(() => useExplore.getState().prefetch({ text: idea }))}
            className="search-idea"
          >
            <Search size={14} /> {idea}
          </button>
        ))}
      </div>
    </section>
  );
}

function Hero() {
  return (
    <div className="explore-home">
      <div className="explore-art" aria-hidden />
      <div className="relative mx-auto max-w-[1280px] px-[clamp(18px,5cqw,64px)] pb-9">
        <div className="explore-title flex flex-col justify-center">
          <p className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.15em] text-[#b6d4ff] uppercase max-sm:hidden">
            <AudioLines size={18} /> Música de todo el mundo
          </p>
          <h1 className="font-display leading-[1.055] tracking-[-0.015em] text-white sm:mt-3">
            ¿Qué quieres <em className="block text-[#a6caff]">descubrir?</em>
          </h1>
        </div>
        <SearchBox variant="hero" />
        <Filters className="mt-4" />
        <div className="mt-5 flex flex-col gap-6 sm:mt-9 sm:gap-8">
          <FeaturedScenes />
          <SearchIdeas />
          <AiLine />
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
  const [expanded, setExpanded] = useState(false);
  const paragraphs = note.story
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const countries = note.countries.map((c) => countryByCode(c)).filter((c): c is NonNullable<typeof c> => Boolean(c));
  return (
    <article className="min-w-0 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {note.novelty ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-2.5 py-0.5 text-[12px] font-medium text-accent">
            <Sparkles size={12} /> Nuevo para ti
          </span>
        ) : (
          <p className="kicker @max-[1100px]:hidden">Nota</p>
        )}
        {note.cachedAt && (
          <span className="text-[12px] text-ink-3" title="Esta exploración se guardó en tu equipo para que salga al instante">
            Guardada {formatAgo(note.cachedAt)}
          </span>
        )}
      </div>
      <h1 className="mt-1 font-display text-[32px] leading-[1.05] tracking-[-0.01em] text-ink sm:text-[46px]">{note.title}</h1>
      {note.interpretation && <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{note.interpretation}</p>}
      {note.aiProblem && (
        <p className="mt-3 rounded-lg bg-sunken px-3 py-2 text-[12.5px] leading-snug text-ink-2">
          {note.aiProblem}{' '}
          <button type="button" className="text-accent hover:underline" onClick={() => useUi.getState().setView('settings')}>
            Revisar
          </button>
        </p>
      )}

      {note.storyStatus === 'loading' && <StorySkeleton label={ai ? `${ai.label} está escribiendo…` : 'Buscando contexto…'} />}
      {(paragraphs.length > 0 || note.selection || note.method || note.source || note.chips.length > 0 || countries.length > 0) && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="exploration-details"
          className="mt-2 flex items-center gap-1 py-1 text-[13px] font-medium text-accent @min-[1100px]:hidden"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Ocultar detalles' : paragraphs.length ? 'Leer nota y detalles' : 'Ver detalles'}
          <ChevronDown size={15} className={cx('transition-transform', expanded && 'rotate-180')} />
        </button>
      )}
      <div id="exploration-details" className={cx(!expanded && 'hidden @min-[1100px]:block')}>
        {note.chips.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5 [&>span]:h-auto [&>span]:max-w-full [&>span]:py-0.5">
            {note.chips.map((c) => (
              <Chip key={c}>{c}</Chip>
            ))}
          </div>
        )}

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
      </div>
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
    <div className="mx-auto max-w-[1240px] px-4 pt-5 pb-16 sm:px-8">
      <div className="flex items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => useExplore.getState().clear()}
          aria-label="Nueva búsqueda"
          title="Nueva búsqueda"
          className="grid size-10 shrink-0 place-items-center rounded-full border border-line text-ink-2 transition-colors hover:bg-sunken hover:text-ink"
        >
          <ArrowLeft size={19} />
        </button>
        <div className="min-w-0 flex-1">
          <SearchBox variant="compact" />
        </div>
      </div>
      <Filters className="mt-3" autoRun />

      <div className={cx('mt-4 grid grid-cols-1 gap-4 sm:mt-8 sm:gap-6', note && '@min-[1100px]:grid-cols-[minmax(300px,32%)_minmax(0,1fr)] @min-[1100px]:gap-10')}>
        {note && (
          <aside className="min-w-0 @min-[1100px]:sticky @min-[1100px]:top-5 @min-[1100px]:self-start">
            <Note key={note.title} note={note} />
          </aside>
        )}

        <section className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div className="min-w-0">
              <div className="text-[16px] font-semibold text-ink">
                {results.length ? plural(results.length, 'canción', 'canciones') : running ? 'Buscando canciones' : 'Sin canciones'}
              </div>
              <div className="text-[12.5px] text-ink-3" aria-live="polite">
                {running ? progress || 'Explorando…' : `${pop.label} · ${pop.hint.toLowerCase()}`}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 max-sm:[&>button]:px-2.5">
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
                  aria-label={novelty ? 'Otro país nuevo' : 'Otra selección'}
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
          {running && <div className="loading-line h-0.5" />}

          {results.length > 0 ? (
            <TrackList tracks={results} label={title} className="mt-4" />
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
              title={status === 'error' ? 'No se pudo completar la búsqueda' : 'Sin coincidencias'}
              icon={<Search size={25} />}
              action={
                status === 'error' ? (
                  <Button variant="primary" onClick={() => void useExplore.getState().run()}>Reintentar</Button>
                ) : popularity !== 'any' ? (
                  <Button variant="primary" onClick={() => void useExplore.getState().run({ popularity: 'any' })}>
                    Ampliar popularidad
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
    <div key={hasResults ? 'results' : 'home'} data-scroll className="@container h-full overflow-y-auto">
      {hasResults ? <Results /> : <Hero />}
    </div>
  );
}
