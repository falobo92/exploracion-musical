/** «Tema - En vivo en…» se lee mejor en dos niveles: el nombre y sus señas. */
export function splitTitle(title: string): [string, string] {
  if (title.length <= 40) return [title, ''];
  const cuts = [' - ', ' – ', ' (', ' [', ' / ', ': ', ' | '].map((mark) => title.indexOf(mark)).filter((at) => at >= 3);
  if (!cuts.length) return [title, ''];
  const at = Math.min(...cuts);
  const rest = title.slice(at).replace(/^[\s\-–/:|]+/, '').replace(/^[([](.*)[)\]]$/, '$1');
  return [title.slice(0, at).trim(), rest.trim()];
}
