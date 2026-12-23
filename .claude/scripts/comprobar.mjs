// El control de calidad: tipos, sistema de diseño y todas las pruebas, a la vez (unos 10 s).
//
//   node .claude/scripts/comprobar.mjs            tipos + pruebas
//   node .claude/scripts/comprobar.mjs --tipos    solo los tipos (1 s)
//   node .claude/scripts/comprobar.mjs --todo     además compila la web y el escritorio, en una carpeta temporal
//
// Sale con 0 si todo pasa y con 1 si algo falla. Solo escribe lo que hace falta leer.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '../..');
/** Lo que recuerdan los hooks, fuera del proyecto. */
export const memory = join(tmpdir(), `atlas-claude-${process.getuid?.() ?? 'x'}`);
export const lastPass = join(memory, 'ultima-completa.json');
const bin = (path) => join(root, 'node_modules', path);
// eslint-disable-next-line no-control-regex
const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, '');

function run(name, args, timeout = 100_000) {
  return new Promise((done) => {
    const start = Date.now();
    const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }, timeout, killSignal: 'SIGKILL' });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', (error) => done({ name, ok: false, output: String(error), ms: Date.now() - start }));
    child.on('close', (code, signal) => done({ name, ok: code === 0, output: plain(signal ? `${output}\nDetenido por tardar más de ${timeout / 1000} s.` : output), ms: Date.now() - start }));
  });
}

export async function types() {
  const results = await Promise.all(['node', 'web', 'server'].map((part) => run('tipos', [bin('typescript/lib/tsc.js'), '--noEmit', '--pretty', 'false', '-p', `tsconfig.${part}.json`])));
  const failed = results.filter((r) => !r.ok);
  // El código compartido se revisa en los tres proyectos: cada error se cuenta una vez.
  const lines = [...new Set(failed.flatMap((r) => r.output.split('\n').filter((line) => line.trim())))];
  return { name: 'tipos', ok: !failed.length, ms: Math.max(...results.map((r) => r.ms)), output: lines.join('\n') };
}

export async function tests() {
  // Con más de 8 procesos ya no va más rápido y el equipo se resiente.
  const result = await run('pruebas', [bin('vitest/vitest.mjs'), 'run', '--maxWorkers', '8', '--reporter=dot']);
  const count = result.output.match(/^\s*Tests\s+(.+)$/m)?.[1].trim();
  if (result.ok) return { ...result, output: '', count };
  const from = result.output.search(/Failed (Tests|Suites)|^\s*FAIL /m);
  return { ...result, count, output: (from >= 0 ? result.output.slice(from) : result.output.slice(-4000)).trim() };
}

/** Valores visuales fuera de los tokens y pares de color que no contrastan. */
const design = () => run('sistema de diseño', [join(root, '.claude/scripts/tokens.mjs')]);

async function builds() {
  const out = mkdtempSync(join(tmpdir(), 'atlas-comprobar-'));
  try {
    // Una tras otra: Vite no deja compilar dos veces a la vez el mismo proyecto.
    const web = await run('compilar la web', [bin('vite/bin/vite.js'), 'build', '--config', 'vite.web.config.ts', '--outDir', join(out, 'web'), '--emptyOutDir', '--logLevel', 'warn']);
    const desktop = await run('compilar el escritorio', [bin('electron-vite/bin/electron-vite.js'), 'build', '--outDir', join(out, 'escritorio'), '--logLevel', 'warn']);
    return [web, desktop];
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

export const brief = (r, limit = 5000) => `${r.ok ? '✓' : '✗'} ${r.name}${r.count ? ` (${r.count})` : ''} · ${(r.ms / 1000).toFixed(1)} s${r.ok ? '' : `\n${r.output.length > limit ? `${r.output.slice(0, limit)}\n… (recortado)` : r.output}`}`;

if (process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => !['--tipos', '--todo'].includes(arg));
  if (unknown.length) {
    console.error(`No conozco ${unknown.join(', ')}. Opciones: --tipos, --todo.`);
    process.exit(1);
  }
  const startedAt = Date.now();
  const jobs = [types(), design()];
  if (!args.includes('--tipos')) jobs.push(tests());
  const results = await Promise.all(jobs);
  // Con esto el cierre del turno no repite una batería que ya pasó sobre los mismos archivos.
  if (results.length === 3 && results.every((r) => r.ok)) {
    mkdirSync(memory, { recursive: true, mode: 0o700 });
    writeFileSync(lastPass, JSON.stringify({ root, startedAt }));
  }
  if (args.includes('--todo')) results.push(...await builds());
  for (const result of results) console.log(brief(result));
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
}
