// Vigila el sistema de diseño: que los componentes usen los tokens y que los colores contrasten (menos de 1 s).
//
//   node .claude/scripts/tokens.mjs            avisa de cada valor suelto y sale con 1 si hay alguno
//   node .claude/scripts/tokens.mjs --tabla    además escribe el contraste de cada par
//
// Una excepción se justifica en la misma línea o en la anterior con un comentario que diga «óptico:», «funcional:»
// o «accesible:» y el motivo. Sin motivo no hay excepción.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const ui = join(root, 'src/renderer/src');
const tokens = readFileSync(join(ui, 'tokens.css'), 'utf8');

const files = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(tsx|css)$/.test(f) && !/\.generated\./.test(f) && f !== 'tokens.css');
/** Aquí el color es dibujo (logotipos, fundas de respaldo, el planeta), no interfaz. */
const PAINT = new Set(['components/globe/globe.css', 'components/ui.tsx', 'components/Chrome.tsx', 'components/access.css', 'components/Record.tsx']);

const RULES = [
  { what: 'tamaño de texto suelto: usa text-micro … text-hero', in: 'tsx', find: /\btext-\[[0-9.]+(px|rem)\]/ },
  { what: 'tamaño de texto suelto: usa var(--text-…)', in: 'css', find: /font-size:\s*[0-9.]+px/ },
  { what: 'radio suelto: usa rounded-sm … rounded-3xl', in: 'tsx', find: /\brounded(-[trbl]{1,2})?-\[[0-9.]+px\]/ },
  { what: 'radio suelto: usa var(--radius-…)', in: 'css', find: /border-radius:[^;]*\b([4-9]|[1-9][0-9]+)px/ },
  { what: 'duración suelta: usa var(--fast), --base, --slow o --travel', in: 'css', find: /(transition|animation)(-duration)?:[^;]*?(?<![\w.-])(0?\.[1-4][0-9]*s|[1-4][0-9]{2}ms)\b/ },
  { what: 'curva suelta: usa var(--ease)', in: 'css', find: /transition[^;]*cubic-bezier/ },
  { what: 'color suelto: define un token en los dos temas', in: 'tsx', paint: true, find: /(?<![&\w/])#[0-9a-fA-F]{6}\b/ },
];
const EXCUSE = /(óptico|funcional|accesible): \S/;

const problems = [];
for (const file of files) {
  const lines = readFileSync(join(ui, file), 'utf8').split('\n');
  for (const rule of RULES) {
    if (!file.endsWith(rule.in) || (rule.paint && PAINT.has(file))) continue;
    lines.forEach((line, i) => {
      const hit = rule.find.exec(line);
      if (hit && !EXCUSE.test(line) && !EXCUSE.test(lines[i - 1] ?? '')) problems.push(`${relative(root, join(ui, file))}:${i + 1}  ${hit[0].trim().slice(0, 60)}  → ${rule.what}`);
    });
  }
}

// ── Colores ───────────────────────────────────────────────────────────────────────────────────────────────────

const block = (start) => {
  const from = tokens.indexOf('{', tokens.indexOf(start)) + 1;
  return Object.fromEntries([...tokens.slice(from, tokens.indexOf('}', from)).matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const dark = block(':root {');
const light = block(":root[data-theme='light']");
const auto = block(':root:not([data-theme])');
for (const name of new Set([...Object.keys(light), ...Object.keys(auto)])) if (light[name] !== auto[name]) problems.push(`tokens.css  --${name} difiere entre el claro elegido (${light[name]}) y el del sistema (${auto[name]})`);

const channel = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
/** WCAG 1.4.3: 4,5:1 para texto. */
const PAIRS = [
  ...['ink', 'ink-2', 'ink-3', 'accent-text', 'danger', 'ok', 'warn'].flatMap((text) => ['paper', 'surface', 'sunken'].map((ground) => [text, ground])),
  ['cta-ink', 'cta'], ['accent-ink', 'accent'], ['accent-ink', 'accent-strong'],
];
const table = [];
for (const [label, own] of [['oscuro', {}], ['claro', light]]) {
  const theme = { ...dark, ...own };
  for (const [text, ground] of PAIRS) {
    const ratio = contrast(theme[text], theme[ground]);
    table.push(`${label}  ${text} sobre ${ground}: ${ratio.toFixed(2)}`);
    if (ratio < 4.5) problems.push(`tokens.css  ${text} sobre ${ground} en ${label}: ${ratio.toFixed(2)}:1, y hacen falta 4,5:1`);
  }
}
for (const [, name, size] of tokens.matchAll(/--text-([\w]+): ([0-9.]+)px/g)) if (Number(size) < 12) problems.push(`tokens.css  --text-${name} mide ${size}px; el mínimo es 12`);

if (process.argv.includes('--tabla')) console.log(table.join('\n'));
if (problems.length) console.log(problems.join('\n'));
console.log(problems.length ? `\n✗ tokens: ${problems.length} desviaciones` : `✓ tokens: ${files.length} archivos y ${table.length} pares de color`);
process.exitCode = problems.length ? 1 : 0;
