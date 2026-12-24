import type { Track } from '@shared/types';
import { Share2 } from '@/components/icons';
import { useUi } from '@/stores/ui';
import { IconButton } from './ui';

/** Compartir lo que se está oyendo, al lado del corazón: no hay que buscarlo en un menú. */
export function ShareButton({ track, size = 17, button = 'md', className }: { track: Track; size?: number; button?: 'md' | 'lg'; className?: string }) {
  return (
    <IconButton size={button} label="Compartir" aria-haspopup="dialog" className={className} onClick={() => useUi.getState().openDialog('share', 'Compartir', [track])}>
      <Share2 size={size} />
    </IconButton>
  );
}
