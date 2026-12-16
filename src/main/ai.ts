import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, promises as fs, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shell } from 'electron';
import { encodeBridgeError } from '@shared/bridge';
import { PLAN_SCHEMA, buildPlanPrompt, parsePlan, type PlanPromptContext } from '@shared/aiPlan';
import type { AiPlan, AiPlanRequest, AiProviderId, AiProviderStatus, AiStatus } from '@shared/types';
import { tierArgs } from '@shared/aiModels';

/**
 * Tu IA con TU cuenta, sin claves ni variables de entorno.
 *
 * La app no habla con los servidores de Anthropic, OpenAI o Google por su cuenta: ejecuta en tu
 * equipo las herramientas oficiales de línea de comandos en las que tú iniciaste sesión
 *   · Claude  → Claude Code (`claude -p`, modo sin interfaz documentado)
 *   · ChatGPT → Codex CLI con «Sign in with ChatGPT» (`codex exec`)
 *   · Gemini  → Gemini CLI con tu cuenta de Google (`gemini -p`)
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

export const CLIS: Record<CliId, CliSpec> = {
  claude: { bin: 'claude', label: 'Claude', install: 'npm install -g @anthropic-ai/claude-code' },
  chatgpt: { bin: 'codex', label: 'ChatGPT', install: 'npm install -g @openai/codex' },
  gemini: { bin: 'gemini', label: 'Gemini', install: 'npm install -g @google/gemini-cli' },
};

const IS_WIN = process.platform === 'win32';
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

function geminiHome(): string {
  return path.join(process.env.GEMINI_CLI_HOME ?? os.homedir(), '.gemini');
}

async function cliStatus(id: CliId): Promise<AiProviderStatus> {
  const spec = CLIS[id];
  const base: AiProviderStatus = { id, label: spec.label, installed: false, signedIn: false, install: spec.install };
  const bin = findBinary(spec.bin);
  if (!bin) return base;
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
    } else {
      // Gemini no tiene «auth status»: la sesión de Google queda guardada en este archivo.
      status.signedIn = existsSync(path.join(geminiHome(), 'oauth_creds.json'));
      if (status.signedIn) status.account = 'Cuenta de Google';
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
    // Gemini: en la terminal elige «Sign in with Google»; la sesión queda guardada para el modo sin interfaz.
    openTerminal(bin, []);
    await waitFor(async () => existsSync(path.join(geminiHome(), 'oauth_creds.json')));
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

function notLoggedIn(label: string): Error {
  return new Error(encodeBridgeError('NOT_LOGGED_IN', `No hay sesión iniciada en ${label}. Conéctala en Ajustes → Inteligencia artificial.`));
}

function upstream(label: string, detail: string): Error {
  const clean = detail.replace(/\s+/g, ' ').trim().slice(0, 240);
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
    if (/log ?in|credential|auth/i.test(message) || data.api_error === 'no_credential') throw notLoggedIn('Claude');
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

async function planWithCodex(bin: string, prompt: string, cwd: string, tier?: string): Promise<AiPlan> {
  const schemaPath = path.join(cwd, 'plan.schema.json');
  await fs.writeFile(schemaPath, JSON.stringify(PLAN_SCHEMA), 'utf8');
  const args = ['exec', ...tierArgs('chatgpt', tier), '--json', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '--output-schema', schemaPath, '-C', cwd, '-'];
  const out = await run(bin, args, { input: `${SYSTEM_PROMPT}\n\n${prompt}`, timeoutMs: PLAN_TIMEOUT, cwd, key: 'chatgpt' });
  let text = '';
  let error = '';
  let model: string | undefined;
  for (const line of out.stdout.split(/\r?\n/)) {
    const event = tryJson(line);
    if (!event) continue;
    if (typeof event.model === 'string') model = event.model;
    const item = event.item as Record<string, unknown> | undefined;
    if (event.type === 'item.completed' && item?.type === 'agent_message' && typeof item.text === 'string') text = item.text;
    if (event.type === 'turn.failed' || event.type === 'error') {
      const e = (event.error as Record<string, unknown> | undefined)?.message ?? event.message;
      if (typeof e === 'string') error = e;
    }
  }
  if (text) return { ...parsePlan(text), model: model ?? codexModel() };
  const detail = error || out.stderr || out.stdout;
  if (/not logged in|codex login|unauthorized|401/i.test(detail)) throw notLoggedIn('ChatGPT');
  throw upstream('ChatGPT', detail);
}

async function planWithGemini(bin: string, prompt: string, cwd: string, tier?: string): Promise<AiPlan> {
  const args = [...tierArgs('gemini', tier), '-o', 'json', '--approval-mode', 'plan', '--skip-trust', '-p', ''];
  // GOOGLE_GENAI_USE_GCA: usa la sesión de Google ya guardada (la del inicio de sesión en la terminal).
  const out = await run(bin, args, { input: `${SYSTEM_PROMPT}\n\n${prompt}`, timeoutMs: PLAN_TIMEOUT, cwd, key: 'gemini', env: { GOOGLE_GENAI_USE_GCA: 'true' } });
  const data = tryJson(out.stdout);
  if (data && typeof data.response === 'string' && data.response.trim()) {
    const stats = data.stats as Record<string, unknown> | undefined;
    return { ...parsePlan(data.response), model: mainModel(stats?.models) };
  }
  const err = tryJson(out.stderr) ?? data;
  const message = String((err?.error as Record<string, unknown> | undefined)?.message ?? out.stderr ?? '');
  if (out.code === 41 || /auth|log ?in|authorization/i.test(message)) throw notLoggedIn('Gemini');
  throw upstream('Gemini', message);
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
    provider === 'claude' ? planWithClaude(bin, prompt, cwd, level) : provider === 'chatgpt' ? planWithCodex(bin, prompt, cwd, level) : planWithGemini(bin, prompt, cwd, level);
  if (!tier) return ask();
  try {
    return await ask(tier);
  } catch (error) {
    // Una versión antigua de la herramienta puede no conocer el modelo pedido: se reintenta con el suyo.
    if (/NOT_LOGGED_IN/.test(String(error instanceof Error ? error.message : error))) throw error;
    return ask();
  }
}

export function stopAi(): void {
  for (const child of running.values()) child.kill();
  running.clear();
}
