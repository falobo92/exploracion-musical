import { ExternalLink, Headphones, Moon, Pause, Play, SkipBack, SkipForward } from '@/components/icons';
import type { PocketError } from '@/lib/pocket';
import { pauseHere, useKeepListening } from '@/lib/keepListening';
import { listeningLinks } from '@/lib/listenOutside';
import { plural } from '@/lib/format';
import { usePlayer } from '@/stores/player';
import { usePocket } from '@/stores/pocket';
import { Artwork, Button, IconButton, Modal, SleevePrint } from '../ui';

/** El enlace a la canción entera: la cola completa si ya está preparada, o solo la canción. */
function FullSongs({ at, className, children }: { at?: number; className: string; children: React.ReactNode }) {
  const outside = useKeepListening(at);
  const track = usePlayer((s) => s.queue[at ?? s.index]);
  if (!track) return null;
  return (
    <a className={className} href={outside?.url() ?? listeningLinks(track)[0].href} target="_blank" rel="noopener noreferrer"
      onClick={(e) => {
        if (outside) e.currentTarget.href = outside.url();
        outside?.passed();
        pauseHere();
        // La hoja se cierra después: quitar el enlace durante el toque impediría que abra la app.
        setTimeout(() => usePocket.getState().close());
      }}>{children}</a>
  );
}

const FIRST = {
  idle: 'Buscando el primer fragmento…',
  searching: 'Buscando el primer fragmento…',
  ready: 'Suenan en Atlas, también con la pantalla apagada',
  none: 'No hay fragmentos de las que vienen',
  offline: 'No pude preguntar a Apple. Toca para reintentar',
};

function Choices() {
  const primed = usePocket((s) => s.primed);
  return (
    <div className="pocket-choices">
      <FullSongs className="pocket-choice">
        <Moon size={20} aria-hidden />
        <span><b>Canciones enteras, en YouTube Music</b><span>Se abre la app. Con Premium, sigue con la pantalla apagada</span></span>
      </FullSongs>
      <button type="button" className="pocket-choice" disabled={primed !== 'ready' && primed !== 'offline'}
        onClick={() => (primed === 'offline' ? usePocket.getState().choose() : usePocket.getState().start())}>
        <Headphones size={20} aria-hidden />
        <span><b>Fragmentos de 30 s, aquí</b><span aria-live="polite">{FIRST[primed]}</span></span>
      </button>
    </div>
  );
}

const WRONG: Record<PocketError, string> = {
  offline: 'Sin conexión: los fragmentos necesitan internet. Toca reproducir para reintentar.',
  none: 'No pude conseguir el siguiente fragmento. Toca reproducir para reintentar.',
  blocked: 'El teléfono no dejó empezar. Toca reproducir.',
  interrupted: 'Algo interrumpió el sonido. Toca reproducir para seguir.',
};

const clock = (seconds: number) => `0:${String(Math.floor(seconds)).padStart(2, '0')}`;

function Fragments() {
  const { track, preview, status, error, position, duration, skipped, toggle, next, previous, close } = usePocket();
  const at = usePlayer((s) => s.queue.findIndex((t) => t.id === track?.id));
  if (!track || !preview) return null;
  const playing = status === 'playing' || status === 'loading';
  const message = error ? WRONG[error] : status === 'ended' ? 'No quedan más fragmentos en la cola.' : status === 'loading' ? 'Cargando el fragmento…' : '';
  return (
    <div className="pocket">
      <div className="pocket-cover"><Artwork key={track.id} src={preview.art ?? track.thumbnail} videoId={track.videoId} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} /></div>
      <div className="min-w-0">
        <p className="truncate text-title font-semibold">{preview.title}</p>
        <p className="truncate text-body text-ink-2">{preview.artist}</p>
      </div>
      <div>
        <div className="pocket-progress" aria-hidden><i style={{ transform: `scaleX(${duration ? Math.min(1, position / duration) : 0})` }} /></div>
        <p className="num mt-1 flex justify-between text-note text-ink-3"><span>{clock(position)}</span><span>{clock(duration || 30)}</span></p>
      </div>
      <div className="pocket-controls">
        <IconButton label="Fragmento anterior" size="lg" onClick={previous}><SkipBack size={22} /></IconButton>
        <IconButton label={playing ? 'Pausar' : 'Reproducir'} size="lg" autoFocus className="pocket-play" onClick={toggle}>{playing ? <Pause size={26} /> : <Play size={26} />}</IconButton>
        <IconButton label="Fragmento siguiente" size="lg" onClick={next}><SkipForward size={22} /></IconButton>
      </div>
      {/* Siempre presente, para que un lector de pantalla oiga lo que aparezca. */}
      <p role="status" className="pocket-status">{[message, skipped ? `Salté ${plural(skipped, 'canción', 'canciones')} sin fragmento.` : ''].filter(Boolean).join(' ')}</p>
      <p className="text-label text-ink-3">Son fragmentos de 30 segundos que presta Apple. <a className="pocket-link" href={preview.page} target="_blank" rel="noopener noreferrer">Apple Music<ExternalLink size={13} aria-hidden /></a></p>
      <div className="pocket-exits">
        <Button size="lg" onClick={close}>Salir de fragmentos</Button>
        {at >= 0 && <FullSongs at={at} className="pocket-link justify-center">Canción entera en YouTube Music<ExternalLink size={13} aria-hidden /></FullSongs>}
      </div>
    </div>
  );
}

/** Una sola hoja: primero pregunta cómo seguir y, si se eligen fragmentos, es su reproductor. */
export function PocketSheet() {
  const choosing = usePocket((s) => s.choosing);
  const active = usePocket((s) => s.active);
  const close = usePocket((s) => s.close);
  return (
    <Modal open={choosing || active} onClose={close} title={active ? 'Fragmentos' : 'Seguir escuchando'}>
      {active ? <Fragments /> : <Choices />}
    </Modal>
  );
}
