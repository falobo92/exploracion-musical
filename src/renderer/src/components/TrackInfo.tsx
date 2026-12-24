import { useEffect, useRef, useState, type FormEvent } from 'react';
import { create } from 'zustand';
import { ArrowUp, Play, RefreshCw } from '@/components/icons';
import { cityName } from '@shared/cities';
import { jobKey, parseTrackInfo, type AiJob, type TrackRef } from '@shared/aiTasks';
import { songKey } from '@shared/trackMatch';
import { normalize } from '@shared/text';
import type { ArtistPage, KnowledgeSummary, Track, TrackInfoFact } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { activeAi, authorLine, cachedAi, runAi, type AiRun } from '@/lib/ai';
import { cacheGet, cacheSet } from '@/lib/cache';
import { nameWidth } from '@/lib/nameWidth';
import { cx } from '@/lib/cx';
import { isInfoRequest } from '@/lib/ficheRequest';
import { formatAgo } from '@/lib/format';
import { phaseOf } from '@/lib/playback';
import { leadName } from '@/lib/past';
import { agrees, discLines, discTracks, instrumentsText, nearbyMusic, opening, questionsFor, songContext, type Disc, type Nearby, type SongContext } from '@/lib/songContext';
import { splitTitle } from '@/lib/title';
import { bridge, errorMessage } from '@/platform/bridge';
import { useActiveAi } from '@/stores/accounts';
import { artistKey, countryOfTrack, useLibrary } from '@/stores/library';
import { useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { FromHere } from './FromHere';
import { PersonalNote } from './PersonalNote';
import { Record } from './Record';
import { Artwork, Button, Spinner } from './ui';

/** Las fichas no cambian: se guardan 60 días. Las respuestas a preguntas, 14. */
const INFO_TTL = 60 * 24 * 3600_000;
const ASK_TTL = 14 * 24 * 3600_000;

/** La canción cuya ficha pidió la persona (la única que puede gastar una consulta). */
const useRequest = create<{ id: string | null }>(() => ({ id: null }));
const currentTrack = () => {
  const { queue, index } = usePlayer.getState();
  return queue[index] ?? null;
};
// Se escucha desde que carga la app: `I` o el menú de una pista piden la ficha antes de que el panel exista.
useUi.subscribe((next, prev) => {
  if (isInfoRequest(next, prev)) useRequest.setState({ id: (next.infoTrack ?? currentTrack())?.id ?? null });
});

function refOf(track: Track, wiki?: KnowledgeSummary | null, context?: SongContext | null): TrackRef {
  const known = useLibrary.getState().artistCountry;
  const code = (track.artistId && known[track.artistId]) || known[artistKey(track.artist)] || (!track.countryUnchecked ? track.countryCode : undefined);
  return {
    artist: track.artist.split(',')[0].trim(),
    title: track.title,
    album: track.album,
    // Solo lo comprobado: un año estimado se le devolvería a la IA como si fuera un hecho.
    year: track.estimatedYear ? undefined : track.year,
    place: code ? countryByCode(code)?.name : undefined,
    city: track.aboutSource === 'ai' ? undefined : track.city,
    style: track.genreSource && track.genreSource !== 'ai' ? track.style : undefined,
    reference: (wiki?.extract ?? context?.description)?.slice(0, 1200),
    discs: context?.discs.length ? discLines(context.discs) : undefined,
  };
}

interface Written {
  text: string;
  /** 'none': no hay nada guardado y nadie la ha pedido. */
  status: 'idle' | 'none' | 'loading' | 'done' | 'error';
  author?: string;
  at?: number;
  truncated?: boolean;
  error?: string;
}

const written = (result: AiRun): Written => ({
  text: result.text,
  status: 'done',
  author: authorLine(result.provider, result.model),
  at: result.cached ? result.at : undefined,
  truncated: result.truncated,
});

/**
 * Corre una tarea de IA y muestra su texto mientras se escribe. Con `generate` en falso solo
 * enseña lo que ya estaba guardado. El contexto (país, año…) queda fijado al empezar: que llegue
 * después no corta la consulta ni paga otra, porque la clave es artista + título.
 */
function useAiText(job: AiJob, ttl: number, generate = true): Written & { regenerate: () => void } {
  const [state, setState] = useState<Written>({ text: '', status: 'idle' });
  const [round, setRound] = useState(0);
  const fresh = useRef(false);
  const run = generate || round > 0;
  const key = jobKey(job);
  useEffect(() => {
    if (!activeAi()) {
      setState({ text: '', status: 'idle' });
      return;
    }
    const controller = new AbortController();
    const show = (next: Written) => !controller.signal.aborted && setState(next);
    if (!run) {
      void cachedAi(job).then(
        (hit) => show(hit ? written(hit) : { text: '', status: 'none' }),
        () => show({ text: '', status: 'none' }),
      );
      return () => controller.abort();
    }
    setState({ text: '', status: 'loading' });
    runAi(job, {
      signal: controller.signal,
      cacheMs: ttl,
      fresh: fresh.current,
      onText: (text) => setState((s) => ({ ...s, text })),
    }).then(
      (result) => show(written(result)),
      (error) => !controller.signal.aborted && setState((s) => ({ ...s, status: 'error', error: errorMessage(error) })),
    );
    fresh.current = false;
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, round, run]);
  return {
    ...state,
    regenerate: () => {
      fresh.current = true;
      setRound((r) => r + 1);
    },
  };
}

function Paragraphs({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <>
      {blocks.map((block, i) => {
        const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
        if (lines.every((l) => /^[-*•]\s/.test(l))) {
          return (
            <ul key={i} className="mt-1.5 space-y-1.5">
              {lines.map((l, j) => (
                <li key={j} className="prose-note relative pl-4 before:absolute before:left-0 before:top-[0.65em] before:size-1 before:rounded-full before:bg-ink-3">
                  {l.replace(/^[-*•]\s*/, '')}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={i} className="prose-note mt-1.5">
            {lines.join(' ')}
          </p>
        );
      })}
    </>
  );
}

/** Lo que Wikipedia dice del artista. `undefined` mientras se busca; `null` si no tiene artículo. */
export function useWiki(artist: string, country?: string): KnowledgeSummary | null | undefined {
  const [found, setFound] = useState<{ key: string; summary: KnowledgeSummary | null }>();
  const key = `${artist}|${country ?? ''}`;
  useEffect(() => {
    if (!artist) return;
    let alive = true;
    const done = (summary: KnowledgeSummary | null) => alive && setFound((now) => (now?.key === key && now.summary ? now : { key, summary }));
    void bridge.knowledge.summary(artist, { kind: 'artist', hint: country }).then(done, () => done(null));
    // Si Wikipedia no contesta, la ficha se escribe sin ese apoyo.
    const late = setTimeout(() => done(null), 3000);
    return () => {
      alive = false;
      clearTimeout(late);
    };
  }, [artist, country, key]);
  return found?.key === key ? found.summary : undefined;
}

interface Known {
  context: SongContext;
  page: ArtistPage | null;
}

/** Lo que dicen los catálogos. `undefined` mientras se busca; `null` si tardan demasiado para esperarlos. */
export function useSongFacts(track: Track, country?: string): Known | null | undefined {
  const [state, setState] = useState<{ key: string; known: Known | null }>();
  const key = `${track.id}|${country ?? ''}`;
  useEffect(() => {
    let alive = true;
    const done = (known: Known | null) => alive && setState((now) => (now?.key === key && now.known ? now : { key, known }));
    void songContext(bridge, track, country).then(done, () => done(null));
    const late = setTimeout(() => done(null), 5000);
    return () => {
      alive = false;
      clearTimeout(late);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state?.key === key ? state.known : undefined;
}

function Loading({ children }: { children: string }) {
  return (
    <div role="status" className="flex items-center gap-2 text-note text-ink-3">
      <Spinner size={12} /> {children}
    </div>
  );
}

/** Lo que cuenta la IA de la canción, presentado como tarjetas editoriales de curiosidades. */
function Story({ track, fiche, requested, fallback }: { track: Track; fiche: Written; requested: boolean; fallback?: string }) {
  const told = parseTrackInfo(fiche.text);
  const lead = [told?.song, told?.artist].filter(Boolean).join(' ') || (fiche.status === 'loading' ? '' : fallback);
  return (
    <>
      {lead && <div className="curiosity-card headline text-title leading-[1.3] text-ink">{lead}</div>}
      {fiche.status === 'none' && (requested ? (
        <Loading>Reuniendo lo que se sabe…</Loading>
      ) : (
        <Button size="sm" variant="primary" className="self-start" onClick={() => useRequest.setState({ id: track.id })}>
          Contar la historia de esta canción
        </Button>
      ))}
      {told?.era && (
        <section>
          <h4 className="kicker mb-1.5">Su época</h4>
          <div className="curiosity-card">{told.era}</div>
        </section>
      )}
      {fiche.status === 'loading' && <Loading>{told ? 'Escribiendo…' : 'Tu IA está leyendo sobre esta canción…'}</Loading>}
      {fiche.status === 'error' && <p role="alert" className="text-note text-danger">{fiche.error}</p>}
    </>
  );
}

function Facts({ catalog, told }: { catalog: string[]; told: TrackInfoFact[] }) {
  if (!catalog.length && !told.length) return null;
  const items = [...catalog.map((text) => ({ text, sure: true })), ...told];
  return (
    <section>
      <h4 className="kicker mb-2">Curiosidades y datos</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        {items.map((fact) => (
          <div key={fact.text} className="curiosity-card flex flex-col gap-1.5 text-note">
            <p className="text-ink">{fact.text}</p>
            <span className={cx('text-micro font-medium', fact.sure ? 'text-ok' : 'text-ink-3')}>
              {fact.sure ? '● Catálogo verificado' : 'Estimado por IA'}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

const SHOWN = 3;

/** Los discos del artista, con el álbum actual desplegable pista por pista para escucharlo entero. */
function Discs({ track, discs, country }: { track: Track; discs: Disc[]; country?: string }) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [openKey, setOpenKey] = useState<string | null>(() => discs.find((d) => d.here)?.key ?? null);
  const [tracksByKey, setTracksByKey] = useState<Record<string, Track[]>>({});
  const [errorByKey, setErrorByKey] = useState<Record<string, string>>({});
  const currentId = usePlayer((s) => s.queue[s.index]?.id);

  if (!discs.length) return null;
  const at = Math.max(0, discs.findIndex((d) => d.here));
  const from = Math.max(0, Math.min(at - 1, discs.length - SHOWN));
  const shown = all ? discs : discs.slice(from, from + SHOWN);
  const openDisc = discs.find((d) => d.key === openKey) ?? null;

  const inspectDisc = async (disc: Disc, retry = false) => {
    setOpenKey(disc.key);
    if (!retry && tracksByKey[disc.key]?.length) return;
    setErrorByKey((prev) => {
      if (!(disc.key in prev)) return prev;
      const next = { ...prev };
      delete next[disc.key];
      return next;
    });
    setBusy(disc.key);
    let failed = '';
    const tracks = await discTracks(bridge, disc, leadName(track), country).catch((e) => {
      failed = errorMessage(e);
      return [] as Track[];
    });
    setBusy(undefined);
    if (!tracks.length) {
      const msg = failed || `No encontré las canciones de «${disc.title}».`;
      setErrorByKey((prev) => ({ ...prev, [disc.key]: msg }));
      return;
    }
    setTracksByKey((prev) => ({ ...prev, [disc.key]: tracks }));
  };

  const playDisc = async (disc: Disc, startAt?: number) => {
    let tracks = tracksByKey[disc.key];
    if (!tracks?.length) {
      setBusy(disc.key);
      let failed = '';
      tracks = await discTracks(bridge, disc, leadName(track), country).catch((e) => {
        failed = errorMessage(e);
        return [] as Track[];
      });
      setBusy(undefined);
      if (tracks.length) {
        setErrorByKey((prev) => {
          const next = { ...prev };
          delete next[disc.key];
          return next;
        });
        setTracksByKey((prev) => ({ ...prev, [disc.key]: tracks! }));
      } else {
        setErrorByKey((prev) => ({ ...prev, [disc.key]: failed || `No encontré las canciones de «${disc.title}».` }));
      }
    }
    if (!tracks.length) return void useUi.getState().toast(`No encontré las canciones de «${disc.title}».`, 'error');
    const start = startAt ?? (disc.here ? Math.max(0, tracks.findIndex((t) => songKey(t.title) === songKey(track.title))) : 0);
    usePlayer.getState().playList(tracks, start, disc.title);
  };

  const activeTracks = openDisc ? tracksByKey[openDisc.key] : undefined;
  const activeError = openDisc ? errorByKey[openDisc.key] : undefined;

  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="kicker">Álbum y discografía</h4>
        {discs.length > SHOWN && (
          <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="link min-h-8 text-note text-ink-2 hover:text-ink">
            {all ? 'Ver menos' : `Ver los ${discs.length}`}
          </button>
        )}
      </div>

      {openDisc && (
        <div className="mt-2.5 overflow-hidden rounded-2xl bg-sunken p-3">
          <div className="flex items-center gap-3">
            <div className="size-12 shrink-0 overflow-hidden rounded-lg bg-surface">
              <Artwork src={openDisc.thumbnail} videoId={openDisc.songs?.[0]?.videoId} className="size-full object-cover" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-label font-semibold text-ink">{openDisc.title}</div>
              <div className="num truncate text-note text-ink-3">
                {openDisc.year && <span>{openDisc.year}</span>}
                {openDisc.year && openDisc.label && <span> · </span>}
                {openDisc.label ? (
                  <button
                    type="button"
                    className="link hover:text-ink"
                    title={`Explorar el sello ${openDisc.label} en el Museo de vinilos`}
                    onClick={() => useUi.getState().openLab({ kind: 'archaeology', label: openDisc.label })}
                  >
                    {openDisc.label}
                  </button>
                ) : !openDisc.year ? 'Álbum' : null}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void (activeTracks ? playDisc(openDisc) : inspectDisc(openDisc))}
              disabled={busy === openDisc.key}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-cta px-3.5 text-note font-semibold text-cta-ink transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy === openDisc.key ? <Spinner size={12} /> : <Play size={12} className="fill-current" aria-hidden />}
              {activeTracks ? 'Escuchar' : 'Ver temas'}
            </button>
          </div>
          {activeError && (
            <div role="alert" className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-note text-danger">
              <span>{activeError}</span>
              <Button size="sm" onClick={() => void inspectDisc(openDisc, true)}>Reintentar</Button>
            </div>
          )}
          {activeTracks && activeTracks.length > 0 && (
            <ol className="mt-2.5 divide-y divide-line border-t border-line pt-1">
              {activeTracks.slice(0, 14).map((item, idx) => {
                const isHere = item.id === currentId || songKey(item.title) === songKey(track.title);
                return (
                  <li key={`${item.id}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => void playDisc(openDisc, idx)}
                      className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left transition-colors hover:bg-paper/40"
                    >
                      <span className="num w-4 shrink-0 text-micro text-ink-3">{idx + 1}</span>
                      <span className={cx('min-w-0 flex-1 truncate text-note', isHere ? 'font-semibold text-accent-text' : 'text-ink')}>
                        {splitTitle(item.title)[0]}
                      </span>
                      {isHere && (
                        <span className="live-bars shrink-0" aria-hidden>
                          <i /><i /><i />
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}

      <ul className="mt-3 grid grid-cols-3 gap-x-3 gap-y-4">
        {shown.map((disc) => (
          <li key={disc.key} className="min-w-0">
            <button
              type="button"
              onClick={() => void inspectDisc(disc)}
              disabled={Boolean(busy)}
              aria-label={`Ver «${disc.title}»${disc.year ? `, de ${disc.year}` : ''}`}
              className="group block w-full text-left"
            >
              <span className={cx('relative block aspect-square overflow-hidden rounded-lg bg-sunken', openKey === disc.key ? 'ring-2 ring-cta ring-offset-2 ring-offset-surface' : disc.here && 'ring-2 ring-accent ring-offset-2 ring-offset-surface')}>
                <Artwork src={disc.thumbnail} videoId={disc.songs?.[0]?.videoId} size="card" className="size-full object-cover" />
                <span className={cx('absolute inset-0 grid place-items-center bg-black/60 text-white transition-opacity', busy === disc.key ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100')}>
                  {busy === disc.key ? <Spinner size={16} /> : <Play size={18} className="translate-x-px fill-current" />}
                </span>
              </span>
              <span className="mt-1.5 line-clamp-2 text-note leading-snug text-ink" title={disc.title}>{disc.title}</span>
              <span className="block truncate text-micro text-ink-3" title={disc.label}>{[disc.year, disc.label].filter(Boolean).join(', ')}</span>
              {disc.here && <span className="block text-micro font-medium text-accent-text">Está aquí</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Para seguir escuchando: artistas afines y canciones del mismo lugar y época, sacados de los catálogos. */
function Next({ track, known, country }: { track: Track; known: Known; country?: string }) {
  const [items, setItems] = useState<Nearby[]>();
  const [busy, setBusy] = useState<string>();
  useEffect(() => {
    let alive = true;
    void nearbyMusic(bridge, track, known.page, known.context, country).then((list) => alive && setItems(list), () => alive && setItems([]));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id, known, country]);
  if (!items?.length) return null;
  const play = async (item: Nearby) => {
    if (item.track) return usePlayer.getState().playTrack(item.track);
    setBusy(item.key);
    const songs = await bridge.ytm.artistSongs(item.artist!.name, 20, item.artist!.id).catch(() => []);
    setBusy(undefined);
    if (songs.length) usePlayer.getState().playList(songs, 0, item.title);
    else useUi.getState().toast(`No encontré canciones de ${item.title}.`, 'error');
  };
  return (
    <section>
      <h4 className="kicker">Sigue por aquí</h4>
      <div className="mt-1.5 flex flex-col">
        {items.map((item) => (
          <button key={item.key} type="button" disabled={Boolean(busy)} onClick={() => void play(item)} className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-sunken">
            <span className={cx('relative size-11 shrink-0 overflow-hidden bg-sunken', item.artist ? 'rounded-full' : 'rounded-md')}>
              <Artwork src={item.thumbnail} videoId={item.track?.videoId} className="size-full object-cover" />
              <span className={cx('absolute inset-0 grid place-items-center bg-black/60 text-white transition-opacity', busy === item.key ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100')}>
                {busy === item.key ? <Spinner size={14} /> : <Play size={14} className="translate-x-px fill-current" />}
              </span>
            </span>
            <span className="min-w-0">
              <span className="block truncate text-label text-ink">{item.title}</span>
              <span className="block truncate text-note text-ink-3">{item.subtitle}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** `saved`: ya se preguntó antes; se muestra lo guardado y no se consulta otra vez. */
function Answer({ track, question, wiki, context, saved }: { track: Track; question: string; wiki: KnowledgeSummary | null | undefined; context?: SongContext; saved: boolean }) {
  const answer = useAiText({ task: 'ask', input: { ...refOf(track, wiki, context), question } }, ASK_TTL, !saved && wiki !== undefined);
  if (answer.status === 'none') return null;
  return (
    <div className="mt-3 border-l-2 border-line pl-3">
      <div className="text-label font-semibold text-ink">{question}</div>
      {answer.text && <Paragraphs text={answer.text} />}
      {answer.status === 'loading' && !answer.text && (
        <div className="mt-1 flex items-center gap-2 text-note text-ink-3">
          <Spinner size={12} /> Pensando…
        </div>
      )}
      {answer.status === 'error' && <p className="mt-1 text-note text-danger">{answer.error}</p>}
    </div>
  );
}

function Ask({ track, wiki, context, country }: { track: Track; wiki: KnowledgeSummary | null | undefined; context?: SongContext; country?: string }) {
  const [asked, setAsked] = useState<Array<{ text: string; saved: boolean }>>([]);
  const [value, setValue] = useState('');
  const store = JSON.stringify(['ficha.preguntas', normalize(leadName(track)), normalize(track.title)]);
  // Lo que ya preguntaste de esta canción vuelve con su respuesta, sin gastar otra consulta.
  useEffect(() => {
    let alive = true;
    void cacheGet<string[]>(store).then((hit) => {
      if (alive && hit) setAsked((now) => [...hit.v.filter((q) => !now.some((a) => a.text === q)).map((text) => ({ text, saved: true })), ...now]);
    });
    return () => {
      alive = false;
    };
  }, [store]);
  const ask = (question: string) => {
    const q = question.trim().slice(0, 300);
    if (!q || asked.some((a) => a.text === q)) return;
    const next = [...asked, { text: q, saved: false }].slice(-6);
    setAsked(next);
    void cacheSet(store, next.map((a) => a.text), ASK_TTL);
    setValue('');
  };
  const options = questionsFor(track, context?.discs ?? [], country, context?.tags).filter((q) => !asked.some((a) => a.text === q));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    ask(value);
  };
  return (
    <section className="border-t border-line pt-4">
      <div className="kicker">Pregúntale a tu IA</div>
      <form onSubmit={submit} className="mt-2 flex items-center gap-2 rounded-lg border border-line-2 bg-surface py-1 pl-3 pr-1 focus-within:border-ink">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Lo que quieras saber de ella"
          className="h-8 min-w-0 flex-1 bg-transparent text-label text-ink outline-none placeholder:text-ink-3"
          maxLength={300}
        />
        <button type="submit" aria-label="Preguntar" disabled={!value.trim()} className="grid size-8 shrink-0 place-items-center rounded-lg bg-cta text-cta-ink disabled:opacity-40">
          <ArrowUp size={14} />
        </button>
      </form>
      {options.length > 0 && (
        <div className="mt-2 flex flex-col items-start">
          {options.map((q) => (
            <button key={q} type="button" onClick={() => ask(q)} className="link min-h-8 text-left text-note text-ink-2 hover:text-ink">
              {q}
            </button>
          ))}
        </div>
      )}
      {asked.map((q) => (
        <Answer key={q.text} track={track} question={q.text} saved={q.saved} wiki={wiki} context={context} />
      ))}
    </section>
  );
}

/** Todo lo que cuelga de una canción. Con otra canción se monta de nuevo: nada de la anterior se queda. */
function Sheet({ track, ai, country, source }: { track: Track; ai: boolean; country?: { code: string; name: string }; source?: string }) {
  const artist = leadName(track);
  const article = useWiki(artist, country?.name);
  // Un artículo que lo sitúa en otro país es de otro que se llama igual.
  const wiki = article && !agrees(article.extract, country?.code) ? null : article;
  const known = useSongFacts(track, country?.code);
  const requested = useRequest((s) => s.id === track.id) || ai;
  // Un pedido vale para la canción que se miraba: si la pista cambió sola, caduca.
  useEffect(() => {
    if (useRequest.getState().id !== track.id) useRequest.setState({ id: null });
  }, [track.id]);
  const context = known?.context;
  const fiche = useAiText({ task: 'info', input: refOf(track, wiki, context) }, INFO_TTL, requested && wiki !== undefined && known !== undefined);
  const told = parseTrackInfo(fiche.text);
  const about = wiki?.extract ?? context?.description;
  const links = [
    wiki?.url && { label: 'Wikipedia', url: wiki.url },
    source && track.aboutUrl && { label: source, url: track.aboutUrl },
  ].filter((l): l is { label: string; url: string } => Boolean(l));
  return (
    <>
      {/* Lo que ya se sabe va primero: la ficha no puede contar menos que el disco. */}
      {track.note && track.note !== track.style && <p className="text-lead leading-normal text-ink">{track.note}</p>}
      <Story track={track} fiche={fiche} requested={requested} fallback={about ? opening(about) : track.aboutSource !== 'ai' ? track.about : undefined} />
      <Discs track={track} discs={context?.discs ?? []} country={country?.code} />
      <Facts
        catalog={[...(context?.facts ?? []), ...(track.instrumentsSource === 'verified' && track.instruments?.length ? [`Se oye: ${instrumentsText(track.instruments)}.`] : [])]}
        told={told?.facts ?? []}
      />
      <FromHere place={country?.code} title="kicker mb-1.5" onLeave={() => window.innerWidth < 1100 && useUi.getState().setPanel(null)} />
      <PersonalNote noteKey={`track:${track.id}`} />
      {known && <Next track={track} known={known} country={country?.code} />}
      {!ai && (
        <p className="text-label leading-relaxed text-ink-3">
          Con una IA conectada verás también su historia y su época, y podrás preguntar.{' '}
          <button type="button" className="link text-ink" onClick={() => useUi.getState().showSettings('ai')}>
            Ir a Ajustes
          </button>
        </p>
      )}
      {ai && <Ask track={track} wiki={wiki} context={context} country={country?.name} />}
      {(links.length > 0 || fiche.status === 'done') && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3 text-note text-ink-3">
          {links.map((l) => (
            <button key={l.label} type="button" onClick={() => void bridge.system.openExternal(l.url)} className="link min-h-8 hover:text-ink">{l.label}</button>
          ))}
          {fiche.status === 'done' && (
            <>
              <span>{[fiche.author, fiche.at && `guardada ${formatAgo(fiche.at)}`, fiche.truncated && 'quedó incompleta'].filter(Boolean).join(', ')}</span>
              <button type="button" onClick={fiche.regenerate} className="inline-flex min-h-8 items-center gap-1.5 hover:text-ink">
                <RefreshCw size={12} /> Escribir de nuevo
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Ficha de una canción: qué es y su época, sus discos, unos datos, qué escuchar después y preguntas.
 * Los discos, los datos y las sugerencias salen de los catálogos; la IA solo escribe lo que falta.
 */
export function TrackInfo() {
  const infoTrack = useUi((s) => s.infoTrack);
  const current = usePlayer((s) => s.queue[s.index] ?? null);
  const selected = infoTrack ?? current;
  // La ficha puede estar abierta cuando llegan los datos del catálogo. Actualiza la ficha
  // sin volver a pedirle a la IA una ficha de la misma canción.
  const latest = useExplore((s) => s.results.find((t) => t.id === selected?.id));
  const track = latest ?? selected;
  const ai = useActiveAi();
  const cache = useLibrary((s) => s.artistCountry);
  const country = countryByCode(track ? countryOfTrack(track, cache) : undefined);
  const artist = track ? leadName(track) : '';
  const phase = usePlayer(phaseOf);
  if (!track || !selected) return <p className="text-label leading-relaxed text-ink-2">Cuando suene algo (o elijas «Historia y disco» en el menú de una pista), aquí verás su historia, sus discos y qué escuchar después.</p>;
  const placeDoubt = Boolean(country && (track.countryUnchecked || (!track.countryCode && !cache[artistKey(track.artist)])));
  const catalog = track.aboutSource === 'wikidata' ? 'Wikidata' : track.aboutSource === 'musicbrainz' ? 'MusicBrainz' : track.aboutSource === 'bandcamp' ? 'Bandcamp' : track.aboutSource === 'discogs' ? 'Discogs' : undefined;
  const other = infoTrack && current && current.id !== infoTrack.id;
  const [name, rest] = splitTitle(track.title);
  return (
    <div className="flex flex-col gap-5">
      {other && (
        <div className="rounded-xl border border-dashed border-line-2 px-3.5 py-3">
          <p className="text-label font-semibold text-ink">Esta ficha es de otra canción, no de la que suena.</p>
          <button type="button" onClick={() => useUi.getState().showInfo(null)} className="mt-1 flex min-h-11 w-full items-center gap-2.5 text-left text-label text-ink-2 hover:text-ink">
            <Record src={current.thumbnail} videoId={current.videoId} alt={`${current.artist} ${current.title}`} size={34} out={0.3} spinning={phase === 'playing'} className="mr-2" />
            <span className="min-w-0 flex-1 truncate">Volver a la que suena: <span className="text-accent-text">{splitTitle(current.title)[0]}</span></span>
          </button>
        </div>
      )}
      <div className="flex items-center gap-3.5">
        <Record src={track.thumbnail} videoId={track.videoId} alt={track.title} size={76} />
        <div className="min-w-0 flex-1">
          <h3 style={nameWidth(name)} className="headline line-clamp-3 text-display text-ink" title={track.title}>{name}</h3>
          {rest && <div className="mt-1 line-clamp-2 text-note text-ink-3">{rest}</div>}
          <div className="mt-1 truncate text-label text-ink-2">{artist}</div>
          <div className="flex min-w-0 items-center gap-1.5 text-note text-ink-3">
            <span className="truncate">
              {cityName(track.city) && `${cityName(track.city)}${country ? ', ' : ''}`}
              {country && <>{country.name}{placeDoubt && <><span aria-hidden>?</span><span className="sr-only"> (país sin confirmar)</span></>}</>}
              {[track.year, track.album !== track.artist && track.album].filter(Boolean).length > 0 && `${cityName(track.city) || country ? ', ' : ''}${[track.year, track.album !== track.artist && track.album].filter(Boolean).join(', ')}`}
            </span>
          </div>
        </div>
        {current?.id !== track.id && (
          <button type="button" aria-label={`Escuchar ${name}, de ${artist}`} onClick={() => void usePlayer.getState().playTrack(track)} className="grid size-12 shrink-0 place-items-center rounded-full bg-cta text-cta-ink transition-transform active:scale-95">
            <Play size={19} className="ml-0.5 fill-current" aria-hidden />
          </button>
        )}
      </div>
      <Sheet key={selected.id} track={track} ai={Boolean(ai)} country={country} source={catalog} />
    </div>
  );
}
