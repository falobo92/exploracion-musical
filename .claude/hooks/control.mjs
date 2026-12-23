// Hooks de Claude Code. Con «anotar» (PostToolUse) recuerda qué archivos de código cambió la sesión; con
// «cerrar» (Stop) pasa tipos y pruebas antes de dar el turno por terminado. Sin cambios de código no hace nada.
// Lo recordado vive en la carpeta temporal del sistema, no en el proyecto.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { brief, lastPass, memory as dir, root, tests, types } from '../scripts/comprobar.mjs';

/** Lo que revisan los tipos o las pruebas. Documentos, estilos y configuración de Claude no pasan por aquí. */
const CODE = /^(?:(?:src|server|tests)\/.+\.(?:ts|tsx|mts|json|txt)|(?:package|package-lock|tsconfig[\w.]*)\.json|[\w.]+\.config\.ts)$/;

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
const session = String(input.session_id ?? 'sin-sesion').replace(/[^\w-]/g, '');
const file = join(dir, `${session}.json`);
const load = () => {
  try {
    return { files: [], ...JSON.parse(readFileSync(file, 'utf8')) };
  } catch {
    return { files: [] };
  }
};
const save = (state) => {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(state));
};

function note() {
  const touched = [input.tool_input?.file_path, input.tool_input?.notebook_path, ...(input.tool_response?.bashEditDiff?.changedFiles ?? [])]
    .filter((path) => typeof path === 'string')
    .map((path) => relative(root, isAbsolute(path) ? path : resolve(input.cwd ?? root, path)).replaceAll('\\', '/'))
    .filter((path) => CODE.test(path));
  if (!touched.length) return;
  const state = load();
  const files = [...new Set([...state.files, ...touched])];
  if (files.length !== state.files.length) save({ ...state, files });
}

/** ¿Alguien pasó ya la batería completa, con todo en verde, después del último cambio de esta sesión? */
function alreadyPassed(files) {
  try {
    const last = JSON.parse(readFileSync(lastPass, 'utf8'));
    return last.root === root && files.every((path) => Math.max(statSync(join(root, path)).mtimeMs, statSync(join(root, path)).ctimeMs) < last.startedAt);
  } catch {
    return false;
  }
}

async function close() {
  const state = load();
  if (!state.files.length) return;
  // Un subagente sigue escribiendo: se revisa cuando termine.
  if (input.background_tasks?.some((task) => task.type === 'subagent' && task.status === 'running')) return;

  const hash = createHash('sha256');
  for (const path of [...state.files].sort()) hash.update(path).update(existsSync(join(root, path)) ? readFileSync(join(root, path)) : 'borrado');
  const now = hash.digest('hex');
  if (state.passed === now) return;
  if (alreadyPassed(state.files)) {
    save({ files: state.files, passed: now });
    return;
  }

  const results = await Promise.all([types(), tests()]);
  const failed = results.filter((r) => !r.ok);
  if (!failed.length) {
    save({ files: state.files, passed: now });
    return;
  }
  const tries = (state.tries ?? 0) + 1;
  const mine = state.files.some((path) => failed.some((r) => r.output.includes(path)));
  // Dos vueltas como mucho; una si nada apunta a lo que cambió esta sesión. Después decide la persona.
  if (tries > (mine ? 2 : 1)) {
    save({ ...state, tries: 0 });
    console.log(JSON.stringify({ systemMessage: `Control de calidad: sigue fallando ${failed.map((r) => r.name).join(' y ')}. Detalle: node .claude/scripts/comprobar.mjs` }));
    return;
  }
  save({ ...state, tries });
  console.log(JSON.stringify({
    decision: 'block',
    reason: [
      'Control de calidad: algo no pasa.',
      ...failed.map((r) => brief(r, 3500)),
      mine
        ? 'Corrige la causa, no la prueba. Si el fallo ya estaba o no puedes resolverlo, dilo en la respuesta con el error exacto.'
        : 'Ningún fallo nombra los archivos que cambiaste. Puede ser un efecto de tu cambio o de otra herramienta que edita el proyecto a la vez: averígualo y, si no es tuyo, no lo arregles; cuéntalo en la respuesta.',
    ].join('\n\n'),
  }));
}

if (process.argv[2] === 'anotar') note();
else if (process.argv[2] === 'cerrar') await close();
