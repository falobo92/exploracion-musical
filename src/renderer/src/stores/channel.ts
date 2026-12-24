import { useMemo } from 'react';
import { archiveArt, type ArchiveArt } from '@shared/archiveOrg';
import { countryByCode } from '@/data/countries';
import { useArchiveAudio } from './archiveAudio';
import { usePlayer } from './player';
import { useRadio } from './radio';
import { labMapOf, useUi } from './ui';

/**
 * Lo que suena sin pasar por la cola: una emisora en directo o un disco de Internet Archive. La barra y Sobremesa
 * lo muestran igual que una canción, para que nada suene sin un mando a la vista.
 */
export interface Channel {
  kind: 'radio' | 'archive';
  title: string;
  /** Quién toca o desde dónde se emite. */
  detail: string;
  image?: string;
  /** Solo en los discos del archivo: etiqueta (gira entera) o portada (funda y vinilo). La usa `Disc`. */
  art?: ArchiveArt;
  countryCode?: string;
  year?: number;
  /** Página con su ficha. */
  link?: string;
  status: 'loading' | 'playing' | 'paused' | 'error';
  error?: string;
  /** Hay más emisoras o discos a los que pasar. */
  more: boolean;
}

type RadioView = Pick<ReturnType<typeof useRadio.getState>, 'active' | 'status' | 'error' | 'stations' | 'line'>;
type ArchiveView = Pick<ReturnType<typeof useArchiveAudio.getState>, 'item' | 'status' | 'error' | 'list'>;

function channelOf(radio: RadioView, archive: ArchiveView): Channel | null {
  if (radio.active) {
    const { active, status, error, stations, line } = radio;
    return {
      kind: 'radio', title: active.name, detail: [active.state, countryByCode(active.countryCode)?.name ?? active.country].filter(Boolean).join(', '),
      image: active.favicon, countryCode: active.countryCode, link: active.homepage,
      status: status === 'idle' ? 'paused' : status, error: error ?? undefined, more: (line ?? stations).length > 1,
    };
  }
  if (archive.item) {
    const { item, status, error, list } = archive;
    return {
      kind: 'archive', title: item.title, detail: item.artist, image: item.imageUrl, art: item.art ?? archiveArt(item.id), year: item.year, countryCode: item.countryCode, link: item.detailsUrl,
      status: status === 'idle' || status === 'ended' ? 'paused' : status, error, more: list.length > 1,
    };
  }
  return null;
}

export function useChannel(): Channel | null {
  const active = useRadio((s) => s.active);
  const radioStatus = useRadio((s) => s.status);
  const radioError = useRadio((s) => s.error);
  const stations = useRadio((s) => s.stations);
  const line = useRadio((s) => s.line);
  const item = useArchiveAudio((s) => s.item);
  const archiveStatus = useArchiveAudio((s) => s.status);
  const archiveError = useArchiveAudio((s) => s.error);
  const list = useArchiveAudio((s) => s.list);
  return useMemo(
    () => channelOf({ active, status: radioStatus, error: radioError, stations, line }, { item, status: archiveStatus, error: archiveError, list }),
    [active, radioStatus, radioError, stations, line, item, archiveStatus, archiveError, list],
  );
}

export const channelNow = (): Channel | null => channelOf(useRadio.getState(), useArchiveAudio.getState());

export function toggleChannel(): void {
  if (useRadio.getState().active) useRadio.getState().toggle();
  else void useArchiveAudio.getState().toggle();
}

export function stepChannel(by: 1 | -1): void {
  if (useRadio.getState().active) useRadio.getState().step(by);
  else void useArchiveAudio.getState().step(by);
}

export function stopChannel(): void {
  useRadio.getState().stop();
  useArchiveAudio.getState().stop();
}

/** Hay barra: suena algo de la cola o un canal, y el modo abierto no pidió callar lo que delataría la respuesta. */
export function useHasPlayer(): boolean {
  const queued = usePlayer((s) => s.queue.length > 0);
  const radio = useRadio((s) => Boolean(s.active));
  const archive = useArchiveAudio((s) => Boolean(s.item));
  const hush = useUi((s) => Boolean(labMapOf(s).hush));
  return !hush && (queued || radio || archive);
}
