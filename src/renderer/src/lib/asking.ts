import { normalize } from '@shared/text';

/** Lo que de verdad se nombra: lo que sigue a estas palabras es la búsqueda. */
const THING = '(?:musica|music|musiquita|canciones|cancion|temas?|temazos|songs?|tracks|algo|bandas?|grupos|artistas|cantantes|playlists?|listas?|sonidos|bands|artists|something|some|stuff|discos|albumes)';
const WANT = [
  // Solo pueden ser una orden: llevan a quién va dirigida o piden buscar.
  '(?:me\\s+)?(?:puedes|podrias|podes|puede|podria|quieres)\\s+(?:(?:buscar|poner|recomendar|mostrar|encontrar|sugerir|hacer|dar|tocar|armar|pasar)(?:me|nos)?)',
  '(?:busc|muestr|mostr|recomiend|recomend|sugier|suger|arma|haz|pon|pas|mand|ensen|encuentr|encontr|consig|toc|reproduc|dame)[a-z]{0,4}(?:me|nos)(?:\\s+(?:lo|la|los|las))?',
  '(?:busca|busco|buscar|buscando|recomienda|recomendar|sugiere|encuentra|reproduce)',
  '(?:(?:estoy|ando|estaba|estamos)\\s+(?:buscando|con ganas de|necesitando))',
  '(?:me\\s+gustaria|quiero|quisiera|queremos|quisieramos|necesito|deseo|tengo ganas de)\\s+(?:escuchar|oir|descubrir|conocer|encontrar|poner|ver|saber de|que me (?:recomiendes|muestres|pongas|busques))',
  '(?:can|could)\\s+you\\s+(?:please\\s+)?(?:play|find|show|recommend|give)(?:\\s+me)?',
  '(?:find|show|give|play|recommend|get)\\s+(?:me|us)',
  "(?:i\\s*(?:'?m| am)\\s+)?looking\\s+for",
  "i(?:'d| would)?\\s+(?:want|need|like|love)(?:\\s+to\\s+(?:hear|listen\\s+to|discover|find))?",
].join('|');
/** Verbos que también empiezan títulos («Quiero más», «Toca Madera»): solo si detrás viene música. */
const MAYBE = `(?:quiero|quisiera|queremos|necesito|deseo|dame|pon|poner|toca|tocar|escuchar|oir|hay|tienes|tenes|conoces|sabes de|muestra|me gustan?|me encantan?|me interesan?|play|find|any|need|want)(?=\\s+(?:(?:un|una|unos|unas|la|las|los|mas|otra|mucha|buena|a|some|any)\\s+)*${THING}(?![a-z0-9]))`;
const COURTESY = '(?:oye|hola|hey|eh|por favor|porfa(?:vor)?|porfis|please|atlas|che|bueno|a ver)';
const LEAD = new RegExp(`^[\\s¿¡]*(?:${COURTESY}[\\s,]+)*(?:(?:${WANT}|${MAYBE})(?![a-z0-9])[\\s,:]*)+(?:(?:una?s?\\s+)?(?:lista|playlist|seleccion|mezcla|mix)\\s+(?:de|con|of|with)\\s+)?(?:(?:algo|un poco|some|something|any)\\s+(?:de\\s+|of\\s+)?(?=[a-z]))?`);
const TAIL = new RegExp(`[\\s,]+${COURTESY}[\\s?!.]*$`);

/** El trozo de la frase que solo es la forma de pedirlo: «busca», «me puedes poner algo de…», «por favor». */
export function askOf(norm: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  const lead = LEAD.exec(norm);
  const tail = TAIL.exec(norm);
  if (lead?.[0].trim()) spans.push([0, lead[0].length]);
  if (tail) spans.push([tail.index, norm.length]);
  // Si no queda nada, eso era lo buscado.
  const left = spans.reduce((out, [a, b]) => out.slice(0, a) + ' '.repeat(b - a) + out.slice(b), norm);
  return /[a-z0-9]{2}/.test(left) ? spans : [];
}

/** Distancia de escritura: letras cambiadas, de más, de menos o intercambiadas. */
export function typoDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, last[j] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = last;
    last = row;
  }
  return last[b.length];
}

const sound = (w: string) => w.replace(/qu(?=[ei])|k|c(?=[^eih]|$)/g, 'k').replace(/z|c(?=[ei])/g, 's').replace(/v/g, 'b').replace(/ll/g, 'y').replace(/(?<!c)h/g, '').replace(/(.)\1/g, '$1');

/**
 * La palabra conocida que casi seguro se quiso escribir. Solo si no hay dos candidatas igual de cerca, y
 * nunca con una palabra corta: «Sumo» o «Rosa» son nombres, no erratas.
 */
export function correctWord(word: string, known: ReadonlySet<string>): string | undefined {
  if (word.length < 5 || known.has(word)) return undefined;
  const max = word.length >= 9 ? 2 : 1;
  let best: string | undefined;
  let near = max + 1;
  let tied = false;
  for (const w of known) {
    if (w.length < 5 || w[0] !== word[0]) continue;
    const d = typoDistance(word, w, max);
    // En cinco letras, una distinta suele ser otra palabra («tengo», «tango»); si suena igual, es una errata («cueka»).
    if (word.length === 5 && sound(word) !== sound(w)) continue;
    if (d < near) { best = w; near = d; tied = false; }
    else if (best && d === near) tied = tied || !(best.startsWith(w) || w.startsWith(best));
  }
  return near <= max && !tied ? best : undefined;
}

export const wordsOf = (text: string): string[] => normalize(text).match(/[a-z0-9]+/g) ?? [];
