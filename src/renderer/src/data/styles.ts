/** Estilos para filtrar: etiqueta en español, término de búsqueda y etiquetas de MusicBrainz. */
export interface StyleOption {
  label: string;
  query: string;
  tags: string[];
}

const st = (label: string, query: string, tags: string[]): StyleOption => ({ label, query, tags });

export const STYLES: StyleOption[] = [
  st('Afrobeat', 'afrobeat', ['afrobeat']),
  st('Ambient', 'ambient', ['ambient']),
  st('Blues', 'blues', ['blues']),
  st('Bossa nova', 'bossa nova', ['bossa nova']),
  st('Cumbia', 'cumbia', ['cumbia']),
  st('Dance / club', 'club', ['dance', 'house']),
  st('Disco', 'disco', ['disco']),
  st('Dub', 'dub', ['dub']),
  st('Electrónica', 'electrónica', ['electronic']),
  st('Experimental', 'experimental', ['experimental']),
  st('Flamenco', 'flamenco', ['flamenco']),
  st('Folk', 'folk', ['folk']),
  st('Funk', 'funk', ['funk']),
  st('Garage / psych', 'garage psych', ['garage rock', 'psychedelic rock']),
  st('Gospel / espiritual', 'gospel', ['gospel']),
  st('Hip hop', 'hip hop', ['hip hop']),
  st('House', 'house', ['house']),
  st('Indie', 'indie', ['indie']),
  st('Industrial / EBM', 'industrial ebm', ['industrial', 'ebm']),
  st('Jazz', 'jazz', ['jazz']),
  st('Metal', 'metal', ['metal']),
  st('Minimal / techno', 'techno', ['techno']),
  st('Música clásica', 'música clásica', ['classical']),
  st('Música tradicional', 'música tradicional', ['folk', 'traditional']),
  st('New wave', 'new wave', ['new wave']),
  st('Noise', 'noise', ['noise']),
  st('Pop', 'pop', ['pop']),
  st('Post-punk', 'post punk', ['post-punk']),
  st('Psicodelia', 'psicodelia', ['psychedelic']),
  st('Punk', 'punk', ['punk']),
  st('R&B / soul', 'soul', ['soul', 'rhythm and blues']),
  st('Rap', 'rap', ['rap', 'hip hop']),
  st('Reggae', 'reggae', ['reggae']),
  st('Reggaetón / dembow', 'reggaeton', ['reggaeton']),
  st('Rock', 'rock', ['rock']),
  st('Rock progresivo', 'rock progresivo', ['progressive rock']),
  st('Salsa', 'salsa', ['salsa']),
  st('Shoegaze / dream pop', 'shoegaze', ['shoegaze', 'dream pop']),
  st('Ska', 'ska', ['ska']),
  st('Synth / darkwave', 'synthwave darkwave', ['synthpop', 'darkwave']),
  st('Tango', 'tango', ['tango']),
  st('Trap', 'trap', ['trap']),
];

export const DECADES = ['1950', '1960', '1970', '1980', '1990', '2000', '2010', '2020'];

export interface MoodOption {
  id: string;
  label: string;
  /** Palabras que se añaden a la búsqueda. */
  words: string;
}

export const MOODS: MoodOption[] = [
  { id: 'calma', label: 'Calma', words: 'tranquilo chill' },
  { id: 'baile', label: 'Para bailar', words: 'bailable' },
  { id: 'intenso', label: 'Intenso', words: 'intenso enérgico' },
  { id: 'oscuro', label: 'Oscuro', words: 'oscuro dark' },
  { id: 'raro', label: 'Muy raro', words: 'raro obscure' },
  { id: 'nocturno', label: 'Nocturno', words: 'nocturno night' },
];

export function styleByLabel(label?: string): StyleOption | undefined {
  return label ? STYLES.find((s) => s.label === label) : undefined;
}
