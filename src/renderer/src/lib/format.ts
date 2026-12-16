/** «12 mil», «1,2 M», «3,4 mil M»: reproducciones en el formato de aquí. */
export function formatViews(views?: number): string {
  if (views === undefined || !Number.isFinite(views)) return '';
  if (views < 1000) return `${views}`;
  if (views < 1_000_000) return `${Math.round(views / 1000)} mil`;
  if (views < 1_000_000_000) return `${(views / 1_000_000).toFixed(views < 10_000_000 ? 1 : 0).replace('.', ',').replace(/,0$/, '')} M`;
  return `${(views / 1_000_000_000).toFixed(1).replace('.', ',').replace(/,0$/, '')} mil M`;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
