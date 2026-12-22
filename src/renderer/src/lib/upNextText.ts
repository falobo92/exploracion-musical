import type { Next } from './playback';
import { splitTitle } from './title';

/** Lo que va después, en palabras: lo mismo en la barra, en el panel y en el botón de siguiente. */
export function nextWords({ track, why }: Next): { lead: string; name: string; artist: string } {
  if (why === 'radio') return { lead: 'Sigue la radio', name: 'de YouTube Music', artist: '' };
  if (!track) return { lead: 'Es la última', name: '', artist: '' };
  const lead = why === 'repeat-one' ? 'Se repite' : why === 'repeat-all' ? 'Vuelve a la primera' : 'Sigue';
  return { lead, name: splitTitle(track.title)[0], artist: track.artist };
}

export function nextSentence(next: Next): string {
  const { lead, name, artist } = nextWords(next);
  if (next.why === 'radio') return `${lead} ${name}`;
  return name ? `${lead}: ${name}, ${artist}` : lead;
}
