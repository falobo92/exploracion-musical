import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiRun } from '../../src/main/ai';
import type { AiResult } from '../../src/shared/aiTasks';

vi.mock('electron', () => ({ shell: {} }));
const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));
vi.mock('node:fs', () => ({
  existsSync: () => true,
  readdirSync: () => [],
  readFileSync: () => 'model = "gpt-9"\nmodel_reasoning_effort = "xhigh"\n',
  promises: {
    mkdtemp: async () => '/tmp/atlas-ficticio',
    writeFile: async () => undefined,
    readFile: async () => '',
    unlink: async () => undefined,
  },
}));

/** Cada llamada responde lo que toque: eventos por stdout, texto por stderr y código de salida. */
type Turn = { out?: unknown[]; err?: string; code?: number };
let turns: Turn[] = [];
const calls: string[][] = [];

beforeEach(() => {
  calls.length = 0;
  spawn.mockReset().mockImplementation((_bin: string, args: string[]) => {
    calls.push(args);
    const turn = turns.shift() ?? {};
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    queueMicrotask(() => {
      if (turn.err) child.stderr.write(turn.err);
      for (const e of turn.out ?? []) child.stdout.write(`${JSON.stringify(e)}\n`);
      child.emit('close', turn.code ?? 0);
    });
    return child;
  });
});

const job = { task: 'ask' as const, input: { artist: 'A', title: 'B', question: '¿Cuándo?' } };
const run = (provider: 'claude' | 'chatgpt', model = '', effort = '') =>
  aiRun(provider, job, { model, effort }, undefined, () => undefined, vi.fn()) as Promise<AiResult>;
const flag = (args: string[], name: string) => args[args.indexOf(name) + 1];

const claudeOk: Turn = { out: [{ type: 'result', result: 'ok' }] };
const codexOk: Turn = { out: [{ type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }, { type: 'turn.completed' }] };

describe('Claude: sin tus ajustes y sin caer en tu modelo por defecto', () => {
  it('manda modelo y razonamiento de la app y no carga ajustes', async () => {
    turns = [claudeOk];
    await run('claude');
    expect(flag(calls[0], '--setting-sources')).toBe('');
    expect(flag(calls[0], '--model')).toBe('sonnet');
    expect(flag(calls[0], '--effort')).toBe('low');
    expect(calls[0]).not.toContain('--bare');
  });

  it('sin sesión prueba una sola vez con tus ajustes, y si tampoco, pide entrar', async () => {
    const out = { out: [{ type: 'result', is_error: true, result: 'Not logged in · Please run /login' }] };
    turns = [out, claudeOk];
    expect((await run('claude')).text).toBe('ok');
    expect(calls.map((args) => args.includes('--setting-sources'))).toEqual([true, false]);
    calls.length = 0;
    turns = [out, out];
    await expect(run('claude')).rejects.toThrow();
    expect(calls).toHaveLength(2);
  });

  it('una versión que no conoce los indicadores nuevos repite sin ellos, con el mismo modelo', async () => {
    turns = [{ err: "error: unknown option '--setting-sources'", code: 1 }, claudeOk];
    await run('claude', 'opus', 'high');
    expect(calls[1]).not.toContain('--setting-sources');
    expect(flag(calls[1], '--model')).toBe('opus');
    expect(flag(calls[1], '--effort')).toBe('high');
  });

  it('un modelo rechazado se cambia por Sonnet bajo; otros errores no se repiten', async () => {
    turns = [{ out: [{ type: 'result', is_error: true, result: "There's an issue with the selected model (opus)." }] }, claudeOk];
    await run('claude', 'opus', 'high');
    expect(flag(calls[1], '--model')).toBe('sonnet');
    expect(flag(calls[1], '--effort')).toBe('low');
    calls.length = 0;
    turns = [{ out: [{ type: 'result', is_error: true, result: 'API Error: 500, the model is overloaded' }] }];
    await expect(run('claude', 'opus', 'high')).rejects.toThrow('overloaded');
    expect(calls).toHaveLength(1);
  });

  it('avisa si se cortó por el tope de tokens', async () => {
    turns = [{ out: [{ type: 'result', result: 'a medias', stop_reason: 'max_tokens' }] }];
    expect((await run('claude')).truncated).toBe(true);
  });
});

describe('Codex: aislado de tu configuración', () => {
  it('ignora tu configuración y la web, y fija modelo y razonamiento', async () => {
    turns = [codexOk];
    const res = await run('chatgpt');
    expect(calls[0]).toEqual(expect.arrayContaining(['--ignore-user-config', 'web_search="disabled"', 'plugins', 'apps']));
    expect(flag(calls[0], '-m')).toBe('gpt-9');
    expect(calls[0]).toContain('model_reasoning_effort=low');
    expect(res.truncated).toBeUndefined();
  });

  it('solo un argumento desconocido activa el reintento compatible', async () => {
    turns = [{ err: "error: unexpected argument '--ignore-user-config' found", code: 2 }, codexOk];
    await run('chatgpt');
    expect(calls[1]).not.toContain('--ignore-user-config');
    expect(calls[1]).toContain('model_reasoning_effort=low');
    calls.length = 0;
    turns = [{ out: [{ type: 'turn.failed', error: { message: 'stream disconnected: 503 --model' } }], code: 1 }];
    await expect(run('chatgpt')).rejects.toThrow('503');
    expect(calls).toHaveLength(1);
  });

  it('texto de un proceso cortado queda marcado como incompleto', async () => {
    turns = [{ out: [codexOk.out![0]], code: 1 }];
    expect((await run('chatgpt')).truncated).toBe(true);
  });
});
