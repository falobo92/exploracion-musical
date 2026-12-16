/**
 * Saca el valor de «sp_dc» de lo que pegues: solo el valor, «sp_dc=…», la cabecera Cookie
 * entera, una fila copiada de las herramientas del navegador o el JSON de una extensión.
 */
export function extractSpDc(raw: string): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  try {
    const data = JSON.parse(text) as unknown;
    const list = Array.isArray(data) ? data : [data];
    for (const item of list) {
      const c = item as { name?: unknown; value?: unknown };
      if (c && c.name === 'sp_dc' && typeof c.value === 'string') return extractSpDc(c.value);
    }
  } catch {
    // no es JSON
  }
  const named = text.match(/sp_dc["'\s]*[:=\t]\s*["']?([A-Za-z0-9_-]{60,1000})/);
  if (named) return named[1];
  // Fila de la tabla de cookies («sp_dc<TAB>AQ…<TAB>.spotify.com…») o el valor solo: el trozo largo.
  const long = text
    .split(/[\s;,"'=]+/)
    .filter((part) => /^[A-Za-z0-9_-]{60,1000}$/.test(part))
    .sort((a, b) => b.length - a.length)[0];
  return long ?? null;
}
