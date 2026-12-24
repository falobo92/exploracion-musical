import { Heart } from '@/components/icons';
import type { RadioStation } from '@shared/radioBrowser';
import type { SavedStation } from '@shared/types';
import { cx } from '@/lib/cx';
import { useLibrary, useStationSaved } from '@/stores/library';
import { IconButton } from './ui';

/** El corazón de una emisora. Sin doble clic: una emisora no tiene «Me gusta» en ningún servicio. */
export function StationHeart({ station, className }: { station: RadioStation | SavedStation; className?: string }) {
  const saved = useStationSaved(station.id);
  const label = saved ? `Quitar ${station.name} de tus emisoras` : `Guardar ${station.name}`;
  return (
    <IconButton label={label} aria-pressed={saved} className={className} onClick={() => useLibrary.getState().toggleStation(station)}>
      <Heart size={18} aria-hidden className={cx('transition-colors', saved && 'fill-current text-ink')} />
    </IconButton>
  );
}
