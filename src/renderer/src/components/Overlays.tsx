import { useEffect, useMemo, useState } from 'react';
import { CircleAlert, CircleCheck, Copy, Download, Info, X } from 'lucide-react';
import type { Track } from '@shared/types';
import { resolveOnYouTube } from '@/lib/discovery';
import { downloadText, exportTracks, type ExportFormat } from '@/lib/export';
import { cx } from '@/lib/cx';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { useUi } from '@/stores/ui';
import { Button, Modal, Spinner } from './ui';

/* ─────────────── Avisos ─────────────── */

export function Toasts({ mobile }: { mobile: boolean }) {
  const toasts = useUi((s) => s.toasts);
  return (
    <div
      className={cx('pointer-events-none fixed z-[60] flex flex-col gap-2', mobile ? 'inset-x-3 top-3' : 'bottom-[92px] left-1/2 w-[400px] -translate-x-1/2')}
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto flex animate-rise items-center gap-3 rounded-xl bg-ink px-4 py-3 text-paper shadow-card">
          <span className="shrink-0">
            {t.tone === 'loading' && <Spinner size={15} className="text-paper" />}
            {t.tone === 'success' && <CircleCheck size={16} className="text-[#8fd19e]" />}
            {t.tone === 'error' && <CircleAlert size={16} className="text-[#ff9b8f]" />}
            {t.tone === 'info' && <Info size={16} className="opacity-70" />}
          </span>
          <p className="flex-1 text-[13px] leading-snug">{t.message}</p>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action!.run();
                useUi.getState().dismissToast(t.id);
              }}
              className="shrink-0 text-[13px] font-medium underline-offset-4 hover:underline"
            >
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="Cerrar aviso" onClick={() => useUi.getState().dismissToast(t.id)} className="shrink-0 opacity-60 hover:opacity-100">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ─────────────── Guardar como lista ─────────────── */

type Destination = 'local' | 'youtube' | 'spotify';

async function ensureVideoIds(tracks: Track[], onProgress: (done: number) => void): Promise<string[]> {
  const ids: string[] = [];
  let done = 0;
  for (const t of tracks) {
    let id = t.videoId;
    if (!id) {
      const found = await resolveOnYouTube(bridge, t.artist, t.title).catch(() => null);
      id = found?.videoId;
    }
    if (id) ids.push(id);
    onProgress(++done);
  }
  return [...new Set(ids)];
}

