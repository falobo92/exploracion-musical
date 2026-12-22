import { useRef, type MouseEvent } from 'react';
import { Heart } from 'lucide-react';
import type { Track } from '@shared/types';
import { cx } from '@/lib/cx';
import { isLiked, toggleLike } from '@/lib/likes';
import { isTouch } from '@/platform/device';
import { useMusicAccounts } from '@/stores/desk';
import { useExternal } from '@/stores/external';
import { useLibrary } from '@/stores/library';
import { IconButton } from './ui';

/** Lo que se espera un segundo clic antes de quitar una favorita. Guardarla es inmediato. */
const DOUBLE = 260;

/** Naranja: favorita aquí. Rojo: además te gusta en YouTube Music. */
export function HeartIcon({ track, favorite, size }: { track: Track; favorite: boolean; size: number }) {
  const liked = useExternal((s) => isLiked(s.liked, track));
  return <Heart size={size} className={cx('transition-colors', liked ? 'text-youtube' : favorite && 'text-accent', favorite && (liked ? 'fill-youtube' : 'fill-accent'))} />;
}

/** Un clic guarda o quita la favorita; dos, pone o quita el «Me gusta» de YouTube Music. */
export function HeartButton({ track, favorite, size, hint = '' }: { track: Track; favorite: boolean; size: number; hint?: string }) {
  const liked = useExternal((s) => isLiked(s.liked, track));
  const accounts = useMusicAccounts();
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const last = useRef(-DOUBLE);
  const click = (e: MouseEvent) => {
    const toggle = () => useLibrary.getState().toggleFavorite(track);
    // Con el teclado (detail 0) y donde no hay sesión de YouTube, cada pulsación cuenta sola.
    if (!accounts || !e.detail) return void toggle();
    clearTimeout(waiting.current);
    // Con el dedo, cada toque llega como si fuera el primero: se cuentan aquí.
    const again = isTouch && e.timeStamp - last.current < DOUBLE;
    last.current = again ? -DOUBLE : e.timeStamp;
    if (e.detail === 2 || again) return void toggleLike(track);
    if (e.detail > 2) return;
    if (!favorite && !liked) return void toggle();
    waiting.current = setTimeout(toggle, DOUBLE);
  };
  const single = `${favorite ? 'Quitar de favoritas' : 'Guardar en favoritas'}${hint}`;
  return (
    <IconButton
      aria-label={single}
      label={accounts ? `${single}\n${isTouch ? 'Doble toque' : 'Doble clic'}: ${liked ? 'quitar el «Me gusta» de' : '«Me gusta» en'} YouTube Music` : single}
      onClick={click}
    >
      <HeartIcon track={track} favorite={favorite} size={size} />
    </IconButton>
  );
}
