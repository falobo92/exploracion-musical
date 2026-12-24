import { randomUUID } from 'node:crypto';
import { CodexOutput } from './codexOutput';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, promises as fs, readdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shell } from 'electron';
import { encodeBridgeError } from '@shared/bridge';
import { SCENE_SYSTEM_PROMPT, SYSTEM_PROMPT, buildPicksPrompt, buildPrompt, schemaFor, type AiChoice, type AiJob, type AiResult, type AiTaskId } from '@shared/aiTasks';
import type { AiLimits, AiProviderId, AiProviderStatus, AiRunResult, AiStatus, AiUsage, CompatAiId } from '@shared/types';
import { isKeyId } from '@shared/aiApi';
import { keyProviders, runWithKey } from './aiKeys';
import { agyModelId, cliArgs, modelLabel, parseAgyModels, readableDetail, rejectedModel } from '@shared/aiModels';
import { RUN_TIMEOUT_MS, SCENE_TIMEOUT_MS, agyLimitsFromText, claudeLimits, claudeUsage, codexLimits, codexLimitsFromLog, codexUsage, geminiCliUsage } from '@shared/aiUsage';

/**
 * Tu IA con TU cuenta, sin claves ni variables de entorno.
 *
 * La app no habla con los servidores de Anthropic, OpenAI o Google por su cuenta: ejecuta en tu
 * equipo las herramientas oficiales de línea de comandos en las que tú iniciaste sesión
 *   · Claude  → Claude Code (`claude -p`, modo sin interfaz documentado)
 *   · ChatGPT → Codex CLI con «Sign in with ChatGPT» (`codex exec`)
 *   · Gemini  → Antigravity CLI con tu cuenta de Google (`agy -p`). Reemplazó a Gemini CLI, que
 *               dejó de aceptar cuentas personales en junio de 2026.
 * Nunca lee tus credenciales: pregunta el estado a la propia herramienta, el inicio de sesión
 * ocurre en el flujo oficial de cada servicio y las peticiones cuentan en los límites de tu plan.
 * Solo se les pide texto: sin herramientas, sin permisos de edición, en una carpeta temporal vacía.
 */

type CliId = Exclude<AiProviderId, 'ollama' | 'gateway' | 'geminiKey' | CompatAiId>;

interface CliSpec {
  bin: string;
  label: string;
  install: string;
}

const IS_WIN = process.platform === 'win32';

export const CLIS: Record<CliId, CliSpec> = {
  claude: { bin: 'claude', label: 'Claude', install: 'npm install -g @anthropic-ai/claude-code' },
  chatgpt: { bin: 'codex', label: 'ChatGPT', install: 'npm install -g @openai/codex' },
  // Instaladores oficiales de Antigravity CLI (no hay paquete de npm).
  gemini: {
    bin: 'agy',
    label: 'Gemini',
    install: IS_WIN ? 'irm https://antigravity.google/cli/install.ps1 | iex' : 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
  },
};
const RUN_TIMEOUT = RUN_TIMEOUT_MS;

/**
 * ¿Cabe relanzar Antigravity? Solo se repite ante un indicador o modelo que no conoce (nunca por una
 * salida vacía: sería pagar dos veces), y solo si queda margen. Con timeout nunca se reintenta.
 */
export function agyShouldRetry(elapsedMs: number, timedOut: boolean): boolean {
  return !timedOut && RUN_TIMEOUT - elapsedMs >= 30_000;
}

/* ───────────────────────── Encontrar los ejecutables ───────────────────────── */

/** Una app de escritorio (sobre todo en macOS) no hereda el PATH de tu terminal: se buscan las rutas típicas. */
function searchDirs(): string[] {
  const home = os.homedir();
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  const nvmDirs = (() => {
    try {
      return readdirSync(nvm).map((v) => path.join(nvm, v, 'bin'));
    } catch {
      return [];
    }
  })();
  if (IS_WIN) {
    const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
    dirs.push(
      path.join(appData, 'npm'),
      path.join(home, '.local', 'bin'),
      path.join(local, 'Programs', 'OpenAI', 'Codex', 'bin'),
      path.join(local, 'agy', 'bin'),
      path.join(local, 'Volta', 'bin'),
      path.join(home, 'scoop', 'shims'),
      path.join(home, '.bun', 'bin'),
    );
  } else {
    dirs.push(
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
      path.join(home, '.local', 'bin'),
      path.join(home, '.npm-global', 'bin'),
      path.join(home, '.volta', 'bin'),
      path.join(home, '.bun', 'bin'),
      path.join(home, '.claude', 'local'),
      ...nvmDirs.reverse(),
    );
  }
  return [...new Set(dirs)];
}

const resolved = new Map<string, string | null>();

function findBinary(name: string): string | null {
  if (resolved.has(name)) return resolved.get(name) ?? null;
  const names = IS_WIN ? [`${name}.exe`, `${name}.cmd`, `${name}.bat`] : [name];
  let found: string | null = null;
  for (const dir of searchDirs()) {
    for (const n of names) {
      const candidate = path.join(dir, n);
      if (existsSync(candidate)) {
        found = candidate;
        break;
      }
    }
    if (found) break;
  }
  resolved.set(name, found);
  return found;
}

interface Launch {
  file: string;
  prefix: string[];
  env?: NodeJS.ProcessEnv;
  /** Solo para shims .cmd que no se pudieron abrir de otra forma (argumentos fijos, el prompt va por stdin). */
  shell?: boolean;
}

/**
 * En Windows, npm instala `claude.cmd`, `codex.cmd`… y Node no puede ejecutar .cmd sin shell
 * (CVE-2024-27980). Para no pasar nada por una shell, se lee el shim y se ejecuta su script JS
 * con el Node que trae Electron.
 */
function launcherFor(bin: string): Launch {
  if (IS_WIN && /\.(cmd|bat)$/i.test(bin)) {
    try {
      const text = readFileSync(bin, 'utf8');
      const match = text.match(/"%~?dp0%?\\([^"]+?\.(?:js|mjs|cjs))"/i);
      if (match) {
        const script = path.join(path.dirname(bin), match[1]);
        if (existsSync(script)) return { file: process.execPath, prefix: [script], env: { ELECTRON_RUN_AS_NODE: '1' } };
      }
    } catch {
      // sigue con la shell
    }
    return { file: bin, prefix: [], shell: true };
  }
  return { file: bin, prefix: [] };
}

