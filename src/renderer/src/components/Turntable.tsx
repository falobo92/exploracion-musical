import type { CSSProperties } from 'react';
import { useArchiveAudio } from '@/stores/archiveAudio';
import { usePlayer } from '@/stores/player';
import { DiscPhoto, Vinyl } from './Record';
import { Artwork, SleevePrint } from './ui';

export type TurntableKind = 'song' | 'radio' | 'archive';

/*
 * Geometría del brazo, en las unidades del dibujo (616×740): eje del plato en (192, 370), pivote en (548, 124) y la
 * aguja a 426 del pivote. Con eso, el ángulo que la deja a cierta distancia del eje sale del teorema del coseno.
 */
const ARM = 426.3;
const PIVOT_TO_CENTER = 432.7;
/** Distancia al eje de la aguja: primer surco, último surco y en reposo, ya fuera del disco. */
const [OUTER, INNER, REST] = [285, 125, 335];
/** Giro respecto de la posición dibujada (aguja a 28,1° de la línea entre pivote y eje). */
const turnFor = (radius: number) => 28.1 - (Math.acos((ARM ** 2 + PIVOT_TO_CENTER ** 2 - radius ** 2) / (2 * ARM * PIVOT_TO_CENTER)) * 180) / Math.PI;

const share = (at: number, total: number) => (total > 0 ? Math.round(Math.min(1, at / total) * 500) / 500 : 0);

/** Solo el brazo escucha la posición: así el avance no vuelve a dibujar la vista entera. */
function ToneArm({ kind, playing }: { kind: TurntableKind; playing: boolean }) {
  const song = usePlayer((s) => share(s.state.position, s.state.duration || (s.queue[s.index]?.durationSec ?? 0)));
  const disc = useArchiveAudio((s) => share(s.position, s.duration));
  // Una emisora no tiene principio ni fin: la aguja se queda a mitad de disco.
  const at = kind === 'radio' ? 0.5 : kind === 'archive' ? disc : song;
  const angle = turnFor(playing ? OUTER - at * (OUTER - INNER) : REST);
  return (
    <svg className="tt-layer tt-arm" data-lifted={!playing || undefined} viewBox="0 0 616 740" style={{ '--turn': `${angle.toFixed(2)}deg` } as CSSProperties}>
      <g transform="translate(566 87) rotate(-63.6)">
        <rect className="tt-weight" x="-15" y="-11.5" width="30" height="23" rx="3" />
        <path className="tt-knurl" d="M-8 -11v22M7 -11v22" />
      </g>
      <path className="tt-tube" d="M577 65 L548 124 C512 198 466 296 424 382 C410 411 398 433 386 452" />
      <path className="tt-gleam" d="M576 64 L547 123 C511 197 465 295 423 381 C409 410 397 432 385 451" />
      <rect className="tt-head" transform="translate(389 447) rotate(126)" x="-5" y="-5.2" width="11" height="10.4" rx="1.6" />
      <g transform="translate(371 478) rotate(126)">
        <path className="tt-lift" d="M4 -8 C10 -16 17 -19 24 -18" />
        <path className="tt-head" d="M-21 -7.5 L14 -9 L23 -5.5 L23 5.5 L14 9 L-21 7.5 Z" />
        <circle className="tt-pin" cx="5" cy="-3.6" r="1.4" />
        <circle className="tt-pin" cx="5" cy="3.6" r="1.4" />
        <rect className="tt-head" x="19" y="-3.5" width="7" height="7" rx="1" />
        <path className="tt-lift" d="M26 0h5" />
      </g>
      <g transform="translate(548 124) rotate(-63.6)">
        <rect className="tt-head" x="-18" y="-13" width="36" height="26" rx="5" />
        <rect className="tt-weight" x="-11" y="-17" width="22" height="34" rx="3.5" />
        <circle className="tt-head" r="8.5" />
        <circle className="tt-pin" r="3" />
      </g>
    </svg>
  );
}

interface Props {
  kind: TurntableKind;
  /** Del archivo: con la foto de la etiqueta, ella es el centro del disco. */
  art?: 'label' | 'cover';
  playing: boolean;
  src?: string;
  videoId?: string;
  name: string;
}

/** Un tocadiscos visto desde arriba, cortado por el borde izquierdo. Todo es dibujo: lo que se lee está al lado. */
export function Turntable({ kind, art, playing, src, videoId, name }: Props) {
  return (
    <div aria-hidden className="turntable" data-art={art} data-kind={kind}>
      <div className="tt-well" />
      <div className="tt-platter" />
      <Vinyl
        className="tt-vinyl"
        spinning={playing}
        label={art === 'label' ? <DiscPhoto src={src} size="card" fallback={<SleevePrint name={name} />} /> : <Artwork src={src} videoId={videoId} size="card" className={kind === 'radio' ? 'tt-contain size-full' : 'size-full object-cover'} fallback={<SleevePrint name={name} id={videoId} />} />}
      />
      <svg className="tt-layer" viewBox="0 0 616 740">
        <circle className="tt-strobe" cx="192" cy="370" r="307.5" strokeDasharray="1.6 7.4" />
        <circle className="tt-strobe tt-strobe-in" cx="192" cy="370" r="303.2" strokeDasharray="1.1 5.6" />
        {[24, 716].map((y) => <circle key={y} className="tt-screw" cx="592" cy={y} r="5" />)}
        {/* El apoyo del brazo, justo donde descansa. */}
        <rect className="tt-screw" x="501" y="325" width="22" height="32" rx="4" />
        <circle className="tt-screw" cx="548" cy="124" r="48" />
        <circle className="tt-base" cx="548" cy="124" r="42" />
        <circle className="tt-strobe tt-strobe-in" cx="548" cy="124" r="35" strokeDasharray="1.5 6.5" />
        <circle className="tt-screw" cx="548" cy="124" r="27" />
      </svg>
      <ToneArm kind={kind} playing={playing} />
    </div>
  );
}
