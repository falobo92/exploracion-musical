import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { agyLimitsFromText, geminiCliUsage, reportsLimits } from '@shared/aiUsage';
import { sanitizeJob } from '@shared/aiTasks';
import { aiRun } from '../../src/main/ai';

vi.mock('electron', () => ({ shell: {} }));
const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));
vi.mock('node:fs', () => ({
  existsSync: () => true,
  readdirSync: () => [],
  promises: { mkdtemp: async () => '/tmp/atlas-ficticio' },
}));

describe('Antigravity de escritorio con un proceso simulado', () => {
  const choice = { model: 'gemini-helium', effort: 'xhigh' };
  const text = '{"picks":[{"artist":"Keivan Saket","title":"Flight of Imagination"}]}';

  function simulate(events: unknown[], signedIn = true) {
    const prompts: string[][] = [];
    const chunks: string[] = [];
    let beforeClose = '';
    spawn.mockReset().mockImplementation((_bin: string, args: string[]) => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
      queueMicrotask(() => {
        if (args[0] === 'models') child.stdout.write('gemini-helium-xhigh\ngemini-4-carbon-low\n');
        else if (args[0] === 'login') {
          if (!signedIn) child.stderr.write("Error: not signed in; run 'agy login' to sign in\n");
        } else {
          prompts.push(args);
          const output = events.map((e) => JSON.stringify(e)).join('\n') + '\n';
          for (let i = 0; i < output.length; i += 13) child.stdout.write(output.slice(i, i + 13));
          beforeClose = chunks.join('');
        }
        child.emit('close', args[0] === 'login' && !signedIn ? 1 : 0);
      });
      return child;
    });
    return {
      prompts, chunks, beforeClose: () => beforeClose,
      async run(catalogCompletion: boolean, selected = choice) {
        const job = sanitizeJob({ task: 'picks', input: { text: 'Música de Irán', country: 'IR', popularity: 'hidden', count: 50, catalogCompletion } })!;
        expect(job.input).toMatchObject({ count: 50, catalogCompletion });
        return aiRun('gemini', job, selected, 'test-iran', (chunk) => chunks.push(chunk), vi.fn());
      },
    };
  }

  // Primero, antes de que otra prueba deje la sesión como vista.
  it('sin sesión no lanza ninguna tarea: abriría otro acceso de Google mientras estás entrando', async () => {
    const cli = simulate([], false);
    await expect(cli.run(true)).rejects.toThrow(/Gemini/);
    expect(cli.prompts).toHaveLength(0);
    expect(spawn.mock.calls.map(([, args]) => args)).toEqual([['login', '--status']]);
  });

  it('pide solo ocho propuestas con apoyo de catálogos y entrega el resultado único antes del cierre', async () => {
    const cli = simulate([{ event: 'result', result: { status: 'SUCCESS', response: text } }]);
    expect(await cli.run(true)).toMatchObject({ text, model: 'gemini-helium-xhigh' });
    expect(cli.prompts).toHaveLength(1);
    const [args] = cli.prompts;
    expect(args[1]).toContain('hasta 8 canciones');
    expect(args[1]).toContain('Irán');
    expect(args).toContain('gemini-helium-xhigh');
    expect(args).not.toContain('--effort');
    expect(cli.beforeClose()).toBe(text);
    expect(cli.chunks).toEqual([text]);
  });

  it('mantiene el cupo completo sin catálogos y no duplica los fragmentos ya entregados', async () => {
    const cli = simulate([
      { event: 'step_update', step_update: { step_type: 'agent_response', text_delta: text.slice(0, 10) } },
      { event: 'result', result: { status: 'SUCCESS', response: text } },
    ]);
    expect(await cli.run(false, { model: '', effort: 'low' })).toMatchObject({ text, model: 'gemini-4-carbon-low' });
    expect(cli.prompts[0][1]).toContain('hasta 30 canciones');
    expect(cli.chunks).toEqual([text.slice(0, 10), text.slice(10)]);
  });

  it('respeta el error final sin repetir la petición ni confundir la entrada con un error de cuenta', async () => {
    const cli = simulate([
      { event: 'step_update', step_update: { step_type: 'user_input', text_delta: 'Login Quota' } },
      { event: 'result', result: { status: 'ERROR', response: text, error: 'modelo no disponible' } },
    ]);
    await expect(cli.run(true)).rejects.toThrow('modelo no disponible');
    expect(cli.prompts).toHaveLength(1);
    expect(cli.chunks).toEqual([]);
  });

  it('un reintento de formato comparte el plazo original de 150 segundos', async () => {
    vi.useFakeTimers();
    try {
      const cli = simulate([]);
      const first = Object.assign(new EventEmitter(), { stderr: new PassThrough() });
      const kill = vi.fn(() => second.emit('close', null));
      const second: EventEmitter = Object.assign(new EventEmitter(), { kill });
      spawn.mockReturnValueOnce(first).mockReturnValueOnce(second);
      const failure = expect(cli.run(true, { model: '', effort: 'medium' })).rejects.toThrow('tiempo de espera');
      await vi.advanceTimersByTimeAsync(10_000);
      first.stderr.write('unknown flag: --disable-slash-commands');
      first.emit('close', 1);
      await vi.advanceTimersByTimeAsync(139_999);
      expect(spawn).toHaveBeenCalledTimes(2);
      expect(spawn.mock.calls[1][1]).toContain('json');
      expect(kill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await failure;
      expect(kill).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Antigravity: reintento sin streaming', () => {
  it('no relanza si se agotó el tiempo', async () => {
    const { agyShouldRetry } = await import('../../src/main/ai');
    expect(agyShouldRetry(5_000, true)).toBe(false);
    expect(agyShouldRetry(149_000, true)).toBe(false);
  });

  it('solo se reintenta mientras quede margen', async () => {
    const { agyShouldRetry } = await import('../../src/main/ai');
    expect(agyShouldRetry(3_000, false)).toBe(true);
    expect(agyShouldRetry(125_000, false)).toBe(false);
  });
});

describe('Antigravity 1.x: eventos stream-json, tokens y cuotas', () => {
  it('extrae modelo, deltas progresivos, respuesta final, errores y uso del protocolo agy', async () => {
    const { agyStreamText } = await import('../../src/main/ai');

    expect(agyStreamText({ event: 'init', init: { model: 'gemini-4-hydrogen-low' } })).toEqual({
      model: 'gemini-4-hydrogen-low',
    });

    // Ignora pasos de usuario y herramientas (como search_web en modo escena).
    expect(agyStreamText({ event: 'step_update', step_update: { step_index: 0, step_type: 'user_input', state: 'DONE' } })).toEqual({ error: undefined });
    expect(agyStreamText({ event: 'step_update', step_update: { step_index: 2, step_type: 'tool', tool_name: 'search_web', state: 'DONE' } })).toEqual({ error: undefined });

    // Delta de texto en agent_response.
    expect(
      agyStreamText({
        event: 'step_update',
        step_update: {
          step_index: 3,
          state: 'ACTIVE',
          step_type: 'agent_response',
          text_delta: '{"description":{"summary":"Hola',
        },
      }),
    ).toMatchObject({ delta: '{"description":{"summary":"Hola', stepIndex: 3 });

    // Resultado final con response y usage.
    const res = agyStreamText({
      event: 'result',
      result: {
        status: 'SUCCESS',
        response: '{"title":"Ok"}\n',
        usage: { input_tokens: 13386, output_tokens: 1931, thinking_tokens: 929, cache_read_tokens: 4000, total_tokens: 15317 },
      },
    });
    expect(res.final).toBe('{"title":"Ok"}\n');
    expect(res.status).toBe('SUCCESS');
    expect(geminiCliUsage(res.usage)).toEqual({ input: 13386, output: 1931, cached: 4000 });

    // Resultado con structured_output si response viniera vacío.
    const structured = agyStreamText({
      event: 'result',
      result: { status: 'SUCCESS', response: '', structured_output: { title: 'Prueba' } },
    });
    expect(structured.final).toBe('{"title":"Prueba"}');

    // Resultado de error explícito.
    const err = agyStreamText({
      event: 'result',
      result: { status: 'ERROR', response: '', error: 'invalid model selection' },
    });
    expect(err.status).toBe('ERROR');
    expect(err.error).toBe('invalid model selection');
  });

  it('mantiene compatibilidad con el formato legacy stats.models de Gemini CLI', () => {
    expect(
      geminiCliUsage({
        models: {
          'gemini-2.5-flash': { tokens: { prompt: 1200, candidates: 300, thoughts: 50, cached: 200 } },
        },
      }),
    ).toEqual({ input: 1200, output: 350, cached: 200 });
  });

  it('lee cuotas de `agy usage` y activa el reporte de límites para gemini', () => {
    expect(reportsLimits('gemini')).toBe(true);
    const sample = `Quota:
Gemini Models          Weekly Limit Remaining     61%   2026-12-22 01:49 -03
Gemini Models          Five Hour Limit Remaining  37%   2026-12-20 19:38 -03
Claude and GPT models  Weekly Limit Remaining     100%`;
    const limits = agyLimitsFromText(sample, 1_000_000);
    expect(limits?.provider).toBe('gemini');
    expect(limits?.windows).toHaveLength(2);
    expect(limits?.windows[0]).toMatchObject({ label: 'Sesión de 5 horas', usedPct: 63 });
    expect(limits?.windows[1]).toMatchObject({ label: 'Semana', usedPct: 39 });
    expect(limits?.windows[0].resetsAt).toBe(Date.parse('2026-12-20T19:38:00-03:00'));
  });
});
