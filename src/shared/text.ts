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
  return normalize(value)
    .split(/[^a-z0-9]+/)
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

const NOISE = /\s*[([](official|oficial|video|vídeo|videoclip|audio|lyric|lyrics|letra|hd|hq|4k|remaster(ed)?|visualizer|music video)[^)\]]*[)\]]/gi;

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
