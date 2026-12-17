import { randomUUID } from 'node:crypto';
import { CodexOutput } from './codexOutput';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, promises as fs, readdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shell } from 'electron';
import { encodeBridgeError } from '@shared/bridge';
import { SYSTEM_PROMPT, buildPrompt, schemaFor, type AiChoice, type AiJob, type AiTaskId } from '@shared/aiTasks';
import type { AiLimits, AiProviderId, AiProviderStatus, AiRunResult, AiStatus, AiUsage } from '@shared/types';
import { agyModelId, cliArgs, modelLabel, parseAgyModels, readableDetail, rejectedModel, splitAgyModel } from '@shared/aiModels';
import { claudeLimits, claudeUsage, codexLimits, codexLimitsFromLog, codexUsage, geminiCliUsage } from '@shared/aiUsage';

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

type CliId = Exclude<AiProviderId, 'ollama' | 'gateway' | 'geminiKey'>;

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
const RUN_TIMEOUT = 150_000;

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

function run(
  bin: string,
  args: string[],
  options: { input?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; cwd?: string; key?: string; onStdout?: (chunk: string) => void } = {},
): Promise<RunResult> {
  if (options.key && cancelRequested.has(options.key)) return Promise.reject(cancelledError());
  const launch = launcherFor(bin);
  const finalArgs = [...launch.prefix, ...(launch.shell ? args.map(quoteWin) : args)];
  return new Promise((resolve, reject) => {
    const child = spawn(launch.shell ? quoteWin(launch.file) : launch.file, finalArgs, {
      cwd: options.cwd ?? os.tmpdir(),
      env: { ...process.env, ...launch.env, ...options.env, NO_COLOR: '1', FORCE_COLOR: '0' },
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
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs ?? 15_000);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      stdout += d;
      options.onStdout?.(d);
    });
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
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
/** Mientras inicias sesión en la terminal no se le pregunta nada, para no abrir otra ventana de Google. */
let agyLoginAt = 0;
let agyCatalog: { at: number; models: string[]; authError: boolean } | null = null;

const AUTH_RE = /\blog ?in\b|\/login|sign ?in|not logged|not authenticated|unauthenticated|unauthori[sz]ed|credential|oauth|\b401\b/i;

/** Modelos de tu cuenta según `agy models`; si responde, también confirma que hay sesión. */
async function agyModels(bin: string): Promise<{ models: string[]; authError: boolean }> {
  if (agyCatalog && Date.now() - agyCatalog.at < 10 * 60_000) return agyCatalog;
  const out = await run(bin, ['models'], { timeoutMs: 20_000 }).catch(() => null);
  const text = out ? `${out.stdout}\n${out.stderr}` : '';
  const models = parseAgyModels(text);
  agyCatalog = { at: Date.now(), models, authError: !models.length && AUTH_RE.test(text) };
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
    } else if (agySession === false) {
      status.signedIn = false;
    } else if (!existsSync(agyHome())) {
      // Nunca se abrió: falta el primer inicio de sesión con Google.
      status.signedIn = false;
    } else if (Date.now() - agyLoginAt < 3 * 60_000) {
      status.signedIn = null;
      status.account = 'Cuenta de Google';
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
  if (!fresh && cache && Date.now() - cache.at < 20_000) return cache.value;
  const providers = await Promise.all([cliStatus('claude'), cliStatus('chatgpt'), cliStatus('gemini'), ollama()]);
  cache = { at: Date.now(), value: { providers } };
  return cache.value;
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
  if (provider === 'gateway' || provider === 'geminiKey') throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA se usa en la versión web.'));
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
    // Antigravity abre tu navegador para entrar con Google la primera vez; la sesión queda en el llavero.
    agySession = null;
    agyCatalog = null;
    agyLoginAt = Date.now();
    openTerminal(bin, []);
    await waitFor(async () => existsSync(agyHome()), 60_000, 2000);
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
}

const schemaCache = new Map<string, string>();

/** Guarda el esquema JSON de la tarea en la carpeta temporal para pasarlo por ruta a las CLI. */
async function schemaFileFor(cwd: string, job: AiJob): Promise<string | undefined> {
  const schema = schemaFor(job);
  if (!schema) return undefined;
  const cacheKey = `${cwd}:${job.task}`;
  const existing = schemaCache.get(cacheKey);
  if (existing && existsSync(existing)) return existing;
  const file = path.join(cwd, `schema-${job.task}.json`);
  await fs.writeFile(file, JSON.stringify(schema), 'utf8');
  schemaCache.set(cacheKey, file);
  return file;
}

const UNKNOWN_FLAG_RE = /unknown (?:option|flag|argument)|unrecognized|unexpected argument|invalid (?:value|choice|argument)|--effort|--model|--no-chrome|--ephemeral|--ignore-rules|--output-schema|--json-schema|--disable-slash-commands|stream-json|partial/i;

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

/**
 * Claude Code en modo `stream-json`: el texto llega token a token, y al final vienen los tokens
 * gastados y los límites de tu plan (ventana de 5 horas y semanal).
 * Intentos: 0 = con modelo y razonamiento; 1 = sin ellos (versión que no los conoce); 2 = sin streaming.
 */
async function runClaude(bin: string, prompt: string, choice: AiChoice | undefined, ctx: RunContext, attempt = 0): Promise<AiRunResult> {
  const started = Date.now();
  const stream = attempt < 2;
  const args = [
    '-p',
    ...(stream ? ['--output-format', 'stream-json', '--verbose', '--include-partial-messages'] : ['--output-format', 'json']),
    '--tools', '',
    '--permission-mode', 'dontAsk',
    '--no-session-persistence',
    '--disable-slash-commands',
    '--strict-mcp-config',
    ...(attempt === 0 ? ['--no-chrome'] : []),
    '--system-prompt', SYSTEM_PROMPT,
    ...(attempt === 0 ? cliArgs('claude', choice) : []),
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
  const out = await run(bin, args, { input: prompt, timeoutMs: RUN_TIMEOUT, cwd: ctx.cwd, key: ctx.key, onStdout: stream ? (c) => reader.push(c) : undefined });
  reader.end();
  if (!stream) result = tryJson(out.stdout);
  if (limits) lastLimits.set('claude', limits);
  const res = result as Record<string, unknown> | null;

  if (!res) {
    const detail = out.stderr || out.stdout;
    if (attempt < 2 && UNKNOWN_FLAG_RE.test(detail)) {
      return runClaude(bin, prompt, choice, ctx, attempt + 1);
    }
    if (AUTH_RE.test(detail)) throw notLoggedIn('Claude', detail);
    if (LIMIT_RE.test(detail)) throw limitReached('Claude', limits);
    throw upstream('Claude', detail);
  }
  if (res.is_error === true) {
    const message = String(res.result ?? res.api_error ?? '');
    if (AUTH_RE.test(message) || res.api_error === 'no_credential') throw notLoggedIn('Claude', message);
    if (LIMIT_RE.test(message)) throw limitReached('Claude', limits);
    // Un modelo que tu versión o tu plan no tiene: se repite con el de la herramienta.
    if (attempt === 0 && /model|effort/i.test(message)) return runClaude(bin, prompt, choice, ctx, 1);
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
  return { text, model: mainModel(res.modelUsage), usage: claudeUsage(res), limits: limits ?? undefined, ms: Date.now() - started };
}

/* ── Codex (ChatGPT) ── */

function codexHome(): string {
  return process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
}

/** El modelo que tienes configurado en Codex (~/.codex/config.toml), si lo fijaste. */
function codexModel(): string | undefined {
  try {
    const text = readFileSync(path.join(codexHome(), 'config.toml'), 'utf8');
    // Solo la clave de primer nivel (antes de cualquier [sección]).
    const top = text.split(/^\s*\[/m)[0];
    return top.match(/^\s*model\s*=\s*"([^"]+)"/m)?.[1];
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

async function runCodex(bin: string, prompt: string, choice: AiChoice | undefined, ctx: RunContext, compat = false): Promise<AiRunResult> {
  const started = Date.now();
  const file = path.join(ctx.cwd, `answer-${randomUUID()}.txt`);
  const fastFlags = compat
    ? []
    : ['--ephemeral', '--ignore-rules', ...(ctx.schemaFile ? ['--output-schema', ctx.schemaFile] : [])];
  const args = ['exec', ...cliArgs('chatgpt', choice), ...fastFlags, '--json', '--output-last-message', file, '--skip-git-repo-check', '-s', 'read-only', '-C', ctx.cwd, '-'];
  const output = new CodexOutput(ctx.onDelta);
  let error = '';
  let used: string | undefined;
  let threadId: string | undefined;
  let usage: AiUsage | undefined;
  let limits: AiLimits | null = null;
  const reader = lineReader((line) => {
    const event = tryJson(line);
    if (!event) return;
    const type = typeof event.type === 'string' ? event.type : '';
    if (typeof event.model === 'string') used = event.model;
    if (type === 'thread.started' && typeof event.thread_id === 'string') threadId = event.thread_id;
    output.accept(event);
    if (type === 'turn.completed') usage = codexUsage(event.usage) ?? usage;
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
      input: `${SYSTEM_PROMPT}\n\n${prompt}`, timeoutMs: RUN_TIMEOUT, cwd: ctx.cwd, key: ctx.key, onStdout: (c) => reader.push(c),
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
  if (text) return { text, model: used || choice?.model || codexModel(), usage, limits: planLimits ?? undefined, ms: Date.now() - started };
  if (out.timedOut) throw upstream('ChatGPT', 'Se agotó el tiempo de espera. Prueba un nivel de razonamiento más bajo.');
  const detail = error || readableDetail(out.stderr) || readableDetail(out.stdout);
  const rejected = rejectedModel(detail);
  if (rejected !== null) throw new ModelRejected(rejected || choice?.model || codexModel() || '');
  if (/not logged in|codex login|unauthorized|\b401\b/i.test(detail)) throw notLoggedIn('ChatGPT', detail);
  if (LIMIT_RE.test(detail)) throw limitReached('ChatGPT', planLimits);
  if (!compat && UNKNOWN_FLAG_RE.test(detail)) {
    return runCodex(bin, prompt, choice, ctx, true);
  }
  if (choice?.effort && /(?:reasoning[_ ]effort|effort).*(?:not supported|unsupported|invalid)|(?:unsupported|invalid).*effort/i.test(detail)) {
    return runCodex(bin, prompt, { ...choice, effort: undefined }, ctx, compat);
  }
  throw upstream('ChatGPT', detail || 'Codex terminó sin entregar una respuesta. Revisa el modelo y la conexión en Ajustes.');
}

/** Si tu plan no incluye el modelo pedido (o el de Codex por defecto), prueba con los de tu catálogo. */
async function runCodexFallback(bin: string, prompt: string, choice: AiChoice | undefined, ctx: RunContext): Promise<AiRunResult> {
  const first = choice?.model ? choice : { ...choice, model: codexWorking };
  try {
    return await runCodex(bin, prompt, first, ctx);
  } catch (error) {
    if (!(error instanceof ModelRejected)) throw error;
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

/** Extrae texto nuevo de un evento `stream-json` de Antigravity CLI. */
function agyStreamText(event: Record<string, unknown>): { delta?: string; snapshot?: string; model?: string; stats?: unknown; error?: unknown } {
  const model = typeof event.model === 'string' ? event.model : undefined;
  const stats = event.stats;
  const error = event.error;
  if (event.type === 'stream_event') {
    const inner = event.event as { delta?: { text?: unknown }; text?: unknown } | undefined;
    const d = typeof inner?.delta?.text === 'string' ? inner.delta.text : typeof inner?.text === 'string' ? inner.text : undefined;
    return { delta: d, model, stats, error };
  }
  if (event.type === 'content_block_delta' || event.type === 'text_delta' || event.type === 'message.delta') {
    const d = (event.delta as { text?: unknown } | undefined)?.text ?? event.delta ?? event.text;
    if (typeof d === 'string') return { delta: d, model, stats, error };
  }
  if (typeof event.delta === 'string') return { delta: event.delta, model, stats, error };
  if (typeof event.response === 'string') return { snapshot: event.response, model, stats, error };
  if (typeof event.result === 'string') return { snapshot: event.result, model, stats, error };
  const msg = event.message as { role?: string; content?: unknown } | undefined;
  if (msg?.role === 'assistant' || event.type === 'assistant' || event.type === 'message') {
    const content = msg?.content ?? event.content;
    if (typeof content === 'string') return { snapshot: content, model, stats, error };
    if (Array.isArray(content)) {
      const joined = content.map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).join('');
      if (joined) return { snapshot: joined, model, stats, error };
    }
  }
  return { model, stats, error };
}

const AGY_EFFORT_CLI = new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max']);

async function runAgy(bin: string, prompt: string, choice: AiChoice | undefined, ctx: RunContext, attempt = 0): Promise<AiRunResult> {
  const started = Date.now();
  const catalog = choice?.model ? (agyCatalog?.models.length ? agyCatalog.models : (await agyModels(bin)).models) : [];
  const slug = agyModelId(choice, catalog);
  const effort = choice?.effort && AGY_EFFORT_CLI.has(choice.effort) && (!slug || !splitAgyModel(slug).effort) ? choice.effort : undefined;
  const stream = attempt === 0;
  // El texto va en -p y la entrada se cierra enseguida: sin terminal, agy no debe esperar nada.
  const args = [
    '-p',
    `${SYSTEM_PROMPT}\n\n${prompt}`,
    '--output-format',
    stream ? 'stream-json' : 'json',
    ...(stream ? ['--disable-slash-commands'] : []),
    ...(stream && ctx.schemaFile ? ['--json-schema', ctx.schemaFile] : []),
    ...(stream && effort ? ['--effort', effort] : []),
    ...(slug ? ['--model', slug] : []),
  ];

  let streamedText = '';
  let used: string | undefined;
  let stats: unknown;
  let streamErr: unknown;
  const reader = lineReader((line) => {
    const event = tryJson(line);
    if (!event) return;
    const part = agyStreamText(event);
    if (part.model) used ??= part.model;
    if (part.stats) stats = part.stats;
    if (part.error) streamErr = part.error;
    if (part.delta) {
      streamedText += part.delta;
      ctx.onDelta(part.delta);
    } else if (part.snapshot) {
      if (part.snapshot.startsWith(streamedText)) {
        const extra = part.snapshot.slice(streamedText.length);
        streamedText = part.snapshot;
        if (extra) ctx.onDelta(extra);
      } else if (!streamedText) {
        streamedText = part.snapshot;
        ctx.onDelta(part.snapshot);
      }
    }
  });

  const out = await run(bin, args, {
    timeoutMs: RUN_TIMEOUT,
    cwd: ctx.cwd,
    key: ctx.key,
    onStdout: stream ? (c) => reader.push(c) : undefined,
  });
  reader.end();

  if (stream) {
    if (streamedText.trim()) {
      agySession = true;
      return {
        text: streamedText,
        model: used ?? slug ?? mainModel((stats as Record<string, unknown> | undefined)?.models),
        usage: geminiCliUsage(stats),
        ms: Date.now() - started,
      };
    }
    const errText = typeof streamErr === 'string' ? streamErr : streamErr && typeof streamErr === 'object' ? JSON.stringify(streamErr) : '';
    const detail = [errText, out.stderr, out.stdout].filter(Boolean).join(' ').trim();
    if (AUTH_RE.test(detail)) {
      agySession = false;
      agyCatalog = null;
      throw notLoggedIn('Gemini', detail);
    }
    if (LIMIT_RE.test(detail)) throw limitReached('tu cuenta de Google en Antigravity');
    if (UNKNOWN_FLAG_RE.test(detail) || !out.timedOut) {
      return runAgy(bin, prompt, choice, ctx, 1);
    }
  }

  const data = jsonIn(out.stdout);
  used = (data && typeof data.model === 'string' ? data.model : undefined) ?? slug ?? mainModel((data?.stats as Record<string, unknown> | undefined)?.models);
  const response = data && typeof data.response === 'string' ? data.response : '';
  if (response.trim()) {
    agySession = true;
    ctx.onDelta(response);
    return { text: response, model: used, usage: geminiCliUsage(data?.stats), ms: Date.now() - started };
  }
  const err = data?.error;
  const errText = typeof err === 'string' ? err : err && typeof err === 'object' ? JSON.stringify(err) : '';
  const detail = [errText, out.stderr, data ? '' : out.stdout].filter(Boolean).join(' ').trim();
  if (AUTH_RE.test(detail)) {
    agySession = false;
    agyCatalog = null;
    throw notLoggedIn('Gemini', detail);
  }
  if (LIMIT_RE.test(detail)) throw limitReached('tu cuenta de Google en Antigravity');
  if (!detail) throw upstream('Gemini', 'Antigravity terminó sin dar una respuesta. Actualízalo volviendo a ejecutar su instalador y prueba otra vez.');
  throw upstream('Gemini', detail);
}

/* ── Entrada ── */

const ollamaAborts = new Map<string, AbortController>();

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
  const prompt = buildPrompt(job);
  const schema = schemaFor(job);
  const temperature = job.task === 'info' ? 0.35 : job.task === 'picks' ? 0.45 : 0.65;
  if (provider === 'ollama') {
    const controller = new AbortController();
    ollamaAborts.set(key, controller);
    if (cancelRequested.has(key)) controller.abort();
    try {
      return await ollama(SYSTEM_PROMPT, prompt, choice, controller.signal, onDelta, { schema, temperature, task: job.task });
    } catch (error) {
      if (controller.signal.aborted) throw new Error(encodeBridgeError('UNKNOWN', 'cancelado'));
      throw new Error(encodeBridgeError('UPSTREAM', `Ollama: ${error instanceof Error ? error.message : String(error)}`));
    } finally {
      ollamaAborts.delete(key);
    }
  }
  if (provider === 'gateway' || provider === 'geminiKey') throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA se usa en la versión web.'));
  const spec = CLIS[provider];
  const bin = findBinary(spec.bin);
  if (!bin) throw new Error(encodeBridgeError('NOT_FOUND', `${spec.label} no está instalado en este equipo.`));
  try {
    const cwd = await emptyDir();
    const schemaFile = provider === 'claude' ? undefined : await schemaFileFor(cwd, job).catch(() => undefined);
    const ctx: RunContext = { key, cwd, onDelta, schemaFile };
    if (cancelRequested.has(key)) throw cancelledError();
    if (provider === 'claude') return await runClaude(bin, prompt, choice, ctx);
    if (provider === 'chatgpt') return await runCodexFallback(bin, prompt, choice, ctx);
    return await runAgy(bin, prompt, choice, ctx);
  } finally {
    cancelRequested.delete(key);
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
  ollamaAborts.get(streamId)?.abort();
}

/** Los últimos límites conocidos de tu plan (Codex: se leen de sus registros si hace falta). */
export async function aiLimits(provider: AiProviderId): Promise<AiLimits | null> {
  if (provider === 'chatgpt') return (await codexLimitsFor()) ?? lastLimits.get('chatgpt') ?? null;
  return lastLimits.get(provider) ?? null;
}

export function stopAi(): void {
  for (const [key, child] of running) {
    cancelled.add(key);
    child.kill();
  }
  running.clear();
  for (const controller of ollamaAborts.values()) controller.abort();
}
