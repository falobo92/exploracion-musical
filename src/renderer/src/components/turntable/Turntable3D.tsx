import { useEffect, useRef, useState } from 'react';
import { useDiscCentre } from '@/lib/discCentre';
import type { CameraPresetId } from '@/lib/turntableMath';
import { useArchiveAudio } from '@/stores/archiveAudio';
import { usePlayer } from '@/stores/player';
import type { TabletopFinish } from '@/stores/settings';
import { Turntable } from '../Turntable';
import { mountTurntableScene, type SleeveSlotData, type TurntableEngine } from './scene';

export interface Turntable3DProps {
  pieceKey: string;
  kind: 'song' | 'radio' | 'archive';
  art?: 'label' | 'cover';
  playing: boolean;
  src?: string;
  videoId?: string;
  title: string;
  artist?: string;
  year?: string;
  countryCode?: string;
  accentHex: string;
  light: boolean;
  finish: TabletopFinish;
  view: CameraPresetId;
  idle: boolean;
  seekable: boolean;
  sleeves: SleeveSlotData[];
  onToggle(): void;
  onSeek(progress: number): void;
  onOpenGlobe(countryCode: string): void;
  onSelectQueue(queueIndex: number): void;
  onOpenSleeve(): void;
}

const currentShare = (kind: Turntable3DProps['kind']): number => {
  if (kind === 'radio') return 0.45;
  if (kind === 'archive') {
    const { position, duration } = useArchiveAudio.getState();
    return duration > 0 ? Math.min(1, position / duration) : 0;
  }
  const { state, queue, index } = usePlayer.getState();
  const duration = state.duration || queue[index]?.durationSec || 0;
  return duration > 0 ? Math.min(1, state.position / duration) : 0;
};

/**
 * Contenedor React del tocadiscos 3D en Three.js.
 * Solo se monta en escritorio (carga diferida) y degrada limpiamente al tocadiscos 2D si WebGL no está disponible.
 */
export function Turntable3D(props: Turntable3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<TurntableEngine | null>(null);
  const callbacksRef = useRef(props);
  callbacksRef.current = props;
  const [failed, setFailed] = useState(false);
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  const discCentre = useDiscCentre(props.art === 'label' ? props.src : undefined);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || failed) return;
    let engine: TurntableEngine | null = null;
    try {
      engine = mountTurntableScene(
        host,
        {
          ...callbacksRef.current,
          progress: currentShare(callbacksRef.current.kind),
          discCentre,
        },
        {
          onToggle: () => callbacksRef.current.onToggle(),
          onSeek: (p) => callbacksRef.current.onSeek(p),
          onOpenGlobe: (code) => callbacksRef.current.onOpenGlobe(code),
          onSelectQueue: (idx) => callbacksRef.current.onSelectQueue(idx),
          onOpenSleeve: () => callbacksRef.current.onOpenSleeve(),
          onHoverChange: (label) => setHoverLabel(label),
        },
      );
      engineRef.current = engine;
    } catch {
      setFailed(true);
    }

    return () => {
      engine?.dispose();
      engineRef.current = null;
    };
    // La escena vive todo el montaje y recibe actualizaciones vía `engine.update`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed]);

  // Sincroniza propiedades de escena sin recrear el contexto WebGL.
  useEffect(() => {
    engineRef.current?.update({
      pieceKey: props.pieceKey,
      kind: props.kind,
      art: props.art,
      playing: props.playing,
      progress: currentShare(props.kind),
      src: props.src,
      videoId: props.videoId,
      title: props.title,
      artist: props.artist,
      year: props.year,
      countryCode: props.countryCode,
      discCentre,
      accentHex: props.accentHex,
      light: props.light,
      finish: props.finish,
      view: props.view,
      idle: props.idle,
      seekable: props.seekable,
      sleeves: props.sleeves,
    });
  }, [
    props.pieceKey,
    props.kind,
    props.art,
    props.playing,
    props.src,
    props.videoId,
    props.title,
    props.artist,
    props.year,
    props.countryCode,
    props.accentHex,
    props.light,
    props.finish,
    props.view,
    props.idle,
    props.seekable,
    props.sleeves,
    discCentre,
  ]);

  // Avance fluido del brazo sin provocar re-renders de React.
  useEffect(() => {
    const syncPlayer = usePlayer.subscribe((s) => {
      if (callbacksRef.current.kind !== 'song') return;
      const duration = s.state.duration || s.queue[s.index]?.durationSec || 0;
      if (duration > 0) engineRef.current?.setProgress(Math.min(1, s.state.position / duration));
    });
    const syncArchive = useArchiveAudio.subscribe((s) => {
      if (callbacksRef.current.kind !== 'archive') return;
      if (s.duration > 0) engineRef.current?.setProgress(Math.min(1, s.position / s.duration));
    });
    return () => {
      syncPlayer();
      syncArchive();
    };
  }, []);

  if (failed) {
    return (
      <div className="tt-fallback">
        <Turntable kind={props.kind} art={props.art} playing={props.playing} src={props.src} videoId={props.videoId} name={props.title} />
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={`Tocadiscos 3D reproduciendo ${props.title}`}
      title={hoverLabel ?? undefined}
      className="tt-3d-stage"
    />
  );
}