const quoteWin = (arg: string) => (/^[\w\-.:\\/=]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`);

interface RunResult {
  code: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
}

const running = new Map<string, ChildProcess>();
/** Tareas detenidas a propósito (no son errores). */
const cancelled = new Set<string>();
/**
 * Cancelaciones que llegaron antes de que existiera el proceso (mientras se prepara la carpeta,
 * se consultan los modelos o entre reintentos): el siguiente proceso de esa tarea ni arranca.
 */
const cancelRequested = new Set<string>();
const cancelledError = () => new Error(encodeBridgeError('UNKNOWN', 'cancelado'));

/** Entorno mínimo para tareas con búsqueda web: no hereda claves ni variables ajenas del equipo. */
const SCENE_ENV_KEYS = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM',
  'TMPDIR', 'TEMP', 'TMP',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR',
  'CODEX_HOME', 'CLAUDE_CONFIG_DIR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS',
  'SYSTEMROOT', 'WINDIR', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'PATHEXT',
  'DBUS_SESSION_BUS_ADDRESS',
] as const;

export function minimalSceneEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { NO_COLOR: '1', FORCE_COLOR: '0' };
  for (const key of SCENE_ENV_KEYS) {
    if (typeof base[key] === 'string') out[key] = base[key];
  }
  return out;
}

function run(
  bin: string,
  args: string[],
  options: { input?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; replaceEnv?: NodeJS.ProcessEnv; cwd?: string; key?: string; onStdout?: (chunk: string) => void } = {},
): Promise<RunResult> {
  if (options.key && cancelRequested.has(options.key)) return Promise.reject(cancelledError());
  const launch = launcherFor(bin);
  const finalArgs = [...launch.prefix, ...(launch.shell ? args.map(quoteWin) : args)];
  const env = options.replaceEnv
    ? { ...options.replaceEnv, ...launch.env, ...options.env, NO_COLOR: '1', FORCE_COLOR: '0' }
    : { ...process.env, ...launch.env, ...options.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  return new Promise((resolve, reject) => {
    const child = spawn(launch.shell ? quoteWin(launch.file) : launch.file, finalArgs, {
      cwd: options.cwd ?? os.tmpdir(),
      env,
      shell: launch.shell ?? false,
      windowsHide: true,
    });
    if (options.key) {
      running.get(options.key)?.kill();
      running.set(options.key, child);
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const clearTimers = () => {
      clearTimeout(timer);
      clearTimeout(killTimer);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      // Si el subproceso ignora SIGTERM, se fuerza su cierre tras 2 s.
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // el proceso ya terminó
        }
      }, 2000);
      killTimer.unref?.();
    }, options.timeoutMs ?? 15_000);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      stdout += d;
      options.onStdout?.(d);
    });
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', (error) => {
      clearTimers();
      reject(error);
    });
    child.on('close', (code) => {
      clearTimers();
      if (options.key && running.get(options.key) === child) running.delete(options.key);
      if (options.key && cancelled.has(options.key)) {
        cancelled.delete(options.key);
        reject(cancelledError());
        return;
      }
      resolve({ code, timedOut, stdout, stderr });
    });
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(options.input ?? '');
  });
}

/* ───────────────────────── Estado ───────────────────────── */

async function version(bin: string): Promise<string | undefined> {
  const out = await run(bin, ['--version'], { timeoutMs: 10_000 }).catch(() => null);
  return out ? `${out.stdout}\n${out.stderr}`.match(/\d+\.\d+\.\d+/)?.[0] : undefined;
}

function tryJson(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text.trim()) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/* Antigravity CLI no tiene «auth status»: la sesión vive en el llavero del sistema. */

/** Carpeta de Antigravity CLI: aparece la primera vez que lo abres. */
function agyHome(): string {
  return path.join(os.homedir(), '.gemini', 'antigravity-cli');
}

/** Lo último que se supo de la sesión al explorar (true: respondió; false: pidió iniciar sesión). */
let agySession: boolean | null = null;
let agyCatalog: { at: number; models: string[]; authError: boolean } | null = null;

const AUTH_RE = /\blog ?in\b|\/login|sign ?in|not logged|not authenticated|unauthenticated|unauthori[sz]ed|credential|oauth|\b401\b/i;

/**
 * ¿Hay sesión de Google? Es la única consulta que no abre nada: cualquier otra orden sin sesión inicia
 * su propio acceso en el navegador, y si ya estabas entrando el código de una página no vale en la otra.
 * `null`: una versión antigua que no sabe contestar.
 */
async function agySignedIn(bin: string): Promise<boolean | null> {
  // La sesión no caduca de un minuto a otro; que falte se vuelve a mirar siempre.
  if (agySeenAt && Date.now() - agySeenAt < 10 * 60_000) return true;
  const out = await run(bin, ['login', '--status'], { timeoutMs: 8000 }).catch(() => null);
  if (!out) return null;
  const text = `${out.stdout}\n${out.stderr}`;
  if (/not signed in|not logged in/i.test(text)) return false;
  if (out.code !== 0 || UNKNOWN_FLAG_RE.test(text)) return null;
  agySeenAt = Date.now();
  return true;
}
let agySeenAt = 0;

/** Modelos de tu cuenta según `agy models`; si responde, también confirma que hay sesión. */
async function agyModels(bin: string): Promise<{ models: string[]; authError: boolean }> {
  if (agyCatalog && Date.now() - agyCatalog.at < 10 * 60_000) return agyCatalog;
  const out = await run(bin, ['models'], { timeoutMs: 20_000 }).catch(() => null);
  const text = out ? `${out.stdout}\n${out.stderr}` : '';
  const models = parseAgyModels(text);
  const authError = !models.length && AUTH_RE.test(text);
  if (models.length) {
    // Evita volver a ejecutar `agy login --status` (~8 s) justo antes o después de listar modelos.
    agySession = true;
    agySeenAt = Date.now();
  } else if (authError) {
    agySession = false;
    agySeenAt = 0;
  }
  agyCatalog = { at: Date.now(), models, authError };
  return agyCatalog;
}

async function cliStatus(id: CliId): Promise<AiProviderStatus> {
  const spec = CLIS[id];
  const base: AiProviderStatus = { id, label: spec.label, installed: false, signedIn: false, install: spec.install };
  const bin = findBinary(spec.bin);
  if (!bin) {
    if (id === 'gemini' && findBinary('gemini')) {
      return { ...base, error: 'Google cerró Gemini CLI para cuentas personales. Su reemplazo es Antigravity CLI' };
    }
    return base;
  }
  const status: AiProviderStatus = { ...base, installed: true, signedIn: null, version: await version(bin) };
  try {
    if (id === 'claude') {
      // Sin sesión: {"loggedIn":false,…} y código 1.
      const out = await run(bin, ['auth', 'status'], { timeoutMs: 15_000 });
      const data = tryJson(out.stdout);
      if (data) {
        status.signedIn = data.loggedIn === true;
        const plan = typeof data.subscriptionType === 'string' ? data.subscriptionType : undefined;
        const method = typeof data.authMethod === 'string' ? data.authMethod : undefined;
        status.account = plan ? `Plan ${plan}` : method && method !== 'none' && !/claude/i.test(method) ? 'Clave o token propio' : undefined;
      }
    } else if (id === 'chatgpt') {
      // Imprime por stderr: «Logged in using ChatGPT» / «Not logged in».
      const out = await run(bin, ['login', 'status'], { timeoutMs: 15_000 });
      const text = `${out.stdout}\n${out.stderr}`;
      if (/logged in using chatgpt/i.test(text)) {
        status.signedIn = true;
        status.account = 'Cuenta de ChatGPT';
      } else if (/api key/i.test(text) && out.code === 0) {
        status.signedIn = true;
        status.account = 'Clave de API (no tu plan de ChatGPT)';
      } else {
        status.signedIn = false;
      }
      status.models = codexCatalog();
    } else if (!existsSync(agyHome()) || (await agySignedIn(bin)) === false) {
      status.signedIn = false;
    } else if (agySession === false && !agySeenAt) {
      status.signedIn = false;
    } else {
      const { models, authError } = await agyModels(bin);
      status.models = models;
      status.signedIn = models.length ? true : authError ? false : agySession;
      if (status.signedIn !== false) status.account = 'Cuenta de Google';
    }
  } catch (error) {
    status.error = error instanceof Error ? error.message : String(error);
  }
  return status;
}

let cache: { at: number; value: AiStatus } | null = null;

export async function aiStatus(ollama: () => Promise<AiProviderStatus>, fresh = false): Promise<AiStatus> {
  // Las claves no se guardan aquí: al pegar o quitar una, se ve al momento.
  const keys = keyProviders();
  const local = !fresh && cache && Date.now() - cache.at < 20_000
    ? cache.value.providers
    : await Promise.all([cliStatus('claude'), cliStatus('chatgpt'), cliStatus('gemini'), ollama()]);
  if (local !== cache?.value.providers) cache = { at: Date.now(), value: { providers: local } };
  return { providers: [...local, ...(await keys)] };
}

/* ───────────────────────── Inicio de sesión ───────────────────────── */

/** Abre una terminal visible con el comando de inicio de sesión (para las CLIs que lo necesitan). */
function openTerminal(bin: string, args: string[]): void {
  if (IS_WIN) {
    const command = `/d /s /c start "Atlas Sonico" cmd.exe /k ""${bin}" ${args.join(' ')}"`;
    spawn('cmd.exe', [command], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).unref();
    return;
  }
  if (process.platform === 'darwin') {
    const line = [bin, ...args].map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ');
    const script = line.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    spawn('osascript', ['-e', `tell application "Terminal" to do script "${script}"`, '-e', 'tell application "Terminal" to activate'], {
      detached: true,
      stdio: 'ignore',
    }).unref();
    return;
  }
  const terminals: Array<[string, string[]]> = [
    ['x-terminal-emulator', ['-e', bin, ...args]],
    ['gnome-terminal', ['--', bin, ...args]],
    ['konsole', ['-e', bin, ...args]],
    ['xfce4-terminal', ['-x', bin, ...args]],
    ['kitty', [bin, ...args]],
    ['alacritty', ['-e', bin, ...args]],
    ['xterm', ['-e', bin, ...args]],
  ];
  const available = terminals.find(([t]) => findBinary(t));
  if (!available) throw new Error(encodeBridgeError('UNSUPPORTED', `No encontré una terminal. Abre una y ejecuta: ${[path.basename(bin), ...args].join(' ')}`));
  spawn(findBinary(available[0])!, available[1], { detached: true, stdio: 'ignore' }).unref();
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 5 * 60_000, everyMs = 3000): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await check().catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return false;
}

export async function aiLogin(provider: AiProviderId, ollama: () => Promise<AiProviderStatus>): Promise<AiStatus> {
  if (provider === 'ollama') {
    await shell.openExternal('https://ollama.com/download');
    return aiStatus(ollama, true);
  }
  if (isKeyId(provider)) throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA se conecta pegando su clave.'));
  if (provider === 'gateway') throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA se usa en la versión web.'));
  const spec = CLIS[provider];
  const bin = findBinary(spec.bin);
  if (!bin) throw new Error(encodeBridgeError('NOT_FOUND', `Primero instala ${spec.label}: ${spec.install}`));

  if (provider === 'chatgpt') {
    // `codex login` funciona sin terminal: levanta un servidor local e imprime la URL de OpenAI.
    await new Promise<void>((resolve) => {
      const launch = launcherFor(bin);
      const child = spawn(launch.shell ? quoteWin(launch.file) : launch.file, [...launch.prefix, 'login'], {
        cwd: os.tmpdir(),
        env: { ...process.env, ...launch.env },
        shell: launch.shell ?? false,
        windowsHide: true,
      });
      let opened = false;
      const onData = (d: Buffer) => {
        const url = d.toString('utf8').match(/https:\/\/auth\.openai\.com\/\S+/)?.[0];
        if (url && !opened) {
          opened = true;
          void shell.openExternal(url);
        }
      };
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);
      const timer = setTimeout(() => child.kill(), 5 * 60_000);
      child.on('close', () => {
        clearTimeout(timer);
        resolve();
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  } else if (provider === 'claude') {
    openTerminal(bin, ['auth', 'login']);
    await waitFor(async () => (await cliStatus('claude')).signedIn === true);
  } else {
    agySession = null;
    agyCatalog = null;
    agySeenAt = 0;
    // `agy login` recoge solo la respuesta del navegador. Las versiones viejas no lo tienen: se abre la CLI entera.
    const modern = (await agySignedIn(bin)) !== null;
    openTerminal(bin, modern ? ['login'] : []);
    await waitFor(async () => (modern ? (await agySignedIn(bin)) === true : existsSync(agyHome())), modern ? 4 * 60_000 : 60_000, 2000);
  }
  return aiStatus(ollama, true);
}

/* ───────────────────────── Ejecutar una tarea ───────────────────────── */

let workDir: string | null = null;

async function emptyDir(): Promise<string> {
  if (workDir) return workDir;
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-sonico-ia-'));
  return workDir;
}

/** Error que no tiene sentido reintentar con otro modelo. */
class FinalError extends Error {}

function notLoggedIn(label: string, detail = ''): Error {
  const said = readableDetail(detail).slice(0, 160);
  return new FinalError(
    encodeBridgeError('NOT_LOGGED_IN', `No hay sesión iniciada en ${label}${said ? ` (dice: «${said}»)` : ''}. Conéctala en Ajustes → Inteligencia artificial.`),
  );
}

function upstream(label: string, detail: string): Error {
  const clean = readableDetail(detail).slice(0, 240);
  return new Error(encodeBridgeError('UPSTREAM', `${label} no pudo responder${clean ? `: ${clean}` : '.'}`));
}

const LIMIT_RE = /usage limit|rate.?limit|limit reached|hit your limit|out of (?:extra )?usage|quota|resource.?exhausted|\b429\b/i;

function limitReached(label: string, limits?: AiLimits | null): Error {
  const blocked = limits?.windows.find((w) => w.status === 'rejected' || w.usedPct >= 100) ?? limits?.windows[0];
  const when = blocked?.resetsAt
    ? ` Se libera ${new Date(blocked.resetsAt).toLocaleString('es', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}.`
    : '';
  return new FinalError(encodeBridgeError('UPSTREAM', `Llegaste al límite de uso de ${label} por ahora.${when} Mientras, puedes elegir otra IA en Ajustes.`));
}

/** El modelo que más respondió, según las cuentas de uso que devuelve la herramienta. */
function mainModel(usage: unknown): string | undefined {
  if (!usage || typeof usage !== 'object') return undefined;
  const weight = (v: unknown): number => {
    if (!v || typeof v !== 'object') return 0;
    const o = v as Record<string, unknown>;
    const tokens = (o.tokens ?? o) as Record<string, unknown>;
    return ['outputTokens', 'output', 'candidates', 'total', 'totalTokens'].reduce((sum, k) => sum + (typeof tokens[k] === 'number' ? (tokens[k] as number) : 0), 0);
  };
  return Object.entries(usage as Record<string, unknown>).sort((a, b) => weight(b[1]) - weight(a[1]))[0]?.[0];
}

/** Lo último que informó cada herramienta sobre los límites de tu plan. */
const lastLimits = new Map<AiProviderId, AiLimits>();

interface RunContext {
  key: string;
  cwd: string;
  onDelta: (text: string) => void;
  schemaFile?: string;
  systemPrompt?: string;
  timeoutMs?: number;
  replaceEnv?: NodeJS.ProcessEnv;
  scene?: boolean;
}

const schemaCache = new Map<string, string>();

/** Guarda el esquema JSON de la tarea en la carpeta temporal para pasarlo por ruta a las CLI. */
async function schemaFileFor(cwd: string, job: AiJob): Promise<string | undefined> {
  const schema = schemaFor(job);
  if (!schema) return undefined;
  // El esquema depende de la petición (tempo, instrumentos, «Para mí»): un archivo por variante.
  const body = JSON.stringify(schema);
  const cacheKey = `${cwd}:${body}`;
  const existing = schemaCache.get(cacheKey);
  if (existing && existsSync(existing)) return existing;
  const file = path.join(cwd, `schema-${job.task}-${schemaCache.size}.json`);
  await fs.writeFile(file, body, 'utf8');
  schemaCache.set(cacheKey, file);
  return file;
}

/** La herramienta no conoce un indicador (o una opción) que le pasamos: es una versión antigua. */
const UNKNOWN_FLAG_RE =
  /(?:unknown|unrecognized|unexpected) (?:option|flag|argument|feature flag)|flags? provided but not defined|unknown variant|option '--(?:output-format|include-partial-messages)[^']*' argument/i;
/** El modelo o el nivel de razonamiento pedidos no sirven. */
const MODEL_ERROR_RE =
  /issue with the selected model|invalid model selection|(?:invalid|unknown|unsupported) (?:model|effort)\b|option '--(?:model|effort)[^']*' argument|\b(?:model|effort)\b[^.\n]{0,80}(?:not found|not supported|unsupported|not available|does not exist|is invalid)|not_found_error[^\n]{0,80}model/i;

/** Lee la salida línea por línea mientras llega. */
function lineReader(onLine: (line: string) => void): { push(chunk: string): void; end(): void } {
  let buffer = '';
  return {
    push(chunk) {
      buffer += chunk;
      let i: number;
      while ((i = buffer.indexOf('\n')) >= 0) {
        onLine(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
      }
    },
    end() {
      if (buffer.trim()) onLine(buffer);
      buffer = '';
    },
  };
}

/** Qué se quitó o cambió en un reintento de Claude. */
interface ClaudeRetry {
  /** 1 = sin los indicadores nuevos (versión que no los conoce); 2 = además sin streaming. */
  level?: number;
  noEffort?: boolean;
  /** El modelo pedido no sirve: se usa el de la app (Sonnet, bajo), nunca el que tengas por defecto. */
  appDefault?: boolean;
  /** Sin sesión: quizá tu acceso (`apiKeyHelper`, Bedrock, Vertex) vive en tus ajustes de Claude. */
  ownSettings?: boolean;
}

/**
 * Claude Code en modo `stream-json`: el texto llega token a token, y al final vienen los tokens
 * gastados y los límites de tu plan (ventana de 5 horas y semanal). Modelo y razonamiento van
 * siempre explícitos para no heredar tu configuración.
 */
async function runClaude(bin: string, prompt: string, choice: AiChoice | undefined, ctx: RunContext, retry: ClaudeRetry = {}): Promise<AiResult> {
  const started = Date.now();
  const level = retry.level ?? 0;
  const stream = level < 2;
  const model = (!retry.appDefault && choice?.model) || 'sonnet';
  const effort = (!retry.appDefault && choice?.effort) || 'low';
  const toolArgs = ctx.scene
    ? ['--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch', 'WebFetch']
    : ['--tools', ''];
  const args = [
    '-p',
    ...(stream ? ['--output-format', 'stream-json', '--verbose', '--include-partial-messages'] : ['--output-format', 'json']),
    ...toolArgs,
    '--permission-mode', 'dontAsk',
    '--no-session-persistence',
    '--disable-slash-commands',
    '--strict-mcp-config',
    ...(level === 0 ? ['--no-chrome'] : []),
    // Sin tus ajustes, hooks ni plugins: cargan texto que se paga en cada consulta.
    ...(level === 0 && !ctx.scene && !retry.ownSettings ? ['--setting-sources', ''] : []),
    '--system-prompt', ctx.systemPrompt ?? SYSTEM_PROMPT,
    ...cliArgs('claude', { model, effort: retry.noEffort ? '' : effort }),
  ];
  let text = '';
  let streamed = false;
  let result: Record<string, unknown> | null = null;
  let limits: AiLimits | null = null;
  const reader = lineReader((line) => {
    const event = tryJson(line);
    if (!event) return;
    if (event.type === 'stream_event') {
      const e = event.event as { type?: string; delta?: { type?: string; text?: unknown } } | undefined;
      if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta' && typeof e.delta.text === 'string') {
        streamed = true;
        text += e.delta.text;
        ctx.onDelta(e.delta.text);
      }
    } else if (event.type === 'rate_limit_event') {
      limits = claudeLimits(event.rate_limit_info) ?? limits;
    } else if (event.type === 'result') {
      result = event;
    }
  });
  const out = await run(bin, args, {
    input: prompt,
    timeoutMs: ctx.timeoutMs ?? RUN_TIMEOUT,
    cwd: ctx.cwd,
    key: ctx.key,
    replaceEnv: ctx.replaceEnv,
    onStdout: stream ? (c) => reader.push(c) : undefined,
  });
  reader.end();
  if (!stream) result = tryJson(out.stdout);
  if (limits) lastLimits.set('claude', limits);
  const res = result as Record<string, unknown> | null;
  // Un rechazo por falta de sesión no gasta nada: se prueba una vez con tus ajustes antes de pedirte entrar.
  const withSettings = level === 0 && !ctx.scene && !retry.ownSettings;

  if (!res) {
    const detail = out.stderr || out.stdout;
    if (!ctx.scene && UNKNOWN_FLAG_RE.test(detail)) {
      // Un Claude Code que no conoce `--effort`: solo se quita eso.
      if (!retry.noEffort && detail.includes('--effort')) return runClaude(bin, prompt, choice, ctx, { ...retry, noEffort: true });
      if (level < 2) return runClaude(bin, prompt, choice, ctx, { ...retry, level: level + 1 });
    }
    if (AUTH_RE.test(detail)) {
      if (withSettings) return runClaude(bin, prompt, choice, ctx, { ...retry, ownSettings: true });
      throw notLoggedIn('Claude', detail);
    }
    if (LIMIT_RE.test(detail)) throw limitReached('Claude', limits);
    if (!ctx.scene && !retry.appDefault && (model !== 'sonnet' || effort !== 'low') && MODEL_ERROR_RE.test(detail)) {
      return runClaude(bin, prompt, choice, ctx, { ...retry, appDefault: true });
    }
    throw upstream('Claude', detail);
  }
  if (res.is_error === true) {
    const message = String(res.result ?? res.api_error ?? '');
    if (AUTH_RE.test(message) || res.api_error === 'no_credential') {
      if (withSettings) return runClaude(bin, prompt, choice, ctx, { ...retry, ownSettings: true });
      throw notLoggedIn('Claude', message);
    }
    if (LIMIT_RE.test(message)) throw limitReached('Claude', limits);
    // Un modelo que tu versión o tu plan no tiene: se repite con el de la app (no en escena web).
    if (!ctx.scene && !retry.appDefault && (model !== 'sonnet' || effort !== 'low') && MODEL_ERROR_RE.test(message)) {
      return runClaude(bin, prompt, choice, ctx, { ...retry, appDefault: true });
    }
    throw upstream('Claude', message);
  }
  const final = typeof res.result === 'string' ? res.result : '';
  if (!streamed && final) {
    text = final;
    ctx.onDelta(final);
  } else if (final.length > text.length && final.startsWith(text)) {
    ctx.onDelta(final.slice(text.length));
    text = final;
  }
  return { text, model: mainModel(res.modelUsage), usage: claudeUsage(res), limits: limits ?? undefined, truncated: res.stop_reason === 'max_tokens' || undefined, ms: Date.now() - started };
}

/* ── Codex (ChatGPT) ── */

function codexHome(): string {
  return process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
}

/** Un valor de primer nivel de tu ~/.codex/config.toml (antes de cualquier [sección]), si lo fijaste. */
function codexSetting(key: 'model' | 'cli_auth_credentials_store'): string | undefined {
  try {
    const text = readFileSync(path.join(codexHome(), 'config.toml'), 'utf8');
    const top = text.split(/^\s*\[/m)[0];
    return top.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]+)"`, 'm'))?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Los modelos que Codex conoce para tu cuenta: los guarda en ~/.codex/models_cache.json al
 * consultarlos (el mismo catálogo que muestra /model). Vacío si tu versión no lo guarda.
 */
