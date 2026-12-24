import { useEffect, useState } from 'react';
import { Copy } from '@/components/icons';
import type { Track } from '@shared/types';
import { plural } from '@/lib/format';
import { buildPassport, provenCountry } from '@/lib/passport';
import { preparePassport, prepareSong, type Pictures } from '@/lib/pictures';
import { pictureFilename } from '@/lib/postcard';
import { PASSPORT_STYLES, SONG_STYLES } from '@/lib/print/styles';
import { copyLink, musicLink } from '@/lib/share';
import { useFirstHeard } from '@/stores/firstHeard';
import { historyFull, useLibrary } from '@/stores/library';
import { usePictureStyle } from '@/stores/pictureStyle';
import { PicturePicker, tellShared } from './PicturePicker';
import { Button } from './ui';

/** Prepara al abrir, y otra vez si se reintenta. */
function usePrepared<Style extends string>(prepare: () => Promise<Pictures<Style>>, key: string) {
  const [attempt, setAttempt] = useState(0);
  const id = `${key}|${attempt}`;
  const [state, setState] = useState<{ id: string; pictures?: Pictures<Style> }>();
  useEffect(() => {
    let alive = true;
    prepare().then(
      (pictures) => alive && setState({ id, pictures }),
      () => alive && setState({ id }),
    );
    return () => {
      alive = false;
    };
    // `prepare` es nueva en cada dibujo; lo que cambia de verdad está en la clave.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const current = state?.id === id ? state : undefined;
  return { pictures: current?.pictures, failed: Boolean(current && !current.pictures), onRetry: () => setAttempt((n) => n + 1) };
}

/** Compartir una canción como imagen, en el estilo que se elija. */
export function ShareDialog({ track }: { track: Track }) {
  // Un país sin confirmar no se enciende ni se escribe.
  const countryCode = useLibrary((s) => provenCountry(track, s.artistCountry));
  const { song, format } = usePictureStyle();
  const prepared = usePrepared(() => prepareSong(track, countryCode), `${track.id}|${countryCode}`);
  return (
    <PicturePicker
      {...prepared}
      styles={SONG_STYLES}
      style={song}
      onStyle={(style) => usePictureStyle.setState({ song: style })}
      format={format}
      onFormat={(next) => usePictureStyle.setState({ format: next })}
      alt={`Imagen de «${track.title}», de ${track.artist}`}
      filename={(style, f) => pictureFilename(`${track.artist} ${track.title}`, style, f)}
      message={`${track.artist}, ${track.title}`}
      link={musicLink(track)}
      note={prepared.pictures?.covered === false && 'Sin carátula disponible: la funda la dibuja Atlas.'}
    >
      <Button size="lg" className="flex-auto whitespace-nowrap" icon={<Copy size={16} />} onClick={() => void copyLink(musicLink(track)).then(tellShared)}>
        Copiar enlace
      </Button>
    </PicturePicker>
  );
}

/** El pasaporte sonoro, en el estilo que se elija. */
export function PassportDialog() {
  // Los datos se toman al abrir: una canción que empieza a sonar no rehace la imagen que se está mirando.
  const [passport] = useState(() => {
    const { history, artistCountry } = useLibrary.getState();
    const { firsts, whole } = useFirstHeard.getState();
    return buildPassport({ history, artistCountry, firsts, clipped: historyFull(history) || whole === false });
  });
  const { passport: style, format } = usePictureStyle();
  const prepared = usePrepared(() => preparePassport(passport), 'passport');
  if (!passport.stops.length) return <p className="text-body text-ink-2">Escucha una canción durante 30 segundos para sellar tu primer país.</p>;
  return (
    <PicturePicker
      {...prepared}
      styles={PASSPORT_STYLES}
      style={style}
      onStyle={(next) => usePictureStyle.setState({ passport: next })}
      format={format}
      onFormat={(next) => usePictureStyle.setState({ format: next })}
      alt={`Tu pasaporte sonoro: ${passport.stops.length === 1 ? 'un país' : `${passport.stops.length} países`}`}
      filename={(name, f) => pictureFilename('atlas pasaporte', name, f)}
      message="Mi pasaporte sonoro en Atlas Sónico"
      note={passport.left > 0 && `${passport.left === 1 ? 'Queda fuera una escucha' : `Quedan fuera ${plural(passport.left, 'escucha', 'escuchas')}`} sin país confirmado.`}
    />
  );
}
