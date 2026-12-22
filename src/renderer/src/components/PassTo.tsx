import { useEffect, useRef, useState } from 'react';
import type { CreatedPlaylist, Track } from '@shared/types';
import { plural } from '@/lib/format';
import { passTo, type PassService } from '@/lib/passTo';
import { bridge, errorMessage } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useMusicAccounts } from '@/stores/desk';
import { usePlayer } from '@/stores/player';
import { Button, Spinner } from './ui';

export const PASS_LABEL = 'Pasar a YouTube o Spotify';

type Step = { at: 'idle' } | { at: 'making'; done: number } | { at: 'ready'; list: CreatedPlaylist } | { at: 'failed'; message: string };

function Service({ id, name, title, tracks, locked }: { id: PassService; name: string; title: string; tracks: Track[]; locked?: string }) {
  const [step, setStep] = useState<Step>({ at: 'idle' });
  const linked = useMusicAccounts();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const make = async () => {
    const show = (next: Step) => alive.current && setStep(next);
    show({ at: 'making', done: 0 });
    try {
      show({ at: 'ready', list: await passTo(id, title, tracks, (done) => show({ at: 'making', done })) });
    } catch (error) {
      show({ at: 'failed', message: errorMessage(error) });
    }
  };
  const text =
    locked ??
    (step.at === 'making'
      ? id === 'youtube' && step.done < tracks.length ? `Preparando ${step.done} de ${tracks.length}…` : 'Creando la lista…'
      : step.at === 'failed'
        ? step.message
        : step.at === 'ready'
          ? step.list.partial
            ? `Quedó a medias, con ${step.list.added} de ${tracks.length}. ${step.list.failure ?? ''}`
            : `${step.list.added < tracks.length ? `Encontré ${step.list.added} de ${tracks.length}. ` : ''}${step.list.id ? `También queda en tu biblioteca de ${name}.` : 'Es una lista de paso: no se guarda en tu cuenta.'}`
          : id === 'youtube' && !linked
            ? 'Abre una lista de paso, sin usar tu cuenta.'
            : 'Crea una lista privada en tu cuenta.');
  return (
    <div className="flex items-center justify-between gap-4 border-b border-line py-4 last:border-0">
      <div className="min-w-0">
        <div className={locked ? 'text-[16px] font-semibold text-ink-3' : 'text-[16px] font-semibold text-ink'}>{name}</div>
        <p role={step.at === 'failed' ? 'alert' : 'status'} className={step.at === 'failed' ? 'mt-0.5 text-[14px] leading-snug text-danger' : 'mt-0.5 text-[14px] leading-snug text-ink-3'}>{text}</p>
      </div>
      {step.at === 'ready' ? (
        // Un enlace de verdad, tocado con el dedo: así el iPhone abre la app y no otra página.
        <a
          href={step.list.url}
          target="_blank"
          rel="noopener"
          onClick={() => {
            // Que no suenen las dos a la vez.
            if (usePlayer.getState().wants) usePlayer.getState().toggle();
          }}
          className="inline-flex h-11 shrink-0 items-center rounded-full bg-accent px-5 text-[15px] font-medium text-accent-ink"
        >
          Abrir
        </a>
      ) : (
        <Button size="lg" disabled={Boolean(locked) || step.at === 'making'} icon={step.at === 'making' ? <Spinner size={15} /> : undefined} onClick={() => void make()}>
          {step.at === 'making' ? 'Creando' : step.at === 'failed' ? 'Reintentar' : 'Crear lista'}
        </Button>
      )}
    </div>
  );
}

/** Lleva la lista a la app oficial, que es la que sigue sonando con la pantalla apagada. */
export function PassTo({ title, tracks }: { title: string; tracks: Track[] }) {
  const linked = useMusicAccounts();
  const accounts = useAccounts((s) => s.accounts);
  return (
    <div>
      <p className="text-[14.5px] leading-relaxed text-ink-2">«{title}», {plural(tracks.length, 'canción', 'canciones')}. En su propia app sigue sonando con la pantalla apagada, si tu plan lo permite.</p>
      <div className="mt-2">
        <Service id="youtube" name={linked ? 'YouTube Music' : 'YouTube'} title={title} tracks={tracks} locked={linked && !accounts.youtube.connected ? bridge.platform === 'phone' ? 'Conecta YouTube Music en Ajustes.' : 'Conecta YouTube Music en el computador, en Ajustes.' : undefined} />
        <Service id="spotify" name="Spotify" title={title} tracks={tracks} locked={!linked ? 'Necesita tu computador conectado.' : !accounts.spotify.connected ? 'Conecta Spotify en el computador, en Ajustes.' : undefined} />
      </div>
    </div>
  );
}
