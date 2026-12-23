import { listenTo, openPlaceId } from '@/lib/go';
import { stylesOf } from '@/lib/tuner';
import { placeById } from '@/lib/worldGeometry';

/** Qué más suena en el lugar de una canción: sus estilos, y la puerta a su página. */
export function FromHere({ place: id, title, onLeave }: { place?: string; title: string; onLeave?: () => void }) {
  const place = placeById(id);
  if (!place) return null;
  const styles = stylesOf(place);
  return (
    <section>
      <h3 className={title}>De {place.name}</h3>
      {styles.length > 0 && (
        <div className="flex flex-wrap gap-x-5">
          {styles.map((s) => <button key={s} type="button" className="min-h-9 text-left text-lead text-ink hover:text-ink max-md:min-h-11" onClick={() => void listenTo(place.id, s)}>{s}</button>)}
        </div>
      )}
      <button type="button" className="link mt-1 min-h-8 text-label text-ink-2 hover:text-ink max-md:min-h-11" onClick={() => { onLeave?.(); openPlaceId(place.id); }}>Abrir la página de {place.name}</button>
    </section>
  );
}
