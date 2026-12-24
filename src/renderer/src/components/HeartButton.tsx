import { useRef, type MouseEvent } from 'react';
import { Heart } from '@/components/icons';
import type { Track } from '@shared/types';
import { cx } from '@/lib/cx';
import { isLiked, toggleLike } from '@/lib/likes';
import { isTouch } from '@/platform/device';
import { useExternal } from '@/stores/external';
import { useLibrary } from '@/stores/library';
import { IconButton } from './ui';

/** Lo que se espera un segundo clic antes de quitar una favorita. Guardarla es inmediato. */
const DOUBLE = 260;

/** Lleno: favorita aquí. Rojo: además te gusta en YouTube Music. */
export function HeartIcon({ track, favorite, size }: { track: Track; favorite: boolean; size: number }) {
  const liked = useExternal((s) => isLiked(s.liked, track));
  return <Heart size={size} className={cx('transition-colors', liked ? 'text-youtube' : favorite && 'text-ink', favorite && (liked ? 'fill-youtube' : 'fill-current'))} />;
}

/**
 * El mismo gesto en toda la app: un clic la guarda (o la quita) aquí; dos la llevan a tu YouTube Music, o la quitan de
 * allí. Con el teclado, Intro guarda; el «Me gusta» de YouTube Music está además en el menú de la canción.
 */
export function useHeart(track: Track) {
  const favorite = useLibrary((s) => s.favorites.some((t) => t.id === track.id));
  const liked = useExternal((s) => isLiked(s.liked, track));
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const last = useRef(-Infinity);
  const onClick = (e: MouseEvent) => {
    const toggle = () => useLibrary.getState().toggleFavorite(track);
    if (!e.detail) return void toggle();
    // Con el dedo no todos los navegadores cuentan los toques: se mide el tiempo entre ellos.
    const again = e.detail === 2 || (isTouch && e.timeStamp - last.current < DOUBLE);
    last.current = again ? -Infinity : e.timeStamp;
    clearTimeout(waiting.current);
    if (again) return void toggleLike(track);
    if (e.detail > 2) return;
    if (!favorite && !liked) return void toggle();
    waiting.current = setTimeout(toggle, DOUBLE);
  };
  return {
    favorite, liked, onClick,
    label: favorite ? 'Quitar de favoritas' : 'Guardar en favoritas',
    /** Qué hace el segundo clic. */
    second: `${isTouch ? 'Doble toque' : 'Doble clic'}: ${liked ? 'quitar el «Me gusta» de' : '«Me gusta» en'} YouTube Music`,
  };
}

export function HeartButton({ track, favorite, size }: { track: Track; favorite: boolean; size: number }) {
  const heart = useHeart(track);
  return (
    <IconButton aria-label={heart.label} label={isTouch ? heart.label : `${heart.label}\n${heart.second}`} onClick={heart.onClick}>
      <HeartIcon track={track} favorite={favorite} size={size} />
    </IconButton>
  );
}
