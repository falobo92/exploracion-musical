import { useEffect, useRef, useState, type FormEvent } from 'react';
import { create } from 'zustand';
import { ArrowUp, Play, RefreshCw } from 'lucide-react';
import { cityName } from '@shared/cities';
import { jobKey, parseInfo, parseSuggestion, parseTrackInfo, type AiJob, type TrackRef } from '@shared/aiTasks';
import type { KnowledgeSummary, Track, TrackInfoSimilar } from '@shared/types';
import { trackKey } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { activeAi, authorLine, cachedAi, runAi, type AiRun } from '@/lib/ai';
import { isInfoRequest } from '@/lib/ficheRequest';
import { formatAgo } from '@/lib/format';
import { phaseOf } from '@/lib/playback';
import { splitTitle } from '@/lib/title';
import { bridge, errorMessage } from '@/platform/bridge';
import { useActiveAi } from '@/stores/accounts';
import { artistKey, countryOfTrack, useLibrary } from '@/stores/library';
import { useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { Record } from './Record';
import { Button, Spinner } from './ui';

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

function refOf(track: Track, wiki?: KnowledgeSummary | null): TrackRef {
  const code = useLibrary.getState().artistCountry[artistKey(track.artist)] || (!track.countryUnchecked ? track.countryCode : undefined);
  return {
    artist: track.artist.split(',')[0].trim(),
    title: track.title,
    album: track.album,
    // Solo lo comprobado: un año estimado se le devolvería a la IA como si fuera un hecho.
    year: track.estimatedYear ? undefined : track.year,
    place: code ? countryByCode(code)?.name : undefined,
    city: track.aboutSource === 'ai' ? undefined : track.city,
    style: track.genreSource && track.genreSource !== 'ai' ? track.style : undefined,
    reference: wiki?.extract.slice(0, 1200),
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

/** «Si te gusta»: cada sugerencia se puede escuchar (se busca en YouTube Music al pulsar). */
function Suggestions({ body }: { body: string }) {
  const items = body
    .split('\n')
    .map(parseSuggestion)
    .filter((x): x is NonNullable<typeof x> => x !== null);
  if (!items.length) return <Paragraphs text={body} />;
  const play = (artist: string, title: string) =>
    usePlayer.getState().playTrack({ id: trackKey(artist, title), artist, title, note: 'Sugerida por tu IA a partir de una canción que escuchabas', origin: 'ai' });
  return (
    <div className="mt-1.5 flex flex-col">
      {items.map((s) => (
        <button
          key={`${s.artist}-${s.title}`}
          type="button"
          onClick={() => play(s.artist, s.title)}
          className="group flex items-center gap-2.5 rounded-lg py-1.5 text-left hover:bg-sunken"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full border border-line-2 text-ink-2 group-hover:border-ink group-hover:bg-ink group-hover:text-paper">
            <Play size={12} className="translate-x-px fill-current" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[14px] text-ink">{s.title}</span>
            <span className="block truncate text-[13px] text-ink-3">{s.artist}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function SimilarTracks({ items }: { items: TrackInfoSimilar[] }) {
  const play = (item: TrackInfoSimilar) =>
    usePlayer.getState().playTrack({
      id: trackKey(item.artist, item.title),
      artist: item.artist,
      title: item.title,
      countryCode: item.countryCode,
      note: item.why ?? 'Sugerida por tu IA a partir de una canción que escuchabas',
      origin: 'ai',
    });
  return (
    <div className="mt-1.5 flex flex-col gap-1">
      {items.map((s) => {
        const country = s.countryCode ? countryByCode(s.countryCode) : undefined;
        return (
          <button
            key={`${s.artist}-${s.title}`}
            type="button"
            onClick={() => play(s)}
            className="group flex items-start gap-2.5 rounded-lg py-1.5 text-left hover:bg-sunken"
          >
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full border border-line-2 text-ink-2 group-hover:border-ink group-hover:bg-ink group-hover:text-paper">
              <Play size={12} className="translate-x-px fill-current" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[14px] text-ink">{s.title}</span>
              <span className="flex min-w-0 items-center gap-2.5 text-[13px] text-ink-3">
                <span className="truncate">{s.artist}</span>
                {country && (
                  <span className="inline-flex shrink-0 items-center gap-1.5">
                    {country.name}
                  </span>
                )}
              </span>
              {s.why && <span className="mt-0.5 block text-[13px] leading-snug text-ink-2">{s.why}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Lo que Wikipedia dice del artista. `undefined` mientras se busca; `null` si no tiene artículo. */
function useWiki(artist: string, country?: string): KnowledgeSummary | null | undefined {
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

function Fiche({ track, wiki }: { track: Track; wiki: KnowledgeSummary | null | undefined }) {
  const requested = useRequest((s) => s.id === track.id);
  // Un pedido vale para la canción que se miraba: si la pista cambió sola, caduca.
  useEffect(() => {
    if (useRequest.getState().id !== track.id) useRequest.setState({ id: null });
  }, [track.id]);
  const fiche = useAiText({ task: 'info', input: refOf(track, wiki) }, INFO_TTL, requested && wiki !== undefined);
  const structured = parseTrackInfo(fiche.text);
  const sections = structured ? [] : parseInfo(fiche.text);
  // El origen sugerido se muestra en la ficha. La caché del mapa solo acepta países comprobados.
  if (fiche.status === 'idle') return null;
  if (fiche.status === 'none' && requested) {
    return (
      <div className="flex items-center gap-2 text-[13px] text-ink-3">
        <Spinner size={12} /> Reuniendo lo que se sabe del artista…
      </div>
    );
  }
  if (fiche.status === 'none') {
    return (
      <Button size="sm" variant="primary" className="self-start" onClick={() => useRequest.setState({ id: track.id })}>
        Contar la historia de esta canción
      </Button>
    );
  }
  return (
    <section>
      {structured ? (
        <>
          {structured.known && structured.known !== 'bien' && (
            <p className="mb-3 text-[14px] leading-relaxed text-ink-3">
              {structured.known === 'nada' ? 'Tu IA no conoce esta canción. Esto es lo que sabe de su artista.' : 'Tu IA conoce poco esta canción.'}
            </p>
          )}
          {structured.song && (
            <div>
              <div className="kicker">La canción</div>
              <Paragraphs text={structured.song} />
            </div>
          )}
          {structured.album && (
            <div className="mt-4">
              <div className="kicker">El álbum</div>
              <Paragraphs text={structured.album} />
            </div>
          )}
          {structured.artist && (
            <div className="mt-4">
              <div className="kicker">El artista</div>
              <Paragraphs text={structured.artist} />
            </div>
          )}
          {structured.facts.length > 0 && (
            <div className="mt-4">
              <div className="kicker">Curiosidades</div>
              <ul className="mt-1.5 space-y-1.5">
                {structured.facts.map((fact, i) => (
                  <li key={i} className="prose-note relative pl-4 before:absolute before:left-0 before:top-[0.65em] before:size-1 before:rounded-full before:bg-ink-3">
                    {fact.text}
                    {!fact.sure && <span className="text-ink-3"> (sin confirmar)</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {structured.similar.length > 0 && (
            <div className="mt-4">
              <div className="kicker">Si te gusta</div>
              <SimilarTracks items={structured.similar} />
            </div>
          )}
        </>
      ) : (
        sections.map((sec, i) => (
          <div key={`${sec.title}-${i}`} className={i ? 'mt-4' : ''}>
            {sec.title && <div className="kicker">{sec.title}</div>}
            {/^si te gusta/i.test(sec.title) ? <Suggestions body={sec.body} /> : <Paragraphs text={sec.body} />}
          </div>
        ))
      )}
      {fiche.status === 'loading' && (
        <div className="mt-3 flex items-center gap-2 text-[13px] text-ink-3">
          <Spinner size={12} /> {fiche.text ? 'Escribiendo…' : 'Tu IA está investigando esta canción…'}
        </div>
      )}
      {fiche.status === 'error' && <p className="mt-2 text-[13px] text-danger">{fiche.error}</p>}
      {fiche.status === 'done' && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-3">
          <span>{fiche.author}</span>
          {fiche.at && <span>guardada {formatAgo(fiche.at)}</span>}
          {fiche.truncated && <span>quedó incompleta</span>}
          <button type="button" onClick={fiche.regenerate} className="inline-flex min-h-8 items-center gap-1.5 hover:text-ink">
            <RefreshCw size={12} /> Escribir de nuevo
          </button>
        </div>
      )}
    </section>
  );
}

function Answer({ track, question, wiki }: { track: Track; question: string; wiki: KnowledgeSummary | null | undefined }) {
  const answer = useAiText({ task: 'ask', input: { ...refOf(track, wiki), question } }, ASK_TTL, wiki !== undefined);
  return (
    <div className="mt-3 border-l-2 border-line pl-3">
      <div className="text-[14px] font-semibold text-ink">{question}</div>
      {answer.text && <Paragraphs text={answer.text} />}
      {answer.status === 'loading' && !answer.text && (
        <div className="mt-1 flex items-center gap-2 text-[13px] text-ink-3">
          <Spinner size={12} /> Pensando…
        </div>
      )}
      {answer.status === 'error' && <p className="mt-1 text-[13px] text-danger">{answer.error}</p>}
    </div>
  );
}

const QUESTIONS = ['¿Dónde se ha escuchado esta canción?', '¿Quién la compuso y cómo se grabó?', '¿Tiene versiones o samples famosos?'];

function Ask({ track, wiki }: { track: Track; wiki: KnowledgeSummary | null | undefined }) {
  const [asked, setAsked] = useState<string[]>([]);
  const [value, setValue] = useState('');
  const ask = (question: string) => {
    const q = question.trim().slice(0, 300);
    if (!q || asked.includes(q)) return;
    setAsked((list) => [...list, q].slice(-4));
    setValue('');
  };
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
          placeholder="¿En qué película sonó? ¿Qué significa la letra?"
          className="h-8 min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
          maxLength={300}
        />
        <button type="submit" aria-label="Preguntar" disabled={!value.trim()} className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink disabled:opacity-40">
          <ArrowUp size={14} />
        </button>
      </form>
      {!asked.length && (
        <div className="mt-2 flex flex-col items-start">
          {QUESTIONS.map((q) => (
            <button key={q} type="button" onClick={() => ask(q)} className="link min-h-8 text-left text-[13.5px] text-ink-2 hover:text-ink">
              {q}
            </button>
          ))}
        </div>
      )}
      {asked.map((q) => (
        <Answer key={`${track.id}-${q}`} track={track} question={q} wiki={wiki} />
      ))}
    </section>
  );
}

/** Resumen de Wikipedia del artista (gratis y al instante; acompaña a la ficha de la IA). */
function Wiki({ summary }: { summary: KnowledgeSummary | null | undefined }) {
  if (!summary) return null;
  return (
    <section className="border-t border-line pt-4">
      <div className="kicker">{summary.title} en Wikipedia</div>
      <p className="prose-note mt-1.5 line-clamp-6">{summary.extract}</p>
      {summary.url && (
        <button type="button" onClick={() => void bridge.system.openExternal(summary.url!)} className="link mt-1 min-h-8 text-[13px] text-ink">
          Leer en Wikipedia
        </button>
      )}
    </section>
  );
}

/**
 * Ficha de una canción: qué es, su álbum, el artista, curiosidades (series, comerciales, samples)
 * y parecidas para escuchar, escrita por tu IA. Debajo, Wikipedia y preguntas libres.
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
  const artist = track?.artist.split(',')[0].trim() ?? '';
  const wiki = useWiki(artist, country?.name);
  const phase = usePlayer(phaseOf);
  if (!track || !selected) return <p className="text-[14px] leading-relaxed text-ink-2">Cuando suene algo (o elijas «Sobre la canción» en el menú de una pista), aquí verás su historia y curiosidades.</p>;
  const place = country && `${country.name}${track.countryUnchecked || (!track.countryCode && !cache[artistKey(track.artist)]) ? '?' : ''}`;
  const catalog = track.aboutSource === 'wikidata' ? 'Wikidata' : track.aboutSource === 'musicbrainz' ? 'MusicBrainz' : undefined;
  const other = infoTrack && current && current.id !== infoTrack.id;
  const [name, rest] = splitTitle(track.title);
  return (
    <div className="flex flex-col gap-5">
      {other && (
        <div className="rounded-xl border border-dashed border-line-2 px-3.5 py-3">
          <p className="text-[14px] font-semibold text-ink">Esta ficha es de otra canción, no de la que suena.</p>
          <button type="button" onClick={() => useUi.getState().showInfo(null)} className="mt-2 flex w-full items-center gap-2.5 text-left text-[14px] text-ink-2 hover:text-ink">
            <Record src={current.thumbnail} videoId={current.videoId} alt={`${current.artist} ${current.title}`} size={34} out={0.3} spinning={phase === 'playing'} className="mr-2" />
            <span className="min-w-0 flex-1 truncate">Volver a la que suena: <span className="text-accent-text">{splitTitle(current.title)[0]}</span></span>
          </button>
        </div>
      )}
      <div className="flex items-center gap-3.5">
        <Record src={track.thumbnail} videoId={track.videoId} alt={track.title} size={76} />
        <div className="min-w-0">
          <h3 className="display line-clamp-3 text-[28px] text-ink" title={track.title}>{name}</h3>
          {rest && <div className="mt-1 line-clamp-2 text-[13px] text-ink-3">{rest}</div>}
          <div className="mt-1 truncate text-[14px] text-ink-2">{artist}</div>
          <div className="flex min-w-0 items-center gap-1.5 text-[13px] text-ink-3">
            <span className="truncate">{[cityName(track.city), place, track.year, track.album].filter(Boolean).join(', ')}</span>
          </div>
        </div>
      </div>
      {catalog && (
        <section className="border-y border-line py-3 text-[14px] leading-relaxed text-ink-2">
          <h4 className="kicker mb-1">{catalog}</h4>
          {track.about && <p>{track.about}</p>}
          {track.aboutUrl && <button type="button" onClick={() => void bridge.system.openExternal(track.aboutUrl!)} className="link mt-1 min-h-8 text-[13px] text-ink">Ver artista en {catalog}</button>}
        </section>
      )}
      {track.instrumentsSource === 'verified' && !!track.instruments?.length && (
        <section className="border-y border-line py-3 text-[14px] leading-relaxed text-ink-2">
          <h4 className="kicker mb-1">Créditos de MusicBrainz</h4>
          <p>Instrumentos: {track.instruments.join(', ')}</p>
        </section>
      )}
      {ai ? (
        <Fiche key={selected.id} track={track} wiki={wiki} />
      ) : (
        <p className="text-[14px] leading-relaxed text-ink-2">
          Conecta una IA en Ajustes para ver la historia de cada canción, su álbum y dónde se ha escuchado.{' '}
          <button type="button" className="link text-ink" onClick={() => useUi.getState().showSettings('ai')}>
            Ir a Ajustes
          </button>
        </p>
      )}
      <Wiki summary={wiki} />
      {/* Con clave, las preguntas de la canción anterior no se repiten solas sobre la nueva. */}
      {ai && <Ask key={selected.id} track={track} wiki={wiki} />}
    </div>
  );
}