function codexCatalog(): string[] {
  try {
    const data = JSON.parse(readFileSync(path.join(codexHome(), 'models_cache.json'), 'utf8')) as unknown;
    const list = Array.isArray(data) ? data : Array.isArray((data as { models?: unknown })?.models) ? (data as { models: unknown[] }).models : [];
    return list
      .filter((m): m is { slug: string; visibility?: unknown } => Boolean(m) && typeof (m as { slug?: unknown }).slug === 'string')
      .filter((m) => m.visibility !== 'hide' && m.visibility !== 'hidden')
      .map((m) => m.slug)
      .filter((slug) => /^[\w.:-]{2,60}$/.test(slug));
  } catch {
    return [];
  }
}

/** Los registros de sesión de Codex más recientes (carpetas sessions/AAAA/MM/DD). */
function recentCodexLogs(maxDays = 3): string[] {
  const root = path.join(codexHome(), 'sessions');
  const desc = (dir: string) => {
    try {
      return readdirSync(dir).filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(b) - Number(a)).map((n) => path.join(dir, n));
    } catch {
      return [];
    }
  };
  const days: string[] = [];
  for (const year of desc(root)) {
    for (const month of desc(year)) {
      for (const day of desc(month)) {
        days.push(day);
        if (days.length >= maxDays) break;
      }
      if (days.length >= maxDays) break;
    }
    if (days.length >= maxDays) break;
  }
  const files: Array<{ file: string; mtime: number }> = [];
  for (const day of days) {
    try {
      for (const name of readdirSync(day)) {
        if (!name.endsWith('.jsonl')) continue;
        const file = path.join(day, name);
        files.push({ file, mtime: statSync(file).mtimeMs });
      }
    } catch {
      // carpeta ilegible
    }
  }
  return files.sort((a, b) => b.mtime - a.mtime).map((f) => f.file);
}

