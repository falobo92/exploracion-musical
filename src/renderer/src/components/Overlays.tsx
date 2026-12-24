import { useEffect, useMemo, useState } from 'react';
import { CircleAlert, CircleCheck, Copy, Download, X } from '@/components/icons';
import type { Track } from '@shared/types';
import { downloadText, EXPORT_MIME, exportFilename, exportTracks, type ExportFormat, type ExportSearch } from '@/lib/export';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { ensureVideoIds } from '@/lib/passTo';
import { useCities, useCityOf } from '@/hooks/useSpots';
import { placeById } from '@/lib/worldGeometry';
import { planJourney } from '@/lib/journey';
import { JourneyDialog } from './JourneyDialog';
import { cx } from '@/lib/cx';
import { choiceKeys } from '@/lib/choiceKeys';
import { plural } from '@/lib/format';
import { bridge, errorMessage, isPhone } from '@/platform/bridge';
import { useMusicAccounts } from '@/stores/desk';
import { limitedLabel, useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { onStorageQuota } from '@/lib/storageNotice';
import { useUi } from '@/stores/ui';
import { PASS_LABEL, PassTo } from './PassTo';
import { WhySong } from './WhySong';
import { PassportDialog, ShareDialog } from './ShareDialog';
import { Button, Modal, Spinner, useOverlay } from './ui';

/* ─────────────── Avisos ─────────────── */

export function Toasts({ mobile }: { mobile: boolean }) {
  const toasts = useUi((s) => s.toasts);
  // En iOS el vídeo nativo va por encima del WebView: mientras haya aviso en móvil, se oculta.
  useOverlay(mobile && toasts.length > 0);
  useEffect(() => {
    return onStorageQuota(() => useUi.getState().toast('El almacenamiento local está lleno; algunos cambios podrían no guardarse.', 'error', { duration: 9000 }));
  }, []);
  // En el teléfono no tapa el buscador, las pestañas ni el botón de cerrar del panel.
  return (
    <div
      className={cx('pointer-events-none fixed z-[60] flex flex-col gap-2', mobile ? 'inset-x-3 top-[calc(var(--safe-top)+66px)]' : 'bottom-[116px] left-1/2 w-[400px] -translate-x-1/2')}
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto flex animate-rise items-center gap-3 rounded-lg bg-ink px-4 py-2.5 text-paper shadow-card">
          {t.tone !== 'info' && <span className="shrink-0">
            {t.tone === 'loading' && <Spinner size={15} className="text-paper" />}
            {t.tone === 'success' && <CircleCheck size={16} className="text-[color-mix(in_oklab,var(--ok)_55%,var(--paper))]" />}
            {t.tone === 'error' && <CircleAlert size={16} className="text-[color-mix(in_oklab,var(--danger)_55%,var(--paper))]" />}
          </span>}
          <p className="flex-1 text-label leading-snug">{t.message}</p>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action!.run();
                useUi.getState().dismissToast(t.id);
              }}
              className="min-h-8 shrink-0 text-label font-semibold underline underline-offset-4"
            >
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="Cerrar aviso" onClick={() => useUi.getState().dismissToast(t.id)} className="-mr-2 grid size-8 shrink-0 place-items-center rounded-lg opacity-70 hover:opacity-100 focus-visible:outline-paper">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ─────────────── Guardar como lista ─────────────── */

type Destination = 'local' | 'youtube' | 'spotify';

function SaveDialog({ title, tracks }: { title: string; tracks: Track[] }) {
  const linked = useMusicAccounts();
  const accounts = useAccounts((s) => s.accounts);
  const [name, setName] = useState(title);
  const [dest, setDest] = useState<Destination>('local');
  const [busy, setBusy] = useState(false);
  const close = useUi((s) => s.closeDialog);

  const options: Array<{ id: Destination; title: string; text: string; disabled?: string }> = [
    { id: 'local', title: 'En Atlas Sónico', text: 'Queda en este equipo, en la sección Guardadas de Biblioteca.' },
    {
      id: 'youtube',
      title: 'Lista privada en YouTube Music',
      text: 'Se crea en tu cuenta; las pistas sin vídeo se buscan antes.',
      disabled: !linked ? 'Con tu computador conectado' : !accounts.youtube.connected ? 'Conecta YouTube Music en Ajustes' : undefined,
    },
    {
      id: 'spotify',
      title: 'Lista en Spotify',
      text: 'Se crea en tu cuenta buscando cada canción en Spotify.',
      disabled: !linked ? 'Con tu computador conectado' : !accounts.spotify.connected ? (isPhone ? 'Con tu computador conectado y Spotify abierto en él' : 'Conecta Spotify en Ajustes') : undefined,
    },
  ];

  const save = async () => {
    const ui = useUi.getState();
    const listName = name.trim() || 'Atlas Sónico';
    const description = `Creada con Atlas Sónico, ${new Date().toLocaleDateString('es-CL')}`;
    if (dest === 'local') {
      // Los criterios son los del buscador solo si la lista salió de él: una del Dial no se repite buscando otra cosa.
      const found = new Set(useExplore.getState().results.map((t) => t.id));
      const searched = tracks.some((t) => found.has(t.id));
      useLibrary.getState().saveExploration(listName, searched ? useExplore.getState().criteria : EMPTY_CRITERIA, tracks);
      ui.toast(`«${listName}» guardada en tu biblioteca`, 'success', { action: { label: 'Ver', run: () => {
        ui.setLibraryTab('saved');
        ui.setView('library');
      } } });
      close();
      return;
    }
    setBusy(true);
    close();
    const toastId = ui.toast(`Creando «${listName}»…`, 'loading');
    // La exportación a Spotify puede tardar (busca cada canción y espera si Spotify pide pausa):
    // el avance llega por el estado de la cuenta y se muestra en el mismo aviso.
    const stopWatching =
      dest === 'spotify'
        ? useAccounts.subscribe((state) => {
            const sp = state.accounts.spotify;
            if (sp.exportProgress) {
              const { done, total } = sp.exportProgress;
              const wait = sp.issue === 'limited' && (sp.retryAt ?? 0) > Date.now() ? `, ${limitedLabel(sp.retryAt)}; seguiré sola` : '';
              ui.updateToast(toastId, `Creando «${listName}» en Spotify (${done}/${total})${wait}…`, 'loading');
            }
          })
        : null;
    try {
      const result =
        dest === 'youtube'
          ? await bridge.ytm.createPlaylist(
              listName,
              description,
              await ensureVideoIds(tracks, (n) => ui.updateToast(toastId, `Preparando canciones (${n}/${tracks.length})…`, 'loading')),
            )
          : await bridge.spotify.createPlaylist(listName, description, tracks);
      if (result.partial) {
        ui.updateToast(toastId, `Lista creada a medias: ${result.added} de ${plural(tracks.length, 'canción', 'canciones')}. ${result.failure ?? ''}`.trim(), 'error', 12_000);
      } else ui.updateToast(toastId, `Lista creada: ${result.added} de ${plural(tracks.length, 'canción', 'canciones')}`, 'success', 8000);
      ui.toast(dest === 'youtube' ? 'Abrir en YouTube Music' : 'Abrir en Spotify', 'info', {
        duration: 9000,
        action: { label: 'Abrir', run: () => void bridge.system.openExternal(result.url) },
      });
    } catch (error) {
      ui.updateToast(toastId, errorMessage(error), 'error');
    } finally {
      stopWatching?.();
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="kicker">Nombre</span>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
          className="h-10 rounded-lg border border-line-2 bg-surface px-3 text-lead text-ink outline-none focus:border-ink"
        />
      </label>
      <div className="flex flex-col gap-2" role="radiogroup" onKeyDown={choiceKeys} aria-label="Dónde guardar">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={dest === o.id}
            tabIndex={dest === o.id ? 0 : -1}
            disabled={Boolean(o.disabled)}
            onClick={() => setDest(o.id)}
            className={cx(
              'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors disabled:opacity-45',
              dest === o.id ? 'border-ink bg-sunken' : 'border-line hover:border-line-2',
            )}
          >
            <span className={cx('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border', dest === o.id ? 'border-ink' : 'border-line-2')}>
              {dest === o.id && <span className="size-2 rounded-full bg-ink" />}
            </span>
            <span>
              <span className={cx('block text-label text-ink', dest === o.id ? 'font-semibold' : 'font-medium')}>{o.title}</span>
              <span className={cx('block text-note', dest === o.id ? 'text-ink-2' : 'text-ink-3')}>{o.disabled ?? o.text}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="num text-note text-ink-3">{plural(tracks.length, 'canción', 'canciones')}</span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={close}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={busy || tracks.length === 0} onClick={() => void save()}>
            Guardar
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ─────────────── Exportar ─────────────── */

const FORMATS: Array<{ id: ExportFormat; label: string; hint: string }> = [
  { id: 'txt', label: 'Texto', hint: 'Para compartir o pegar en notas' },
  { id: 'csv', label: 'CSV', hint: 'Para hojas de cálculo' },
  { id: 'json', label: 'JSON', hint: 'Datos completos: la búsqueda y qué está comprobado de cada canción' },
  { id: 'm3u', label: 'M3U', hint: 'Lista con enlaces' },
  { id: 'kml', label: 'Google Earth', hint: 'Cada canción en su lugar, para abrir en Google Earth o Google Maps' },
];

function ExportDialog({ title, tracks, search }: { title: string; tracks: Track[]; search?: ExportSearch }) {
  const [format, setFormat] = useState<ExportFormat>('txt');
  const cache = useLibrary((s) => s.artistCountry);
  useCities(format === 'kml');
  const cityOf = useCityOf(tracks);
  const text = useMemo(() => {
    const countryOf = (t: Track) => countryOfTrack(t, cache);
    if (format !== 'kml') return exportTracks(tracks, title, format, countryOf, search);
    const pointOf = (t: Track) => (t.countryUnchecked ? undefined : cityOf(t)?.at ?? placeById(countryOf(t))?.at);
    // En orden de viaje: en el de la lista, el recorrido cruzaría el mundo de ida y vuelta.
    return exportTracks(planJourney(tracks, pointOf, { countryOf }).tracks, title, format, countryOf, search, pointOf);
  }, [tracks, title, format, cache, search, cityOf]);
  const filename = exportFilename(title, format);
  const close = useUi((s) => s.closeDialog);
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Formato" className="flex gap-5 overflow-x-auto border-b border-line [scrollbar-width:none]">
        {FORMATS.map((f) => (
          <button
            key={f.id}
            type="button"
            title={f.hint}
            aria-pressed={format === f.id}
            onClick={() => setFormat(f.id)}
            className={cx('-mb-px h-9 min-w-8 shrink-0 border-b-2 text-label whitespace-nowrap max-md:h-11', format === f.id ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-3 hover:text-ink')}
          >
            {f.label}
          </button>
        ))}
      </div>
      <pre className="max-h-[260px] select-text overflow-auto rounded-lg border border-line bg-paper p-3 font-mono text-micro leading-relaxed text-ink-2">
        {text.split('\n').slice(0, 40).join('\n')}
        {text.split('\n').length > 40 ? '\n…' : ''}
      </pre>
      <div className="flex justify-end gap-2">
        <Button
          icon={<Copy size={14} />}
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => useUi.getState().toast('Copiado al portapapeles', 'success'),
              () => useUi.getState().toast('No pude copiar', 'error'),
            )
          }
        >
          Copiar
        </Button>
        <Button
          variant="primary"
          icon={<Download size={14} />}
          onClick={() => {
            if (bridge.system.share) void bridge.system.share(filename, text).catch(() => useUi.getState().toast('No pude compartir el archivo', 'error'));
            else downloadText(filename, text, EXPORT_MIME[format]);
            close();
          }}
        >
          {bridge.system.share ? 'Compartir' : 'Descargar'}
        </Button>
      </div>
    </div>
  );
}

export function DialogHost() {
  const dialog = useUi((s) => s.dialog);
  const close = useUi((s) => s.closeDialog);
  return (
    <Modal
      open={Boolean(dialog)}
      width={dialog?.type === 'share' || dialog?.type === 'passport' ? 780 : undefined}
      onClose={close}
      title={dialog ? (dialog.type === 'save' ? 'Guardar lista' : dialog.type === 'pass' ? PASS_LABEL : dialog.type === 'journey' ? 'Un viaje con esta lista' : dialog.type === 'why' ? dialog.title : dialog.type === 'share' ? 'Compartir' : dialog.type === 'passport' ? 'Pasaporte sonoro' : 'Exportar lista') : ''}
    >
      {dialog?.type === 'journey' && <JourneyDialog title={dialog.title} tracks={dialog.tracks} />}
      {dialog?.type === 'save' && <SaveDialog title={dialog.title} tracks={dialog.tracks} />}
      {dialog?.type === 'why' && <WhySong track={dialog.tracks[0]} />}
      {dialog?.type === 'passport' && <PassportDialog />}
      {dialog?.type === 'share' && <ShareDialog key={dialog.tracks[0].id} track={dialog.tracks[0]} />}
      {dialog?.type === 'pass' && <PassTo title={dialog.title} tracks={dialog.tracks} />}
      {dialog?.type === 'export' && <ExportDialog title={dialog.title} tracks={dialog.tracks} search={dialog.search} />}
    </Modal>
  );
}
