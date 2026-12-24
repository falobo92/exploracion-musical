import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, Share } from '@/components/icons';
import { sampleOf, toPng, type Pictures } from '@/lib/pictures';
import { drop } from '@/lib/print/canvas';
import { PICTURE_FORMATS, type PictureFormat } from '@/lib/print/styles';
import { canSharePicture, savePicture, sharePicture, type Shared } from '@/lib/share';
import { useUi } from '@/stores/ui';
import { Button, Spinner } from './ui';

type Picture = { blob: Blob; url: string; sample: string } | 'failed';

export function tellShared(result: Shared): void {
  const { toast } = useUi.getState();
  if (result === 'saved') toast('Imagen guardada', 'success');
  if (result === 'copied') toast('Enlace copiado', 'success');
  if (result === 'failed') toast('No pude hacerlo. Prueba a guardar la imagen', 'error');
}

/** Deja respirar a la pantalla entre dibujo y dibujo: cada uno la ocupa unas décimas. */
const breathe = () => new Promise((done) => setTimeout(done, 40));

/**
 * Todos los estilos, dibujados uno tras otro: primero el elegido. Así la muestra es la imagen de verdad, cambiar
 * de estilo es inmediato y, en iOS, al tocar «Compartir» la imagen ya está hecha.
 */
function usePictures<Style extends string>(pictures: Pictures<Style> | undefined, styles: readonly { id: Style }[], style: Style, format: PictureFormat): (style: Style, format?: PictureFormat) => Picture | undefined {
  const [done, setDone] = useState<{ of?: Pictures<Style>; made: Record<string, Picture> }>({ made: {} });
  const made = useRef<Record<string, Picture>>({});
  const wanted = useRef(style);
  useEffect(() => {
    wanted.current = style;
  }, [style]);

  // Lo hecho vale para los dos formatos, hasta que cambie la canción.
  useEffect(() => () => {
    for (const picture of Object.values(made.current)) if (picture !== 'failed') URL.revokeObjectURL(picture.url);
    made.current = {};
    pictures?.dispose();
  }, [pictures]);

  useEffect(() => {
    if (!pictures) return;
    let alive = true;
    void (async () => {
      for (;;) {
        await breathe();
        if (!alive) return;
        const left = styles.filter(({ id }) => !made.current[`${format}|${id}`]);
        if (!left.length) return;
        const { id } = left.find((s) => s.id === wanted.current) ?? left[0];
        let picture: Picture;
        try {
          const canvas = pictures.draw(id, format);
          try {
            const sample = sampleOf(canvas);
            const blob = await toPng(canvas);
            if (!alive) return;
            picture = { blob, sample, url: URL.createObjectURL(blob) };
          } finally {
            // Safari tarda en soltar los lienzos: sin memoria, el siguiente también fallaría.
            drop(canvas);
          }
        } catch (error) {
          console.warn(`[atlas] No se pudo dibujar «${id}»:`, error);
          picture = 'failed';
        }
        if (!alive) return;
        made.current[`${format}|${id}`] = picture;
        setDone({ of: pictures, made: { ...made.current } });
      }
    })();
    return () => {
      alive = false;
    };
  }, [pictures, styles, format]);

  return (id, f = format) => (done.of === pictures ? done.made[`${f}|${id}`] : undefined);
}

interface Props<Style extends string> {
  /** Sin ellas, todavía se está preparando; `failed`, no se pudo. */
  pictures: Pictures<Style> | undefined;
  failed: boolean;
  onRetry(): void;
  styles: readonly { id: Style; name: string }[];
  style: Style;
  onStyle(style: Style): void;
  format: PictureFormat;
  onFormat(format: PictureFormat): void;
  /** Qué se ve, para quien no lo ve. */
  alt: string;
  filename(style: string, format: PictureFormat): string;
  /** Lo que acompaña a la imagen al compartirla. */
  message: string;
  link?: string;
  note?: ReactNode;
  /** Otra acción, junto a «Guardar imagen». */
  children?: ReactNode;
}

/** Elegir cómo se ve lo que se comparte: la imagen en grande, los cinco estilos y el formato. */
export function PicturePicker<Style extends string>({ pictures, failed, onRetry, styles, style, onStyle, format, onFormat, alt, filename, message, link, note, children }: Props<Style>) {
  const pictureOf = usePictures(pictures, styles, style, format);
  const current = pictureOf(style);
  const ready = current && current !== 'failed' ? current : undefined;
  const other = PICTURE_FORMATS.find((f) => f !== format);
  /** Mientras se dibuja el formato nuevo se sigue viendo el otro: si no, todo desaparecería por un momento. */
  const seen = (id: Style) => [pictureOf(id), pictureOf(id, other)].find((p) => p && p !== 'failed') as Exclude<Picture, 'failed'> | undefined;
  const shown = current === 'failed' ? undefined : seen(style);
  const broken = failed || current === 'failed';
  const chosen = styles.find((s) => s.id === style)?.name ?? '';
  const name = filename(chosen, format);
  const shareable = canSharePicture();
  const save = () => {
    if (!ready) return;
    savePicture(ready.blob, name);
    tellShared('saved');
  };

  return (
    <div className="picture-picker">
      <div className="picture-stage" aria-busy={!ready && !broken}>
        {shown ? (
          <img src={shown.url} alt={`${alt}. Estilo ${chosen}`} className="max-h-full min-h-0 max-w-full rounded-md object-contain shadow-card" />
        ) : broken ? (
          <div role="alert" className="flex flex-col items-center gap-3 text-center">
            <p className="text-body text-ink-2">No pude preparar la imagen.</p>
            <Button size="lg" onClick={onRetry}>Reintentar</Button>
          </div>
        ) : (
          <p role="status" className="flex items-center gap-2 text-label text-ink-2">
            <Spinner />
            Preparando la imagen…
          </p>
        )}
      </div>

      <div className="picture-side">
        <div className="flex items-center justify-between gap-3">
          <p className="text-lead font-medium text-ink" aria-live="polite">{chosen}</p>
          <div role="group" aria-label="Formato" className="segments">
            {PICTURE_FORMATS.map((f) => (
              <button key={f} type="button" className="min-w-14" aria-pressed={format === f} onClick={() => onFormat(f)}>
                {f}
              </button>
            ))}
          </div>
        </div>
        <div role="group" aria-label="Estilo" className="picture-styles">
          {styles.map((s) => {
            const picture = seen(s.id);
            return (
              <button key={s.id} type="button" aria-label={s.name} title={s.name} aria-pressed={s.id === style} onClick={() => onStyle(s.id)}>
                {picture && <img src={picture.sample} alt="" draggable={false} />}
              </button>
            );
          })}
        </div>
        {note && <p className="text-note text-ink-3">{note}</p>}
        <div className="flex flex-col gap-2 sm:mt-auto">
          <Button
            variant="primary"
            size="lg"
            disabled={!ready}
            icon={shareable ? <Share size={16} /> : <Download size={16} />}
            onClick={() => {
              if (!shareable) return save();
              // Sin esperas antes: Safari exige que la hoja salga del propio toque.
              if (ready) void sharePicture(ready.blob, name, message, link).then(tellShared);
            }}
          >
            {shareable ? 'Compartir' : 'Guardar imagen'}
          </Button>
          <div className="flex flex-wrap gap-2 empty:hidden">
            {children}
            {shareable && (
              <Button size="lg" className="flex-auto whitespace-nowrap" disabled={!ready} icon={<Download size={16} />} onClick={save}>
                Guardar imagen
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