/**
 * Límites de tu plan de ChatGPT según Codex. Si se da `threadId`, se leen del registro de esa
 * consulta (que se borra después: es de la app, no tuyo); si no, del registro más reciente.
 */
async function codexLimitsFor(threadId?: string): Promise<AiLimits | null> {
  const files = recentCodexLogs();
  const own = threadId ? files.find((f) => path.basename(f).includes(threadId)) : undefined;
  const candidates = own ? [own] : files.slice(0, 4);
  for (const file of candidates) {
    try {
      const limits = codexLimitsFromLog(await fs.readFile(file, 'utf8'));
      if (own) await fs.unlink(own).catch(() => undefined);
      if (limits) {
        lastLimits.set('chatgpt', limits);
        return limits;
      }
    } catch {
      // sin acceso: sin límites
    }
  }
  return null;
}

/** Tu plan de ChatGPT no incluye ese modelo (p. ej. el que Codex trae por defecto). */
class ModelRejected extends Error {
  constructor(readonly model: string) {
    super(model);
  }
}

/** El modelo que sí funcionó con tu cuenta después de un rechazo (dura lo que la app esté abierta). */
let codexWorking: string | undefined;

async function runCodex(bin: string, prompt: string, choice: AiChoice | undefined, ctx: RunContext, compat = false): Promise<AiResult> {
  const started = Date.now();
  const file = path.join(ctx.cwd, `answer-${randomUUID()}.txt`);
  // Siempre explícitos: «Automático» no hereda un razonamiento muy alto de tu configuración.
  const sent = { model: choice?.model || codexWorking || codexSetting('model') || codexCatalog()[0] || '', effort: choice?.effort || 'low' };
  // La sesión sigue en CODEX_HOME; solo hay que recordar dónde guardaste las credenciales.
  const store = codexSetting('cli_auth_credentials_store');
  // Sin tu configuración (servidores MCP, plugins, instrucciones) y sin web si la tarea no la pide:
  // cada cosa cargada se paga en tokens. `compat` es para versiones que no conocen estos indicadores.
  const fastFlags = compat
    ? []
    : [
        '--ephemeral',
        '--ignore-rules',
        '--ignore-user-config',
        '--disable', 'apps',
        '--disable', 'plugins',
        ...(ctx.scene ? [] : ['-c', 'web_search="disabled"']),
        ...(store && /^\w+$/.test(store) ? ['-c', `cli_auth_credentials_store="${store}"`] : []),
        ...(!ctx.scene && ctx.schemaFile ? ['--output-schema', ctx.schemaFile] : []),
      ];
  // En Codex CLI, --search es una opción global que va antes de `exec`.
  const args = [...(ctx.scene ? ['--search'] : []), 'exec', ...cliArgs('chatgpt', sent), ...fastFlags, '--json', '--output-last-message', file, '--skip-git-repo-check', '-s', 'read-only', '-C', ctx.cwd, '-'];
  const output = new CodexOutput(ctx.onDelta);
  let error = '';
  let used: string | undefined;
  let threadId: string | undefined;
  let usage: AiUsage | undefined;
  let limits: AiLimits | null = null;
  let completed = false;
  const reader = lineReader((line) => {
    const event = tryJson(line);
    if (!event) return;
    const type = typeof event.type === 'string' ? event.type : '';
    if (typeof event.model === 'string') used = event.model;
    if (type === 'thread.started' && typeof event.thread_id === 'string') threadId = event.thread_id;
    output.accept(event);
    if (type === 'turn.completed') {
      completed = true;
      usage = codexUsage(event.usage) ?? usage;
    }
    if (event.rate_limits) limits = codexLimits(event.rate_limits) ?? limits;
    if (type === 'turn.failed' || type === 'error') {
      const e = (event.error as Record<string, unknown> | undefined)?.message ?? event.message;
      if (typeof e === 'string') error = e;
    }
  });
  let out: RunResult;
  let text: string;
  try {
    out = await run(bin, args, {
      input: `${ctx.systemPrompt ?? SYSTEM_PROMPT}\n\n${prompt}`,
      timeoutMs: ctx.timeoutMs ?? RUN_TIMEOUT,
      cwd: ctx.cwd,
      key: ctx.key,
      replaceEnv: ctx.replaceEnv,
      onStdout: (c) => reader.push(c),
    });
    reader.end();
    // También funciona con versiones que no emiten el mensaje final como item.completed.
    const last = await fs.readFile(file, 'utf8').catch(() => '');
    text = last.trim() || output.text.trim();
  } finally {
    await fs.unlink(file).catch(() => undefined);
  }
  const planLimits = limits ?? (threadId ? await codexLimitsFor(threadId) : null);
  if (limits) lastLimits.set('chatgpt', limits);
  if (text) {
    // Sin «turn.completed» y con el proceso cortado, lo escrito es solo una parte.
    const truncated = (!completed && (out.timedOut || out.code !== 0)) || undefined;
    return { text, model: used || sent.model || undefined, usage, limits: planLimits ?? undefined, truncated, ms: Date.now() - started };
  }
  if (out.timedOut) throw upstream('ChatGPT', 'Se agotó el tiempo de espera. Prueba un nivel de razonamiento más bajo.');
  const detail = error || readableDetail(out.stderr) || readableDetail(out.stdout);
  const rejected = rejectedModel(detail);
  if (rejected !== null) throw new ModelRejected(rejected || sent.model);
  if (/not logged in|codex login|unauthorized|\b401\b/i.test(detail)) throw notLoggedIn('ChatGPT', detail);
  if (LIMIT_RE.test(detail)) throw limitReached('ChatGPT', planLimits);
  if (!compat && UNKNOWN_FLAG_RE.test(detail)) {
    return runCodex(bin, prompt, choice, ctx, true);
  }
  if (!ctx.scene && sent.effort !== 'low' && /(?:reasoning[_ ]effort|effort).*(?:not supported|unsupported|invalid)|(?:unsupported|invalid).*effort/i.test(detail)) {
    return runCodex(bin, prompt, { ...choice, effort: 'low' }, ctx, compat);
  }
  throw upstream('ChatGPT', detail || 'Codex terminó sin entregar una respuesta. Revisa el modelo y la conexión en Ajustes.');
}

