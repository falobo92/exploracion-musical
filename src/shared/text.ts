/** Normaliza para comparar: sin tildes, minúsculas, espacios simples. */
export function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokens(value: string): string[] {
  // Cualquier alfabeto: «Сплин» o «椎名林檎» también tienen palabras.
  return normalize(value)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1);
}

/** Proporción de tokens de `a` presentes en `b` (0..1). */
export function overlap(a: string, b: string): number {
  const ta = tokens(a);
  if (ta.length === 0) return 0;
  const tb = new Set(tokens(b));
  return ta.filter((t) => tb.has(t)).length / ta.length;
}

/** Clave estable para pistas sin vídeo resuelto. */
export function trackKey(artist: string, title: string): string {
  return `q:${normalize(artist)}::${normalize(title)}`.replace(/\s+/g, '-');
}

const NOISE = /\s*[([](official|oficial|video|vídeo|videoclip|audio|lyric|lyrics|letra|hd|hq|4k|remaster(ed)?|visuali[sz]er|music video)[^)\]]*[)\]]/gi;

/** Separa "Artista - Título (Official Video)" cuando YouTube no da el artista por separado. */
export function splitArtistTitle(raw: string): { artist?: string; title: string } {
  const cleaned = raw.replace(NOISE, '').replace(/\s{2,}/g, ' ').trim();
  const match = cleaned.match(/^(.{1,80}?)\s+[-–—|]\s+(.+)$/);
  if (match) return { artist: match[1].trim(), title: match[2].trim() };
  return { title: cleaned };
}

export function cleanTitle(raw: string): string {
  return raw.replace(NOISE, '').replace(/\s{2,}/g, ' ').trim();
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '';
  const s = Math.floor(seconds % 60);
  const m = Math.floor(seconds / 60) % 60;
  const h = Math.floor(seconds / 3600);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

export function shuffle<T>(items: T[], random: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Convierte textos de visitas de YouTube / YouTube Music a número:
 * "1.234.567 views", "1,2 M de visualizaciones", "3,4 mil vistas", "2.1B views",
 * "1,5 mil M", "8,7 млн просмотров", "No views" / "Sin vistas" (→ 0).
 * Con sufijo (K, M, B, mil, mill., mil M…) el separador es decimal; sin sufijo es de miles.
 */
export function parseViewCount(raw: string | undefined | null): number | undefined {
  if (!raw) return undefined;
  const text = raw.toLowerCase().replace(/[    ]/g, ' ').trim();
  const match = text.match(/\d(?:[\d.,\s]*\d)?/);
  if (!match) {
    return /\b(no|sin|0)\b.*(view|vista|visualiz|reproduc|play|просмотр)|^(no|sin)\s/.test(text) ? 0 : undefined;
  }
  const rest = text.slice((match.index ?? 0) + match[0].length).trim();
  const L = '(?![a-zа-яё])';
  let mult = 1;
  if (new RegExp(`^(?:mil\\s*m${L}|mil\\s+mill|b${L}|bn${L}|bil${L}|mld${L}|mrd${L}|млрд)`).test(rest)) mult = 1e9;
  else if (new RegExp(`^(?:m${L}|mm${L}|mill|mln${L}|mio${L}|млн)`).test(rest)) mult = 1e6;
  else if (new RegExp(`^(?:k${L}|mil${L}|тыс|к${L})`).test(rest)) mult = 1e3;

  const digits = match[0].replace(/\s+/g, '');
  let value: number;
  if (mult === 1) {
    value = Number(digits.replace(/[.,]/g, ''));
  } else {
    const normalized = digits.replace(/,/g, '.');
    const parts = normalized.split('.');
    // Varios puntos => miles ("1.234 M" improbable); un único separador => decimal.
    value = parts.length > 2 ? Number(parts.join('')) : Number(normalized);
  }
  if (!Number.isFinite(value)) return undefined;
  return Math.round(value * mult);
}
