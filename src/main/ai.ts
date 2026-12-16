import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, promises as fs, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shell } from 'electron';
import { encodeBridgeError } from '@shared/bridge';
import { PLAN_SCHEMA, buildPlanPrompt, parsePlan, type PlanPromptContext } from '@shared/aiPlan';
import type { AiPlan, AiPlanRequest, AiProviderId, AiProviderStatus, AiStatus } from '@shared/types';
import { modelLabel, parseAgyModels, readableDetail, rejectedModel, tierArgs } from '@shared/aiModels';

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
const PLAN_TIMEOUT = 180_000;
const SYSTEM_PROMPT =
  'Eres el curador musical de una app personal de descubrimiento. Respondes solo con el objeto JSON pedido, en español, sin markdown ni texto adicional. No uses herramientas.';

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
  stdout: string;
  stderr: string;
}

const running = new Map<string, ChildProcess>();

function run(bin: string, args: string[], options: { input?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; cwd?: string; key?: string } = {}): Promise<RunResult> {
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
    const timer = setTimeout(() => child.kill(), options.timeoutMs ?? 15_000);
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (options.key && running.get(options.key) === child) running.delete(options.key);
      resolve({ code, stdout, stderr });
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

/* ───────────────────────── Pedir un plan ───────────────────────── */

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

async function planWithClaude(bin: string, prompt: string, cwd: string, tier?: string, withSchema = true): Promise<AiPlan> {
  const args = [
    ...tierArgs('claude', tier),
    '-p',
    '--output-format', 'json',
    '--tools', '',
    '--permission-mode', 'dontAsk',
    '--no-session-persistence',
    '--disable-slash-commands',
    '--strict-mcp-config',
    '--effort', 'low',
    '--system-prompt', SYSTEM_PROMPT,
  ];
  if (withSchema && !launcherFor(bin).shell) args.push('--json-schema', JSON.stringify(PLAN_SCHEMA));
  const out = await run(bin, args, { input: prompt, timeoutMs: PLAN_TIMEOUT, cwd, key: 'claude' });
  const data = tryJson(out.stdout);
  if (!data) {
    if (withSchema && out.code !== 0) return planWithClaude(bin, prompt, cwd, tier, false);
    throw upstream('Claude', out.stderr || out.stdout);
  }
  if (data.is_error === true) {
    const message = String(data.result ?? data.api_error ?? '');
    if (AUTH_RE.test(message) || data.api_error === 'no_credential') throw notLoggedIn('Claude', message);
    throw upstream('Claude', message);
  }
  const model = mainModel(data.modelUsage);
  if (data.structured_output && typeof data.structured_output === 'object') return { ...parsePlan(data.structured_output), model };
  return { ...parsePlan(String(data.result ?? '')), model };
}

/** El modelo que tienes configurado en Codex (~/.codex/config.toml), si lo fijaste. */
function codexModel(): string | undefined {
  try {
    const home = process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
    const text = readFileSync(path.join(home, 'config.toml'), 'utf8');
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
    const home = process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
    const data = JSON.parse(readFileSync(path.join(home, 'models_cache.json'), 'utf8')) as unknown;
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

/** Tu plan de ChatGPT no incluye ese modelo (p. ej. el que Codex trae por defecto). */
class ModelRejected extends Error {
  constructor(readonly model: string) {
    super(model);
  }
}

/** El modelo que sí funcionó con tu cuenta después de un rechazo (dura lo que la app esté abierta). */
let codexWorking: string | undefined;

async function planWithCodex(bin: string, prompt: string, cwd: string, tier?: string, model?: string): Promise<AiPlan> {
  const schemaPath = path.join(cwd, 'plan.schema.json');
  await fs.writeFile(schemaPath, JSON.stringify(PLAN_SCHEMA), 'utf8');
  const args = ['exec', ...(model ? ['-m', model] : []), ...tierArgs('chatgpt', tier), '--json', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '--output-schema', schemaPath, '-C', cwd, '-'];
  const out = await run(bin, args, { input: `${SYSTEM_PROMPT}\n\n${prompt}`, timeoutMs: PLAN_TIMEOUT, cwd, key: 'chatgpt' });
  let text = '';
  let error = '';
  let used: string | undefined;
  for (const line of out.stdout.split(/\r?\n/)) {
    const event = tryJson(line);
    if (!event) continue;
    if (typeof event.model === 'string') used = event.model;
    const item = event.item as Record<string, unknown> | undefined;
    if (event.type === 'item.completed' && item?.type === 'agent_message' && typeof item.text === 'string') text = item.text;
    if (event.type === 'turn.failed' || event.type === 'error') {
      const e = (event.error as Record<string, unknown> | undefined)?.message ?? event.message;
      if (typeof e === 'string') error = e;
    }
  }
  if (text) return { ...parsePlan(text), model: used ?? model ?? codexModel() };
  const detail = error || out.stderr || out.stdout;
  const rejected = rejectedModel(detail);
  if (rejected !== null) throw new ModelRejected(rejected || model || codexModel() || '');
  if (/not logged in|codex login|unauthorized|\b401\b/i.test(detail)) throw notLoggedIn('ChatGPT', detail);
  throw upstream('ChatGPT', detail);
}

/** Si tu plan no incluye el modelo por defecto de Codex, prueba con los de tu catálogo. */
async function planWithCodexFallback(bin: string, prompt: string, cwd: string, tier?: string): Promise<AiPlan> {
  try {
    return await planWithCodex(bin, prompt, cwd, tier, codexWorking);
  } catch (error) {
    if (!(error instanceof ModelRejected)) throw error;
    const tried = new Set([error.model, codexWorking].filter(Boolean) as string[]);
    for (const candidate of codexCatalog().filter((slug) => !tried.has(slug)).slice(0, 3)) {
      try {
        const plan = await planWithCodex(bin, prompt, cwd, tier, candidate);
        codexWorking = candidate;
        return plan;
      } catch (next) {
        if (!(next instanceof ModelRejected)) throw next;
        tried.add(candidate);
      }
    }
    const name = modelLabel(error.model) ?? 'el modelo';
    throw new FinalError(
      encodeBridgeError(
        'UPSTREAM',
        `Tu plan de ChatGPT no incluye ${name}, el que Codex usa por defecto. Actualiza Codex (npm install -g @openai/codex@latest), ábrelo en una terminal con «codex» y elige otro modelo con /model.`,
      ),
    );
  }
}

/** El primer objeto JSON del texto (por si la herramienta escribe algo antes o después). */
function jsonIn(text: string): Record<string, unknown> | null {
  const direct = tryJson(text);
  if (direct) return direct;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? tryJson(text.slice(start, end + 1)) : null;
}

async function planWithAgy(bin: string, prompt: string, cwd: string, model?: string, withSchema = true): Promise<AiPlan> {
  // El texto va en -p y la entrada se cierra enseguida: sin terminal, agy no debe esperar nada.
  const args = ['-p', `${SYSTEM_PROMPT}\n\n${prompt}`, '--output-format', 'json'];
  if (withSchema) {
    const schemaPath = path.join(cwd, 'plan.schema.json');
    await fs.writeFile(schemaPath, JSON.stringify(PLAN_SCHEMA), 'utf8');
    args.push('--json-schema', schemaPath);
  }
  const slug = typeof model === 'string' && /^[a-z0-9][\w.-]{1,80}$/i.test(model) ? model : undefined;
  if (slug) args.push('--model', slug);
  const out = await run(bin, args, { timeoutMs: PLAN_TIMEOUT, cwd, key: 'gemini' });
  const data = jsonIn(out.stdout);
  const used = (data && typeof data.model === 'string' ? data.model : undefined) ?? slug;
  if (data?.structured_output && typeof data.structured_output === 'object') {
    agySession = true;
    return { ...parsePlan(data.structured_output), model: used };
  }
  if (data && typeof data.response === 'string' && data.response.trim()) {
    agySession = true;
    return { ...parsePlan(data.response), model: used };
  }
  const err = data?.error;
  const errText = typeof err === 'string' ? err : err && typeof err === 'object' ? JSON.stringify(err) : '';
  const detail = [errText, out.stderr, data ? '' : out.stdout].filter(Boolean).join(' ').trim();
  if (withSchema && out.code !== 0 && /schema/i.test(detail)) return planWithAgy(bin, prompt, cwd, model, false);
  if (AUTH_RE.test(detail)) {
    agySession = false;
    agyCatalog = null;
    throw notLoggedIn('Gemini', detail);
  }
  if (/quota|rate.?limit|resource.?exhausted|\b429\b/i.test(detail)) {
    throw new FinalError(encodeBridgeError('UPSTREAM', 'Llegaste al límite de uso de tu cuenta de Google en Antigravity por ahora. Prueba más tarde o elige otro modelo en Ajustes.'));
  }
  if (!detail) throw upstream('Gemini', 'Antigravity terminó sin dar una respuesta. Actualízalo volviendo a ejecutar su instalador y prueba otra vez.');
  throw upstream('Gemini', detail);
}

export async function aiPlan(
  provider: AiProviderId,
  request: AiPlanRequest,
  ctx: PlanPromptContext,
  ollamaPlan: () => Promise<AiPlan>,
  tier?: string,
): Promise<AiPlan> {
  if (provider === 'ollama') return ollamaPlan();
  if (provider === 'gateway' || provider === 'geminiKey') throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA se usa en la versión web.'));
  const spec = CLIS[provider];
  const bin = findBinary(spec.bin);
  if (!bin) throw new Error(encodeBridgeError('NOT_FOUND', `${spec.label} no está instalado en este equipo.`));
  const prompt = buildPlanPrompt(request, ctx);
  const cwd = await emptyDir();
  const ask = (level?: string) =>
    provider === 'claude' ? planWithClaude(bin, prompt, cwd, level) : provider === 'chatgpt' ? planWithCodexFallback(bin, prompt, cwd, level) : planWithAgy(bin, prompt, cwd, level);
  if (!tier) return ask();
  try {
    return await ask(tier);
  } catch (error) {
    // Una versión antigua de la herramienta puede no conocer el modelo pedido: se reintenta con el suyo.
    if (error instanceof FinalError) throw error;
    return ask();
  }
}

export function stopAi(): void {
  for (const child of running.values()) child.kill();
  running.clear();
}
