import { Fragment, type ReactNode } from 'react';
import { Check, CircleDashed, CircleHelp, ExternalLink } from 'lucide-react';
import type { Evidence, Track } from '@shared/types';
import { trackUrl } from '@/lib/export';
import { WHY_OUT } from '@/lib/leftOut';
import { askedOf, trackTrust, type Trust, type TrustState } from '@/lib/trust';
import { bridge } from '@/platform/bridge';
import { useExplore } from '@/stores/explore';

const TRUST_ICON: Record<TrustState, ReactNode> = {
  ok: <Check size={14} className="text-ok" aria-label="Comprobado" />,
  said: <CircleDashed size={14} className="text-warn" aria-label="Sin confirmar" />,
  missing: <CircleHelp size={14} className="text-warn" aria-label="Falta el dato" />,
  info: <span className="mx-auto mb-1 block size-1 rounded-full bg-ink-3" aria-hidden />,
};

/** Cada dato de la canción y quién lo dice, línea por línea. */
export function TrustList({ track, trust }: { track: Track; trust: Trust }) {
  return (
    <dl className="grid grid-cols-[18px_88px_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1 text-[13.5px]">
      {trust.checks.map((c) => (
        <Fragment key={c.what}>
          <span className="translate-y-0.5">{TRUST_ICON[c.state]}</span>
          <dt className="text-ink-3">{c.what}</dt>
          <dd className="text-ink">{c.detail}</dd>
        </Fragment>
      ))}
      {track.instruments?.length ? (
        <>
          <span className="translate-y-0.5">{TRUST_ICON[track.instrumentsSource === 'verified' ? 'ok' : 'said']}</span>
          <dt className="text-ink-3">Instrumentos</dt>
          <dd className="text-ink">{track.instruments.join(', ')} ({track.instrumentsSource === 'verified' ? 'créditos de MusicBrainz' : 'estimados por tu IA'})</dd>
        </>
      ) : null}
      {track.bpm ? (
        <>
          <span className="translate-y-0.5">{TRUST_ICON[track.bpmSource === 'verified' ? 'ok' : 'said']}</span>
          <dt className="text-ink-3">Tempo</dt>
          <dd className="text-ink">{track.bpm} BPM{track.bpmSource === 'verified' ? '' : ', estimado por tu IA'}</dd>
        </>
      ) : null}
    </dl>
  );
}

const ORIGIN: Partial<Record<NonNullable<Track['origin']>, string>> = {
  'ytm-search': 'Salió de una búsqueda en YouTube Music y no quedó guardado por qué se eligió.',
  'ytm-radio': 'YouTube Music la relaciona con lo que escuchabas.',
  'ytm-library': 'Está en tu biblioteca de YouTube Music.',
  'ytm-playlist': 'Viene de una lista de YouTube Music.',
  ai: 'La propuso tu IA.',
};

function statusOf(e: Evidence | undefined, match: Track['match']): { icon: ReactNode; text: string } {
  if (e?.status === 'verified') return { icon: <Check size={16} className="text-ok" aria-hidden />, text: e.auto ? 'Comprobada en catálogos' : 'Comprobada con una fuente' };
  if (match?.near) return { icon: <CircleDashed size={16} className={match.tier === 'strong' ? 'text-ok' : 'text-ink-3'} aria-hidden />, text: `Con toques de ${match.near}${match.tier === 'strong' ? ': varias señales coinciden' : ''}` };
  if (match?.tier === 'strong') return { icon: <CircleDashed size={16} className="text-ok" aria-hidden />, text: 'Muy afín: varias señales coinciden' };
  if (match) return { icon: <CircleDashed size={16} className="text-ink-3" aria-hidden />, text: 'Para explorar: una sola señal' };
  if (e?.status === 'partial') return { icon: <CircleDashed size={16} className="text-warn" aria-hidden />, text: 'Comprobada solo en parte' };
  return { icon: <CircleHelp size={16} className="text-ink-3" aria-hidden />, text: 'Sin comprobar' };
}

const MATCH: Record<Evidence['match']['kind'], string> = {
  exact: 'Coinciden el artista y el título.',
  variant: 'Es otra edición o versión con ese título, del mismo artista.',
  work: 'La fuente habla de la obra; esta es una grabación con el mismo título, de otro intérprete.',
  artist: 'La fuente habla del artista; esta es una canción suya.',
};

