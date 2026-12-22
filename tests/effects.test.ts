import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(tsx?|jsx?)$/.test(name) ? [path] : [];
  });

describe('efectos de React', () => {
  // En Chromium 156 (Electron 45) scrollIntoView/scrollTo/scrollBy devuelven una promesa. Si un efecto
  // la devuelve, React la toma por función de limpieza y la interfaz cae con «destroy is not a function».
  it('ningún efecto devuelve el resultado de un desplazamiento', () => {
    const offenders = files(join(import.meta.dirname, '../src/renderer/src')).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${file}:${i + 1}` }))
        .filter(({ line }) => /use(Layout)?Effect\(\(\) => [^{].*\.(scrollIntoView|scrollTo|scrollBy)\(/.test(line))
        .map(({ at }) => at),
    );
    expect(offenders).toEqual([]);
  });
});