/** Si tu plan no incluye el modelo pedido (o el de Codex por defecto), prueba con los de tu catálogo. */
async function runCodexFallback(bin: string, prompt: string, choice: AiChoice | undefined, ctx: RunContext): Promise<AiResult> {
  const first = choice?.model ? choice : { ...choice, model: codexWorking };
  try {
    return await runCodex(bin, prompt, first, ctx);
  } catch (error) {
    if (ctx.scene || !(error instanceof ModelRejected)) throw error;
    const tried = new Set([error.model, first.model].filter(Boolean) as string[]);
    for (const candidate of codexCatalog().filter((slug) => !tried.has(slug)).slice(0, 3)) {
      try {
        const result = await runCodex(bin, prompt, { ...choice, model: candidate }, ctx);
        codexWorking = candidate;
        return result;
      } catch (next) {
        if (!(next instanceof ModelRejected)) throw next;
        tried.add(candidate);
      }
    }
    const name = modelLabel(error.model) ?? 'el modelo';
    throw new FinalError(
      encodeBridgeError('UPSTREAM', `Tu plan de ChatGPT no incluye ${name}. Elige otro modelo en Ajustes → Inteligencia artificial, o actualiza Codex (npm install -g @openai/codex@latest).`),
    );
  }
}

/* ── Antigravity (Gemini) ── */

