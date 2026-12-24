import { useEffect, useState } from 'react';
import { Copy, Download, Share } from '@/components/icons';
import type { Track } from '@shared/types';
import { localData } from '@/lib/localData';
import { loadCover, parseLights, POSTCARD_SIZE, postcardFilename, renderPostcard, type Light, type PostcardFormat } from '@/lib/postcard';
import { canSharePicture, copyLink, musicLink, savePicture, sharePicture, type Shared } from '@/lib/share';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { useUi } from '@/stores/ui';
import { Button, Spinner } from './ui';

type Picture = { key: string } & ({ blob: Blob; url: string; covered: boolean } | { failed: true });

const FORMATS = Object.keys(POSTCARD_SIZE) as PostcardFormat[];

function tell(result: Shared): void {
  const { toast } = useUi.getState();
  if (result === 'saved') toast('Imagen guardada', 'success');
  if (result === 'copied') toast('Enlace copiado', 'success');
  if (result === 'failed') toast('No pude hacerlo. Prueba a guardar la imagen', 'error');
}

/**
 * Compartir una canción como postal. La imagen se prepara al abrir, y al cambiar de formato: en iOS la hoja
 * del sistema solo sale si, al tocar, ya está hecha.
 */
export function ShareDialog({ track }: { track: Track }) {
  // Un país sin confirmar no se enciende ni se escribe.
  const countryCode = useLibrary((s) => (track.countryUnchecked ? undefined : countryOfTrack({ ...track, countryHint: undefined }, s.artistCountry)));
  const [format, setFormat] = useState<PostcardFormat>('4:5');
  const [attempt, setAttempt] = useState(0);
  const [assets, setAssets] = useState<{ cover: HTMLImageElement | null; lights: Light[] }>();
  const [picture, setPicture] = useState<Picture>();
  const key = `${track.id}|${format}|${countryCode}|${attempt}`;

  useEffect(() => {
    let alive = true;
    void Promise.all([
      loadCover(track).catch(() => null),
      // Sin las luces la postal sigue siendo la misma, solo más oscura.
      localData('lights').then(parseLights, () => []),
    ]).then(([cover, lights]) => alive && setAssets({ cover, lights }));
    return () => {
      alive = false;
    };
  }, [track, attempt]);

  useEffect(() => {
    if (!assets) return;
    let alive = true;
    let url: string | undefined;
    renderPostcard(track, format, { countryCode, ...assets }).then(
      (blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setPicture({ key, blob, url, covered: Boolean(assets.cover) });
      },
      () => alive && setPicture({ key, failed: true }),
    );
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [track, format, countryCode, assets, key]);

  const current = picture?.key === key ? picture : undefined;
  const ready = current && 'blob' in current ? current : undefined;
  const failed = current && 'failed' in current;
  const shareable = canSharePicture();
  const name = postcardFilename(track, format);
  const save = () => {
    if (!ready) return;
    savePicture(ready.blob, name);
    tell('saved');
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Formato" className="segments self-start">
        {FORMATS.map((f) => (
          <button key={f} type="button" className="min-h-11! min-w-16" aria-pressed={format === f} onClick={() => setFormat(f)}>
            {f}
          </button>
        ))}
      </div>

      <div className="grid h-[min(50dvh,430px)] place-items-center">
        {ready ? (
          <img src={ready.url} alt={`Postal de «${track.title}», de ${track.artist}`} className="max-h-full min-h-0 max-w-full rounded-md border border-line-2 object-contain" />
        ) : failed ? (
          <div role="alert" className="flex flex-col items-center gap-3 text-center">
            <p className="text-body text-ink-2">No pude preparar la imagen.</p>
            <Button size="lg" onClick={() => setAttempt(attempt + 1)}>
              Reintentar
            </Button>
          </div>
        ) : (
          <p role="status" className="flex items-center gap-2 text-label text-ink-2">
            <Spinner />
            Preparando la postal…
          </p>
        )}
      </div>

      {ready && !ready.covered && <p className="text-note text-ink-3">Sin carátula disponible: la postal lleva el globo.</p>}

      <div className="flex flex-col gap-2">
        <Button
          variant="primary"
          size="lg"
          disabled={!ready}
          icon={shareable ? <Share size={16} /> : <Download size={16} />}
          onClick={() => {
            if (!shareable) return save();
            // Sin esperas antes: Safari exige que la hoja salga del propio toque.
            if (ready) void sharePicture(ready.blob, name, `${track.artist}, ${track.title}`, musicLink(track)).then(tell);
          }}
        >
          {shareable ? 'Compartir' : 'Guardar imagen'}
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button size="lg" className="flex-auto whitespace-nowrap" icon={<Copy size={16} />} onClick={() => void copyLink(musicLink(track)).then(tell)}>
            Copiar enlace
          </Button>
          {shareable && (
            <Button size="lg" className="flex-auto whitespace-nowrap" disabled={!ready} icon={<Download size={16} />} onClick={save}>
              Guardar imagen
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
