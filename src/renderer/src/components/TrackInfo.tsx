import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, Play, RefreshCw, Sparkles } from 'lucide-react';
import { parseInfo, parseSuggestion, parseTrackInfo, type AiJob, type TrackRef } from '@shared/aiTasks';
import type { KnowledgeSummary, Track, TrackInfoSimilar } from '@shared/types';
import { trackKey } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { activeAi, authorLine, runAi } from '@/lib/ai';
import { formatAgo } from '@/lib/format';
import { bridge, errorMessage } from '@/platform/bridge';
import { useActiveAi } from '@/stores/accounts';
import { artistKey, countryOfTrack, useLibrary } from '@/stores/library';
import { useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { Cover, Spinner } from './ui';

/** Las fichas no cambian: se guardan 60 días. Las respuestas a preguntas, 14. */
const INFO_TTL = 60 * 24 * 3600_000;
const ASK_TTL = 14 * 24 * 3600_000;

function refOf(track: Track): TrackRef {
  const code = countryOfTrack(track, useLibrary.getState().artistCountry);
  return {
    artist: track.artist.split(',')[0].trim(),
    title: track.title,
    album: track.album,
    year: track.year,
    place: code ? countryByCode(code)?.name : undefined,
    city: track.city,
    style: track.style,
  };
}

interface Written {
  text: string;
  status: 'idle' | 'loading' | 'done' | 'error';
  author?: string;
  at?: number;
  error?: string;
}

/** Corre una tarea de IA y muestra su texto mientras se escribe. */
function useAiText(job: AiJob | null, ttl: number): Written & { regenerate: () => void } {
  const [state, setState] = useState<Written>({ text: '', status: 'idle' });
  const [round, setRound] = useState(0);
  const fresh = useRef(false);
  const key = job ? JSON.stringify(job) : '';
  useEffect(() => {
    if (!job || !activeAi()) {
      setState({ text: '', status: 'idle' });
      return;
    }
    const controller = new AbortController();
    setState({ text: '', status: 'loading' });
    runAi(job, {
      signal: controller.signal,
      cacheMs: ttl,
      fresh: fresh.current,
      onText: (text) => setState((s) => ({ ...s, text })),
    }).then(
      (result) => !controller.signal.aborted && setState({ text: result.text, status: 'done', author: authorLine(result.provider, result.model), at: result.cached ? result.at : undefined }),
      (error) => !controller.signal.aborted && setState((s) => ({ ...s, status: 'error', error: errorMessage(error) })),
    );
    fresh.current = false;
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, round]);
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
                <li key={j} className="relative pl-4 text-[13.5px] leading-relaxed text-ink-2 before:absolute before:left-0 before:top-[0.6em] before:size-1 before:rounded-full before:bg-ink-3">
                  {l.replace(/^[-*•]\s*/, '')}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={i} className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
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
          className="group flex items-center gap-2.5 rounded-md py-1.5 text-left hover:bg-sunken/60"
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-sunken text-ink-2 group-hover:bg-accent group-hover:text-accent-ink">
            <Play size={12} className="translate-x-px fill-current" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[13.5px] text-ink">{s.title}</span>
            <span className="block truncate text-[12px] text-ink-3">{s.artist}</span>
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
        const country = s.countryCode ? countryByCode(s.countryCode)?.name : undefined;
        return (
          <button
            key={`${s.artist}-${s.title}`}
            type="button"
            onClick={() => play(s)}
            className="group flex items-start gap-2.5 rounded-md py-1.5 text-left hover:bg-sunken/60"
          >
            <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-sunken text-ink-2 group-hover:bg-accent group-hover:text-accent-ink">
              <Play size={12} className="translate-x-px fill-current" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13.5px] text-ink">{s.title}</span>
              <span className="block truncate text-[12px] text-ink-3">
                {s.artist}
                {country ? ` · ${country}` : ''}
              </span>
              {s.why && <span className="mt-0.5 block text-[12px] leading-snug text-ink-2">{s.why}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Fiche({ track }: { track: Track }) {
  const ref = refOf(track);
  const fiche = useAiText({ task: 'info', input: ref }, INFO_TTL);
  const structured = parseTrackInfo(fiche.text);
  const sections = structured ? [] : parseInfo(fiche.text);
  const originCountry = structured?.origin?.countryCode;
  const originCity = structured?.origin?.city;
  useEffect(() => {
    if (!originCountry && !originCity) return;
    const lib = useLibrary.getState();
    const key = artistKey(track.artist);
    if (originCountry && !(key in lib.artistCountry)) lib.setArtistCountry(track.artist, originCountry);
    const patch: Partial<Track> = {};
    if (originCountry && !track.countryCode) patch.countryCode = originCountry;
    if (originCity && !track.city) patch.city = originCity;
    if (Object.keys(patch).length) useExplore.getState().patchTrack(track.id, patch);
  }, [originCountry, originCity, track.id, track.artist, track.countryCode, track.city]);

  if (fiche.status === 'idle') return null;
  const originPlace = [structured?.origin?.city, structured?.origin?.countryCode && countryByCode(structured.origin.countryCode)?.name].filter(Boolean).join(', ');
  return (
    <section>
      {structured ? (
        <>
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
              <div className="kicker">El artista{originPlace ? ` · ${originPlace}` : ''}</div>
              <Paragraphs text={structured.artist} />
            </div>
          )}
          {structured.facts.length > 0 && (
            <div className="mt-4">
              <div className="kicker">Curiosidades</div>
              <ul className="mt-1.5 space-y-1.5">
                {structured.facts.map((fact, i) => (
                  <li key={i} className="relative pl-4 text-[13.5px] leading-relaxed text-ink-2 before:absolute before:left-0 before:top-[0.6em] before:size-1 before:rounded-full before:bg-ink-3">
                    {fact}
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
        <div className="mt-3 flex items-center gap-2 text-[12.5px] text-ink-3">
          <Spinner size={12} /> {fiche.text ? 'Escribiendo…' : 'Tu IA está investigando esta canción…'}
        </div>
      )}
      {fiche.status === 'error' && <p className="mt-2 text-[12.5px] text-[#b4532a]">{fiche.error}</p>}
      {fiche.status === 'done' && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
          <span>
            {fiche.author}
            {fiche.at ? ` · guardada ${formatAgo(fiche.at)}` : ''}
          </span>
          <button type="button" onClick={fiche.regenerate} className="inline-flex items-center gap-1 hover:text-ink">
            <RefreshCw size={11} /> Escribir de nuevo
          </button>
        </div>
      )}
    </section>
  );
}

function Answer({ track, question }: { track: Track; question: string }) {
  const answer = useAiText({ task: 'ask', input: { ...refOf(track), question } }, ASK_TTL);
  return (
    <div className="mt-3 border-l-2 border-line pl-3">
      <div className="text-[13px] font-medium text-ink">{question}</div>
      {answer.text && <Paragraphs text={answer.text} />}
      {answer.status === 'loading' && !answer.text && (
        <div className="mt-1 flex items-center gap-2 text-[12.5px] text-ink-3">
          <Spinner size={12} /> Pensando…
        </div>
      )}
      {answer.status === 'error' && <p className="mt-1 text-[12.5px] text-[#b4532a]">{answer.error}</p>}
    </div>
  );
}

const QUESTIONS = ['¿Dónde se ha escuchado esta canción?', '¿Quién la compuso y cómo se grabó?', '¿Tiene versiones o samples famosos?'];

function Ask({ track }: { track: Track }) {
  const [asked, setAsked] = useState<string[]>([]);
  const [value, setValue] = useState('');
  useEffect(() => setAsked([]), [track.id]);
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
      <form onSubmit={submit} className="mt-2 flex items-center gap-2 rounded-full bg-sunken py-1 pl-3.5 pr-1">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="¿En qué película sonó? ¿Qué significa la letra?"
          className="h-7 min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
          maxLength={300}
        />
        <button type="submit" aria-label="Preguntar" disabled={!value.trim()} className="grid size-7 place-items-center rounded-full bg-accent text-accent-ink disabled:opacity-40">
          <ArrowUp size={14} />
        </button>
      </form>
      {!asked.length && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {QUESTIONS.map((q) => (
            <button key={q} type="button" onClick={() => ask(q)} className="rounded-full border border-line px-2.5 py-1 text-[12px] text-ink-2 hover:border-ink-3 hover:text-ink">
              {q}
            </button>
          ))}
        </div>
      )}
      {asked.map((q) => (
        <Answer key={`${track.id}-${q}`} track={track} question={q} />
      ))}
    </section>
  );
}

/** Resumen de Wikipedia del artista (gratis y al instante; acompaña a la ficha de la IA). */
function Wiki({ artist, country }: { artist: string; country?: string }) {
  const [summary, setSummary] = useState<KnowledgeSummary | null>(null);
  useEffect(() => {
    let alive = true;
    setSummary(null);
    void bridge.knowledge.summary(artist, { kind: 'artist', hint: country }).then((s) => alive && setSummary(s)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [artist, country]);
  if (!summary) return null;
  return (
    <section className="border-t border-line pt-4">
      <div className="kicker">Wikipedia · {summary.title}</div>
      <p className="mt-1.5 line-clamp-6 text-[13px] leading-relaxed text-ink-2">{summary.extract}</p>
      {summary.url && (
        <button type="button" onClick={() => void bridge.system.openExternal(summary.url!)} className="mt-1 text-[12.5px] text-accent hover:underline">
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
  const track = infoTrack ?? current;
  const ai = useActiveAi();
  const cache = useLibrary((s) => s.artistCountry);
  if (!track) return <p className="text-[13.5px] leading-relaxed text-ink-2">Cuando suene algo (o elijas «Sobre la canción» en el menú de una pista), aquí verás su historia y curiosidades.</p>;
  const country = countryByCode(countryOfTrack(track, cache));
  const artist = track.artist.split(',')[0].trim();
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <Cover src={track.thumbnail} alt={track.title} size={64} rounded="rounded-lg" />
        <div className="min-w-0">
          <h3 className="font-display text-[24px] leading-[1.05] text-ink">{track.title}</h3>
          <div className="mt-1 truncate text-[13.5px] text-ink-2">{artist}</div>
          <div className="truncate text-[12px] text-ink-3">{[track.city, country?.name, track.year, track.album].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      {infoTrack && current?.id !== infoTrack.id && (
        <button type="button" onClick={() => useUi.getState().showInfo(null)} className="-mt-2 self-start text-[12.5px] text-accent hover:underline">
          Ver la que suena ahora
        </button>
      )}
      {ai ? (
        <Fiche key={track.id} track={track} />
      ) : (
        <p className="rounded-lg bg-sunken/60 p-3 text-[13px] leading-relaxed text-ink-2">
          <Sparkles size={13} className="mr-1 inline -translate-y-px text-accent" />
          Conecta una IA en Ajustes para ver la historia de cada canción, su álbum y dónde se ha escuchado.{' '}
          <button type="button" className="text-accent hover:underline" onClick={() => useUi.getState().setView('settings')}>
            Ir a Ajustes
          </button>
        </p>
      )}
      <Wiki artist={artist} country={country?.name} />
      {ai && <Ask track={track} />}
    </div>
  );
}