/** El primer objeto JSON del texto (por si la herramienta escribe algo antes o después). */
function jsonIn(text: string): Record<string, unknown> | null {
  const direct = tryJson(text);
  if (direct) return direct;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? tryJson(text.slice(start, end + 1)) : null;
}

export interface AgyStreamPart {
  delta?: string;
  snapshot?: string;
  final?: string;
  status?: string;
  stepIndex?: number;
  model?: string;
  usage?: unknown;
  stats?: unknown;
  error?: unknown;
}

/** Extrae texto, modelo, uso o error de un evento `stream-json` de Antigravity CLI (v1.x y formatos previos). */
export function agyStreamText(event: Record<string, unknown>): AgyStreamPart {
  // Protocolo actual de Antigravity CLI (`--output-format stream-json`):
  //   {"event":"init","init":{"model":"..."}}
  //   {"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE"|"DONE","step_type":"agent_response","text_delta":"...","usage":{...}}}
  //   {"event":"result","result":{"status":"SUCCESS"|"ERROR","response":"...","structured_output":{...},"error":"...","usage":{...}}}
  if (event.event === 'init') {
    const init = event.init as { model?: unknown } | undefined;
    return { model: typeof init?.model === 'string' ? init.model : undefined };
  }
  if (event.event === 'step_update') {
    const u = event.step_update as {
      step_index?: unknown;
      step_type?: unknown;
      text_delta?: unknown;
      usage?: unknown;
      error?: unknown;
    } | undefined;
    if (!u || typeof u !== 'object') return {};
    if (u.step_type !== 'agent_response') return { error: u.error };
    return {
      delta: typeof u.text_delta === 'string' && u.text_delta.length ? u.text_delta : undefined,
      stepIndex: typeof u.step_index === 'number' ? u.step_index : undefined,
      usage: u.usage,
      error: u.error,
    };
  }
  if (event.event === 'result') {
    const r = event.result as {
      status?: unknown;
      response?: unknown;
      structured_output?: unknown;
      error?: unknown;
      usage?: unknown;
      model?: unknown;
    } | undefined;
    if (!r || typeof r !== 'object') return {};
    const status = typeof r.status === 'string' ? r.status : undefined;
    let final: string | undefined;
    if (typeof r.response === 'string' && r.response.trim()) final = r.response;
    else if (r.structured_output && typeof r.structured_output === 'object') final = JSON.stringify(r.structured_output);
    return {
      final,
      status,
      model: typeof r.model === 'string' ? r.model : undefined,
      usage: r.usage,
      error: r.error ?? (status === 'ERROR' ? 'Antigravity devolvió un error.' : undefined),
    };
  }

  // Formatos heredados o alternativos (Gemini CLI / stream_event).
  const model = typeof event.model === 'string' ? event.model : undefined;
  const stats = event.stats;
  const usage = event.usage;
  const error = event.error;
  if (event.type === 'stream_event') {
    const inner = event.event as { delta?: { text?: unknown }; text?: unknown } | undefined;
    const d = typeof inner?.delta?.text === 'string' ? inner.delta.text : typeof inner?.text === 'string' ? inner.text : undefined;
    return { delta: d, model, usage, stats, error };
  }
  if (event.type === 'content_block_delta' || event.type === 'text_delta' || event.type === 'message.delta') {
    const d = (event.delta as { text?: unknown } | undefined)?.text ?? event.delta ?? event.text;
    if (typeof d === 'string') return { delta: d, model, usage, stats, error };
  }
  if (typeof event.delta === 'string') return { delta: event.delta, model, usage, stats, error };
  if (typeof event.response === 'string') return { snapshot: event.response, model, usage, stats, error };
  if (typeof event.result === 'string') return { snapshot: event.result, model, usage, stats, error };
  const msg = event.message as { role?: string; content?: unknown } | undefined;
  if (msg?.role === 'assistant' || event.type === 'assistant' || event.type === 'message') {
    const content = msg?.content ?? event.content;
    if (typeof content === 'string') return { snapshot: content, model, usage, stats, error };
    if (Array.isArray(content)) {
      const joined = content.map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).join('');
      if (joined) return { snapshot: joined, model, usage, stats, error };
    }
  }
  return { model, usage, stats, error };
}

const AGY_EFFORT_CLI = new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
const AGY_EFFORT_UNSUPPORTED_RE = /--effort is not supported|invalid model selection/i;

/**
 * En Automático + esfuerzo bajo, prioriza un modelo rápido de baja latencia del catálogo
 * (p. ej. `gemini-4-carbon-low` o `gemini-*-flash-low`) para evitar que `agy` arranque con
 * un modelo pesado de razonamiento largo (>25 s por búsqueda).
 */
function pickFastAgyModel(catalog: string[]): string | undefined {
  return (
    catalog.find((m) => /^gemini.*carbon.*-low$/i.test(m)) ??
    catalog.find((m) => /^gemini.*flash.*-low$/i.test(m)) ??
    catalog.find((m) => /^gemini.*flash$/i.test(m))
  );
}

export const AGY_PROMPT_MAX_CHARS = 6_000;
const AVOID_LINE_RE = /^((?:- )?(?:No repitas a estos artistas|Sin estos artistas|Excluye estos artistas[^:]*): )(.+)\.$/m;

/**
 * Recorta el prompt que viaja en `agy -p` para no superar el límite de línea de comandos de
 * Windows (~8 KB): primero acorta la lista de artistas a evitar y, si aún sobra, corta al final
 * sin partir palabras.
 */