/** Por qué esta canción está en la lista (o quedó fuera), con las fuentes para comprobarlo. */
export function WhySong({ track: given }: { track: Track }) {
  const results = useExplore((s) => s.results);
  const note = useExplore((s) => s.note);
  const criteria = useExplore((s) => s.criteria);
  const out = note?.leftOut?.find((r) => r.track.id === given.id);
  // La comprobación sigue en segundo plano: se muestra lo último que se sabe.
  const listed = results.find((t) => t.id === given.id) ?? out?.track;
  const track = listed ?? given;
  const e = track.evidence;
  const status = statusOf(e, track.match);
  const trust = trackTrust(track, listed && note ? askedOf(note, criteria.popularity) : {});
  const same = e && !e.auto && !track.match;
  const open = (url: string) => void bridge.system.openExternal(url);
  return (
    <div className="flex flex-col gap-5 text-[15px] text-ink">
      <p className="text-ink-2 sm:-mt-2">{track.title}, de {track.artist}</p>
      <div>
        <p className="flex items-center gap-2 text-[14px] font-medium">{status.icon}{status.text}</p>
        {out && <p className="mt-2 text-ink-2">Quedó fuera: {(WHY_OUT.find((w) => w.why === out.why)?.label ?? '').replace(/^\p{Lu}/u, (c) => c.toLowerCase())}.</p>}
        {e?.premise && <p className="mt-2 text-ink-2">Pediste «{e.premise}».</p>}
        {track.match ? <ul className="mt-1 flex flex-col gap-1 text-[16.5px] leading-snug">{track.match.why.map((w) => <li key={w}>{w}</li>)}</ul> : <p className="mt-1 text-[16.5px] leading-snug">{e ? `${e.claim}.` : out ? 'No encontré una fuente que demuestre que cumple lo que pediste.' : ORIGIN[track.origin ?? 'manual'] ?? 'No salió de una búsqueda: nadie pidió que cumpliera nada.'}</p>}
        {e?.context && <p className="mt-2 text-ink-2">{e.context}</p>}
      </div>
      {e && e.sources.length > 0 && (
        <section>
          <h3 className="mb-2 text-[14px] text-ink-3">{e.sources.length === 1 ? 'Fuente' : 'Fuentes'}</h3>
          <ul className="flex flex-col gap-3">
            {e.sources.map((s) => (
              <li key={s.url + s.says}>
                <button type="button" onClick={() => open(s.url)} className="link inline-flex min-h-8 items-center gap-1.5 text-left hover:text-ink">{s.label}<ExternalLink size={13} className="shrink-0" aria-hidden /></button>
                <p className="text-[14px] text-ink-2">{s.says}.</p>
                {s.quote && <blockquote className="mt-1 border-l border-line-2 pl-3 text-[14px] text-ink-2">{s.quote}</blockquote>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {same && (
        <section>
          <h3 className="mb-2 text-[14px] text-ink-3">Grabación</h3>
          <dl className="grid grid-cols-[88px_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1 text-[14px]">
            <dt className="text-ink-3">En la fuente</dt>
            <dd>{[e.match.asked.title, e.match.asked.artist].filter(Boolean).join(', de ')}</dd>
            <dt className="text-ink-3">Encontrada</dt>
            <dd>{e.match.found.title ? <button type="button" onClick={() => open(trackUrl(track))} className="link text-left hover:text-ink">{e.match.found.title}, de {e.match.found.artist}{e.match.found.album ? `, en «${e.match.found.album}»` : ''}</button> : 'No la encontré en YouTube Music'}</dd>
          </dl>
          {e.match.found.title && <p className="mt-1 text-[14px] text-ink-2">{MATCH[e.match.kind]}</p>}
        </section>
      )}
      <section>
        <h3 className="mb-2 text-[14px] text-ink-3">Lo que se sabe de ella</h3>
        <TrustList track={track} trust={{ ...trust, checks: trust.checks.filter((c) => c.what !== 'Petición') }} />
      </section>
      {e && <p className="text-[13px] text-ink-3">Revisada el {new Intl.DateTimeFormat('es', { dateStyle: 'long' }).format(e.checkedAt)}. Que exista en YouTube Music no cuenta como prueba.</p>}
    </div>
  );
}