function SaveDialog({ title, tracks }: { title: string; tracks: Track[] }) {
  const accounts = useAccounts((s) => s.accounts);
  const [name, setName] = useState(title);
  const [dest, setDest] = useState<Destination>('local');
  const [busy, setBusy] = useState(false);
  const close = useUi((s) => s.closeDialog);

  const options: Array<{ id: Destination; title: string; text: string; disabled?: string }> = [
    { id: 'local', title: 'En Atlas Sónico', text: 'Queda en este equipo, en Biblioteca → Guardadas.' },
    {
      id: 'youtube',
      title: 'Lista privada en YouTube Music',
      text: 'Se crea en tu cuenta; las pistas sin vídeo se buscan antes.',
      disabled: !isDesktop ? 'Solo en la app de escritorio' : !accounts.youtube.connected ? 'Conecta YouTube Music en Ajustes' : undefined,
    },
    {
      id: 'spotify',
      title: 'Lista en Spotify',
      text: 'Se crea en tu cuenta buscando cada canción en Spotify.',
      disabled: !isDesktop ? 'Solo en la app de escritorio' : !accounts.spotify.connected ? 'Conecta Spotify en Ajustes' : undefined,
    },
  ];

  const save = async () => {
    const ui = useUi.getState();
    const listName = name.trim() || 'Atlas Sónico';
    const description = `Creada con Atlas Sónico · ${new Date().toLocaleDateString('es-CL')}`;
    if (dest === 'local') {
      useLibrary.getState().saveExploration(listName, useExplore.getState().criteria, tracks);
      ui.toast(`«${listName}» guardada en tu biblioteca`, 'success', { action: { label: 'Ver', run: () => ui.setView('library') } });
      close();
      return;
    }
    setBusy(true);
    close();
    const toastId = ui.toast(`Creando «${listName}»…`, 'loading');
    try {
      const result =
        dest === 'youtube'
          ? await bridge.ytm.createPlaylist(
              listName,
              description,
              await ensureVideoIds(tracks, (n) => ui.updateToast(toastId, `Preparando canciones (${n}/${tracks.length})…`, 'loading')),
            )
          : await bridge.spotify.createPlaylist(listName, description, tracks);
      ui.updateToast(toastId, `Lista creada: ${result.added} de ${tracks.length} canciones`, 'success', 8000);
      ui.toast(dest === 'youtube' ? 'Abrir en YouTube Music' : 'Abrir en Spotify', 'info', {
        duration: 9000,
        action: { label: 'Abrir', run: () => void bridge.system.openExternal(result.url) },
      });
    } catch (error) {
      ui.updateToast(toastId, errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-ink-2">Nombre</span>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
          className="h-10 rounded-lg border border-line-2 bg-surface px-3 text-[14px] text-ink outline-none focus:border-accent"
        />
      </label>
      <div className="flex flex-col gap-2" role="radiogroup" aria-label="Dónde guardar">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={dest === o.id}
            disabled={Boolean(o.disabled)}
            onClick={() => setDest(o.id)}
            className={cx(
              'flex items-start gap-3 rounded-xl border p-3 text-left transition-colors disabled:opacity-45',
              dest === o.id ? 'border-accent bg-accent/[0.04]' : 'border-line hover:border-line-2',
            )}
          >
            <span className={cx('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border', dest === o.id ? 'border-accent' : 'border-line-2')}>
              {dest === o.id && <span className="size-2 rounded-full bg-accent" />}
            </span>
            <span>
              <span className="block text-[13.5px] font-medium text-ink">{o.title}</span>
              <span className="block text-[12.5px] text-ink-3">{o.disabled ?? o.text}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12.5px] text-ink-3">{tracks.length} canciones</span>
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
  { id: 'json', label: 'JSON', hint: 'Datos completos' },
  { id: 'm3u', label: 'M3U', hint: 'Lista con enlaces' },
];

function ExportDialog({ title, tracks }: { title: string; tracks: Track[] }) {
  const [format, setFormat] = useState<ExportFormat>('txt');
  const cache = useLibrary((s) => s.artistCountry);
  const text = useMemo(() => exportTracks(tracks, title, format, (t) => countryOfTrack(t, cache)), [tracks, title, format, cache]);
  const filename = `${title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'atlas-sonico'}.${format}`;
  const close = useUi((s) => s.closeDialog);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-4 gap-0.5 rounded-full bg-sunken p-0.5">
        {FORMATS.map((f) => (
          <button
            key={f.id}
            type="button"
            title={f.hint}
            onClick={() => setFormat(f.id)}
            className={cx('h-7 rounded-full text-[12.5px]', format === f.id ? 'bg-surface font-medium text-ink shadow-[0_0_0_1px_var(--line)]' : 'text-ink-3 hover:text-ink')}
          >
            {f.label}
          </button>
        ))}
      </div>
      <pre className="max-h-[260px] select-text overflow-auto rounded-xl border border-line bg-paper p-3 font-mono text-[11px] leading-relaxed text-ink-2">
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
            downloadText(filename, text, format === 'json' ? 'application/json' : format === 'csv' ? 'text/csv' : format === 'm3u' ? 'audio/x-mpegurl' : 'text/plain');
            close();
          }}
        >
          Descargar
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
      onClose={close}
      title={dialog ? (dialog.type === 'save' ? 'Guardar lista' : 'Exportar lista') : ''}
    >
      {dialog?.type === 'save' && <SaveDialog title={dialog.title} tracks={dialog.tracks} />}
      {dialog?.type === 'export' && <ExportDialog title={dialog.title} tracks={dialog.tracks} />}
    </Modal>
  );
}

/** Pequeño atajo para el modo navegador: avisa una vez que es una demo reducida. */
export function useWebNotice() {
  useEffect(() => {
    // Una sola vez por dispositivo.
    if (isDesktop || localStorage.getItem('atlas.webNotice.v2')) return;
    localStorage.setItem('atlas.webNotice.v2', '1');
    useUi.getState().toast('Versión web: busca en YouTube Music y recuerda tus búsquedas para responder al instante. Tus «Me gusta» y listas se leen desde la app de escritorio.', 'info', { duration: 9000 });
  }, []);
}
