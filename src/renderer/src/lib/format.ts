import type { Audience } from '@shared/types';

/** «12 mil», «1,2 M», «3,4 mil M»: reproducciones en el formato de aquí. */
export function formatViews(views?: number): string {
  if (views === undefined || !Number.isFinite(views)) return '';
  if (views < 1000) return `${views}`;
  if (views < 1_000_000) return `${Math.round(views / 1000)} mil`;
  if (views < 1_000_000_000) return `${(views / 1_000_000).toFixed(views < 10_000_000 ? 1 : 0).replace('.', ',').replace(/,0$/, '')} M`;
  return `${(views / 1_000_000_000).toFixed(1).replace('.', ',').replace(/,0$/, '')} mil M`;
}

/** «70 mil oyentes al mes», «7 mil suscriptores»: el público del artista en YouTube Music. */
export const formatAudience = (a: Audience): string => `${formatViews(a.count)} ${a.kind === 'monthly' ? (a.count === 1 ? 'oyente al mes' : 'oyentes al mes') : a.count === 1 ? 'suscriptor' : 'suscriptores'}`;

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** «hace un momento», «hace 5 min», «hace 3 h», «hace 2 días». */
export function formatAgo(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'hace un momento';
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ayer' : `hace ${d} días`;
}

/** 1.284 · 12,9 mil · 1,2 M (tokens). */
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace('.', ',').replace(/,0$/, '')} mil`;
  return `${(n / 1_000_000).toFixed(1).replace('.', ',').replace(/,0$/, '')} M`;
}