export function fitAgyPrompt(fullPrompt: string, maxChars = AGY_PROMPT_MAX_CHARS): string {
  if (fullPrompt.length <= maxChars) return fullPrompt;
  const out = fullPrompt.replace(AVOID_LINE_RE, (_line, prefix: string, list: string) => {
    const budget = list.length - (fullPrompt.length - maxChars);
    if (budget <= 0) return '';
    const kept: string[] = [];
    let used = 0;
    for (const name of list.split(', ')) {
      const next = used ? used + 2 + name.length : name.length;
      if (next > budget) break;
      kept.push(name);
      used = next;
    }
    return kept.length ? `${prefix}${kept.join(', ')}.` : '';
  });
  if (out.length <= maxChars) return out;
  const cut = out.slice(0, Math.max(0, maxChars - 1));
  const boundary = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '));
  return `${(boundary > maxChars * 0.7 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
}

async function runAgy(
  bin: string,
  prompt: string,
  choice: AiChoice | undefined,
  ctx: RunContext,
  attempt = 0,
  dropEffort = false,
  started = Date.now(),
): Promise<AiResult> {
  const wantsFastAuto = !choice?.model && (!choice?.effort || choice.effort === 'low') && !ctx.scene;
  const catalog = choice?.model || wantsFastAuto ? (agyCatalog?.models.length ? agyCatalog.models : (await agyModels(bin)).models) : [];
  const slug = choice?.model ? agyModelId(choice, catalog) : wantsFastAuto ? pickFastAgyModel(catalog) : undefined;
  // Si hay un modelo explícito elegido (slug), su esfuerzo ya va en el propio slug (o ese modelo
  // no admite `--effort`, como `gemini-pro-orchestrator`). Solo pasamos `--effort` en Automático sin slug.
  const effort = !dropEffort && !slug && choice?.effort && AGY_EFFORT_CLI.has(choice.effort) ? choice.effort : undefined;
  const stream = attempt === 0;
  // El texto va en -p y la entrada se cierra enseguida: sin terminal, agy no debe esperar nada.
  // En Windows, cmd.exe limita la línea de comandos cerca de los 8 KB: acotamos `-p` a ~6 KB.
  // No pasamos `--json-schema` en streaming porque Antigravity retiene toda la respuesta hasta el final
  // (sin emitir text_delta progresivo) y reordena las claves alfabéticamente.
  const fullPrompt = `${ctx.systemPrompt ?? SYSTEM_PROMPT}\n\n${prompt}`;
  const safePrompt = IS_WIN ? fitAgyPrompt(fullPrompt) : fullPrompt;
  const args = [
    '-p',
    safePrompt,
    '--output-format',
    stream ? 'stream-json' : 'json',
    ...(stream ? ['--disable-slash-commands'] : []),
    ...(stream && effort ? ['--effort', effort] : []),
    ...(slug ? ['--model', slug] : []),
  ];

  let streamedText = '';
  let activeStep: number | undefined;
  let finalResponse = '';
  let finalStatus: string | undefined;
  let used: string | undefined;
  let usage: unknown;
  let stats: unknown;
  let streamErr: unknown;
  let diagnostic = '';
  const reader = lineReader((line) => {
    const event = tryJson(line);
    if (!event) {
      if (line.trim()) diagnostic = line;
      return;
    }
    const part = agyStreamText(event);
    if (part.model) used ??= part.model;
    if (part.usage) usage = part.usage;
    if (part.stats) stats = part.stats;
    if (part.status) finalStatus = part.status;
    if (part.error) streamErr = part.error;
    if (part.status === 'ERROR') return;
    if (part.final) finalResponse = part.final;
    if (part.delta) {
      // En modo escena (con búsqueda web), puede haber un paso de respuesta nuevo tras el tool call.
      if (part.stepIndex !== undefined && activeStep !== undefined && part.stepIndex !== activeStep) {
        streamedText = '';
      }
      if (part.stepIndex !== undefined) activeStep = part.stepIndex;
      streamedText += part.delta;
      ctx.onDelta(part.delta);
    } else {
      // Algunas versiones solo mandan texto en «result». Entregarlo sin esperar el
      // cierre del proceso, y sin duplicar lo que ya llegó en «text_delta».
      const snapshot = part.final ?? part.snapshot;
      if (snapshot?.startsWith(streamedText)) {
        const extra = snapshot.slice(streamedText.length);
        streamedText = snapshot;
        if (extra) ctx.onDelta(extra);
      }
    }
  });

  // El catálogo de modelos y los reintentos consumen el mismo plazo que la llamada original.
  const remaining = (ctx.timeoutMs ?? RUN_TIMEOUT) - (Date.now() - started);
  if (remaining <= 0) throw upstream('Gemini', 'Se agotó el tiempo de espera sin recibir texto.');
  const out = await run(bin, args, {
    timeoutMs: remaining,
    cwd: ctx.cwd,
    key: ctx.key,
    replaceEnv: ctx.replaceEnv,
    onStdout: stream ? (c) => reader.push(c) : undefined,
  });
  reader.end();

  if (stream) {
    const text = finalStatus === 'ERROR' ? '' : finalResponse.trim() ? finalResponse : streamedText;
    if (text.trim()) {
      agySession = true;
      return {
        text,
        // Sin resultado final y con el proceso cortado, el texto está a medias.
        truncated: (finalStatus !== 'SUCCESS' && (out.timedOut || out.code !== 0)) || undefined,
        model: used ?? slug ?? mainModel((stats as Record<string, unknown> | undefined)?.models),
        usage: geminiCliUsage(usage ?? stats),
        ms: Date.now() - started,
      };
    }
    const errText = typeof streamErr === 'string' ? streamErr : streamErr && typeof streamErr === 'object' ? JSON.stringify(streamErr) : '';
    // No buscar «login» o «quota» en eventos de sesión, entrada del usuario o razonamiento.
    const detail = errText || out.stderr.trim() || diagnostic;
    if (AUTH_RE.test(detail)) {
      agySession = false;
      agySeenAt = 0;
      agyCatalog = null;
      throw notLoggedIn('Gemini', detail);
    }
    if (LIMIT_RE.test(detail)) throw limitReached('tu cuenta de Google en Antigravity');
    const elapsed = Date.now() - started;
    // Modelo o razonamiento que no sirven: se repite con lo de la app (rápido y bajo), no con tu modelo por defecto.
    if (!ctx.scene && !dropEffort && (effort || slug) && (AGY_EFFORT_UNSUPPORTED_RE.test(detail) || MODEL_ERROR_RE.test(detail)) && agyShouldRetry(elapsed, out.timedOut)) {
      return runAgy(bin, prompt, { model: '', effort: 'low' }, ctx, 0, true, started);
    }
    // Solo un indicador desconocido justifica repetir sin streaming; una salida vacía, cuota o 5xx no.
    if (!ctx.scene && !streamErr && UNKNOWN_FLAG_RE.test(detail) && agyShouldRetry(elapsed, out.timedOut)) {
      // Sin streaming no viaja `--effort`: se asegura el modelo rápido.
      const next = effort ? { model: '', effort: 'low' } : choice;
      return runAgy(bin, prompt, next, ctx, 1, true, started);
    }
    // Sin margen: se informa el fallo ya, en vez de repetir una espera igual de larga.
    if (out.timedOut) throw upstream('Gemini', 'Se agotó el tiempo de espera sin recibir texto.');
    throw upstream('Gemini', detail || 'Antigravity terminó sin dar una respuesta.');
  }

  if (out.timedOut) throw upstream('Gemini', 'Se agotó el tiempo de espera sin recibir texto.');
  const data = jsonIn(out.stdout);
  used = (data && typeof data.model === 'string' ? data.model : undefined) ?? slug ?? mainModel((data?.stats as Record<string, unknown> | undefined)?.models);
  const response =
    data && typeof data.response === 'string' && data.response.trim()
      ? data.response
      : data?.structured_output && typeof data.structured_output === 'object'
        ? JSON.stringify(data.structured_output)
        : '';
  if (response.trim() && data?.status !== 'ERROR') {
    agySession = true;
    ctx.onDelta(response);
    return { text: response, model: used, usage: geminiCliUsage(data?.usage ?? data?.stats), truncated: out.code !== 0 || undefined, ms: Date.now() - started };
  }
  const err = data?.error;
  const errText = typeof err === 'string' ? err : err && typeof err === 'object' ? JSON.stringify(err) : '';
  const detail = [errText, out.stderr, data ? '' : out.stdout].filter(Boolean).join(' ').trim();
  if (AUTH_RE.test(detail)) {
    agySession = false;
    agySeenAt = 0;
    agyCatalog = null;
    throw notLoggedIn('Gemini', detail);
  }
  if (LIMIT_RE.test(detail)) throw limitReached('tu cuenta de Google en Antigravity');
  if (!detail) throw upstream('Gemini', 'Antigravity terminó sin dar una respuesta. Actualízalo volviendo a ejecutar su instalador y prueba otra vez.');
  throw upstream('Gemini', detail);
}

/* ── Entrada ── */

const aborts = new Map<string, AbortController>();

export type OllamaRunner = (
  system: string,
  prompt: string,
  choice: AiChoice | undefined,
  signal: AbortSignal,
  onDelta: (t: string) => void,
  options?: { schema?: Record<string, unknown>; temperature?: number; task?: AiTaskId },
) => Promise<AiRunResult>;

/**
 * Ejecuta una tarea con la IA elegida. El texto llega por partes en `onDelta` (token a token
 * cuando la herramienta lo soporta) y al final se devuelve completo, con el modelo que
 * respondió, los tokens y, si la herramienta los da, los límites de tu plan.
 */
export async function aiRun(
  provider: AiProviderId,
  job: AiJob,
  choice: AiChoice | undefined,
  streamId: string | undefined,
  onDelta: (text: string) => void,
  ollama: OllamaRunner,
): Promise<AiRunResult> {
  const key = streamId && /^[\w-]{4,64}$/.test(streamId) ? streamId : `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const slowEffort = Boolean(choice?.effort && ['high', 'xhigh', 'max'].includes(choice.effort));
  // Con razonamiento alto (o en Gemini CLI), 30 fichas completas pueden agotar el plazo antes del primer texto.
  // Pedir solo una selección inicial si los catálogos completarán el total solicitado.
  const prompt = (provider === 'gemini' || slowEffort) && job.task === 'picks' && job.input.catalogCompletion
    ? buildPicksPrompt(job.input, 8)
    : buildPrompt(job);
  const schema = schemaFor(job);
  const temperature = job.task === 'info' || job.task === 'places' || job.task === 'leads' || job.task === 'doubts' ? 0.35 : job.task === 'picks' ? 0.45 : 0.65;
  const isScene = job.task === 'scene';
  if (provider === 'ollama') {
    if (isScene) throw new Error(encodeBridgeError('UNSUPPORTED', 'Ollama no admite investigación web de escenas.'));
    const controller = new AbortController();
    aborts.set(key, controller);
    if (cancelRequested.has(key)) controller.abort();
    try {
      return await ollama(SYSTEM_PROMPT, prompt, choice, controller.signal, onDelta, { schema, temperature, task: job.task });
    } catch (error) {
      if (controller.signal.aborted) throw new Error(encodeBridgeError('UNKNOWN', 'cancelado'));
      throw new Error(encodeBridgeError('UPSTREAM', `Ollama: ${error instanceof Error ? error.message : String(error)}`));
    } finally {
      aborts.delete(key);
    }
  }
  if (isKeyId(provider)) {
    if (isScene) throw new Error(encodeBridgeError('UNSUPPORTED', 'Investigar escenas en la web necesita Claude, ChatGPT o Gemini con tu cuenta.'));
    const controller = new AbortController();
    aborts.set(key, controller);
    if (cancelRequested.has(key)) controller.abort();
    try {
      return await runWithKey(provider, job, choice, controller.signal, onDelta);
    } finally {
      aborts.delete(key);
    }
  }
  if (provider === 'gateway') throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA se usa en la versión web.'));
  const spec = CLIS[provider];
  const bin = findBinary(spec.bin);
  if (!bin) throw new Error(encodeBridgeError('NOT_FOUND', `${spec.label} no está instalado en este equipo.`));
  const sceneDir = isScene ? await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-scene-')) : null;
  try {
    const cwd = sceneDir ?? (await emptyDir());
    const schemaFile = provider === 'claude' || provider === 'gemini' || isScene ? undefined : await schemaFileFor(cwd, job).catch(() => undefined);
    const ctx: RunContext = {
      key,
      cwd,
      onDelta,
      schemaFile,
      ...(isScene ? { systemPrompt: SCENE_SYSTEM_PROMPT, timeoutMs: SCENE_TIMEOUT_MS, replaceEnv: minimalSceneEnv(), scene: true } : {}),
    };
    if (cancelRequested.has(key)) throw cancelledError();
    if (provider === 'claude') return await runClaude(bin, prompt, choice, ctx);
    if (provider === 'chatgpt') return await runCodexFallback(bin, prompt, choice, ctx);
    // Sin sesión, `agy -p` abriría otra página de Google por su cuenta.
    if ((await agySignedIn(bin)) === false) throw notLoggedIn('Gemini');
    return await runAgy(bin, prompt, choice, ctx);
  } finally {
    cancelRequested.delete(key);
    if (sceneDir) await fs.rm(sceneDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Detiene una tarea en curso (al cancelar una exploración o cerrar la ficha), también si aún no arranca. */
export function aiCancel(streamId: string): void {
  cancelRequested.add(streamId);
  // Si la tarea ya terminó, el aviso caduca solo.
  setTimeout(() => cancelRequested.delete(streamId), 5 * 60_000).unref?.();
  const child = running.get(streamId);
  if (child) {
    cancelled.add(streamId);
    child.kill();
  }
  aborts.get(streamId)?.abort();
}

let agyLimitsCache: { at: number; value: AiLimits | null } | null = null;

/** Los últimos límites conocidos de tu plan (Codex: registros; Antigravity: `agy usage`). */
export async function aiLimits(provider: AiProviderId): Promise<AiLimits | null> {
  if (provider === 'chatgpt') return (await codexLimitsFor()) ?? lastLimits.get('chatgpt') ?? null;
  if (provider === 'gemini') {
    if (agyLimitsCache && Date.now() - agyLimitsCache.at < 60_000) return agyLimitsCache.value;
    const bin = findBinary(CLIS.gemini.bin);
    if (!bin) return lastLimits.get('gemini') ?? null;
    if ((await agySignedIn(bin)) === false) return null;
    const out = await run(bin, ['usage'], { timeoutMs: 15_000 }).catch(() => null);
    const parsed = out ? agyLimitsFromText(`${out.stdout}\n${out.stderr}`) : null;
    if (parsed) lastLimits.set('gemini', parsed);
    agyLimitsCache = { at: Date.now(), value: parsed ?? lastLimits.get('gemini') ?? null };
    return agyLimitsCache.value;
  }
  return lastLimits.get(provider) ?? null;
}

export function stopAi(): void {
  for (const [key, child] of running) {
    cancelled.add(key);
    child.kill();
  }
  running.clear();
  for (const controller of aborts.values()) controller.abort();
  if (workDir) {
    const dir = workDir;
    workDir = null;
    schemaCache.clear();
    void fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
