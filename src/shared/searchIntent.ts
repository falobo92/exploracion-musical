import { normalize } from './text';

export interface Years {
  from: number;
  to: number;
}

export function inYears(year: string | undefined, range: Years): boolean {
  const n = Number(year?.match(/^\d{4}\b/)?.[0]);
  return n >= range.from && n <= range.to;
}

export const yearLabel = ({ from, to }: Years) => from === to ? String(from) : `${from}–${to}`;

/** Fechas explícitas. Una década («años 2000», «1990s») sigue siendo una década. */
function dates(text: string, now: number): Years | undefined {
  const range = text.match(/\b((?:19|20)\d{2})\s*(?:[-–—/]|al?|hasta|y|to|and)\s*((?:19|20)\d{2})\b/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return { from: Math.min(a, b), to: Math.max(a, b) };
  }
  const since = text.match(/\b(?:desde|since) (?:el (?:ano )?)?((?:19|20)\d{2})\b/);
  if (since && Number(since[1]) <= now) return { from: Number(since[1]), to: now };
  if (/\b(este ano|this year)\b/.test(text)) return { from: now, to: now };
  const single = text.match(/\b(?:19|20)\d{2}\b(?!['’]s)/);
  if (!single || /(?:anos|decada de(?: los)?|los) $/.test(text.slice(0, single.index))) return;
  const year = Number(single[0]);
  return { from: year, to: year };
}

/** El año de publicación no es el año en que se formó la banda ni el nacimiento de un solista. */
export function searchIntent(input: string, now = new Date().getFullYear()) {
  const text = normalize(input);
  const years = dates(text, now);
  const emerging = /\b(emergentes?|emerging|revelacion|debutantes?|nuev[oa]s? (?:bandas?|grupos?|artistas?|proyectos?)|(?:bandas?|grupos?|artistas?) nuev[oa]s?)\b/.test(text);
  const bands = /\b(bandas?(?! sonoras?| sinaloenses?)|grupos?|bands?)\b/.test(text);
  const formation = /\b(formad[ao]s?|fundad[ao]s?|formed|founded)\b/.test(text);
  // «formadas en los 80»: sin años escritos, la década (que se detecta aparte) es la de formación.
  return { released: formation ? undefined : years, formed: formation ? years : undefined, formation, emerging, bands };
}

/** En la escena emergente admitimos los cinco años previos al período de referencia. */
export function emergingYears(period?: Years): Years {
  const current = new Date().getFullYear();
  return { from: (period?.from ?? current) - 5, to: period?.to ?? current };
}
