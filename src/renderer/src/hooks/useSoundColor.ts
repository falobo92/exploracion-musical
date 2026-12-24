import { useEffect } from 'react';
import { useMediaQuery } from './useMediaQuery';
import { useChannel } from '@/stores/channel';
import { usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useTaste } from '@/stores/taste';
import { useCoverTint } from '@/lib/coverTint';
import { soundColor } from '@/lib/soundColor';

/** Pone el color de lo que suena en toda la app. Sin música, vuelve el de reposo. */
export function useSoundColor(): void {
  // En el paseo suena el fragmento, no lo que quedó en pausa.
  const tasted = useTaste((s) => s.art);
  const queued = usePlayer((s) => s.queue[s.index]?.thumbnail);
  const queuedId = usePlayer((s) => s.queue[s.index]?.videoId);
  // Y con un disco del museo o una emisora, lo suyo: la canción en pausa no pinta nada.
  const channel = useChannel();
  const [src, videoId] = tasted ? [tasted, undefined] : channel ? [channel.image, undefined] : [queued, queuedId];
  const tint = useCoverTint(src, videoId);
  const theme = useSettings((s) => s.theme);
  const systemLight = useMediaQuery('(prefers-color-scheme: light)');
  const light = theme === 'light' || (theme !== 'dark' && systemLight);
  useEffect(() => {
    const root = document.documentElement;
    const color = tint ? soundColor(tint, light) : null;
    const set = (name: string, value?: string) => (value ? root.style.setProperty(name, value) : root.style.removeProperty(name));
    set('--accent', color?.accent);
    set('--accent-text', color?.accent);
    set('--accent-strong', color?.strong);
    set('--accent-ink', color?.ink);
    // El globo pinta en un lienzo: se entera por aquí.
    if (color) root.dataset.sound = color.accent;
    else delete root.dataset.sound;
  }, [tint, light]);
}
