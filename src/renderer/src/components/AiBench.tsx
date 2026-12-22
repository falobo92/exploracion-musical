import { create } from 'zustand';
import { resolveChoice } from '@shared/aiModels';
import type { AiProviderStatus } from '@shared/types';
import { BENCH_REQUESTS, benchProvider, type BenchResult } from '@/lib/aiBench';
import { bridge } from '@/platform/bridge';
import { useSettings } from '@/stores/settings';
import { Button, Spinner } from './ui';

interface BenchState {
  /** La IA que se está probando y cuántas peticiones lleva. */
  running: { id: string; done: number } | null;
  results: Record<string, BenchResult>;
}

// Fuera del componente: la prueba sigue aunque salgas de Ajustes.
const useBench = create<BenchState>(() => ({ running: null, results: {} }));
let stopper: AbortController | null = null;

let counter = 0;
async function run(provider: AiProviderStatus): Promise<void> {
  if (useBench.getState().running) return;
  const abort = (stopper = new AbortController());
  useBench.setState({ running: { id: provider.id, done: 0 } });
  const choice = resolveChoice(provider, useSettings.getState().aiChoices[provider.id]);
  const save = (result: BenchResult) => useBench.setState((s) => ({ results: { ...s.results, [provider.id]: result } }));
  const result = await benchProvider(
    {
      ask: async (job, signal) => {
        const id = `bench${Date.now().toString(36)}${counter++}`;
        const cancel = () => void bridge.ai.cancel(id).catch(() => undefined);
        signal?.addEventListener('abort', cancel, { once: true });
        try {
          return await bridge.ai.run(job, provider.id, choice, id);
        } finally {
          signal?.removeEventListener('abort', cancel);
        }
      },
      search: (query) => bridge.ytm.search(query, { limit: 8, kinds: ['song', 'video'] }),
    },
    (done, partial) => {
      useBench.setState({ running: { id: provider.id, done } });
      save(partial);
    },
    abort.signal,
  );
  if (!abort.signal.aborted) save(result);
  useBench.setState({ running: null });
}

const percent = (r: BenchResult) => (r.proposed ? Math.round((r.found / r.proposed) * 100) : 0);

function summary(r: BenchResult): string {
  if (!r.answered) return r.error ?? 'No respondió';
  const each = Math.round(r.found / r.answered);
  return [
    `${percent(r)} % de sus canciones existen`,
    `unas ${each} por búsqueda`,
    `${(r.ms / 1000).toFixed(r.ms < 10_000 ? 1 : 0)} s`,
    r.answered < BENCH_REQUESTS.length ? `respondió ${r.answered} de ${BENCH_REQUESTS.length}` : '',
    r.model?.replace(/^[^/]+\//, '') ?? '',
  ]
    .filter(Boolean)
    .join(', ');
}

/** Ajustes › IA: las mismas seis peticiones a cada IA conectada, para elegir con datos. */
export function AiBench({ providers }: { providers: AiProviderStatus[] }) {
  const running = useBench((s) => s.running);
  const results = useBench((s) => s.results);
  return (
    <div className="mt-4 border-t border-line pt-4">
      <div className="text-[15px] font-semibold text-ink">Comparar modelos</div>
      <p className="mt-0.5 max-w-[560px] text-[14px] leading-relaxed text-ink-3">
        Pide {BENCH_REQUESTS.length} búsquedas a la IA y comprueba en YouTube Music cuántas de sus canciones existen. Gasta {BENCH_REQUESTS.length} consultas de tu cupo (en los de pago, unos centavos como mucho).
      </p>
      <ul className="mt-2">
        {providers.map((p) => {
          const mine = running?.id === p.id;
          const result = results[p.id];
          return (
            <li key={p.id} className="flex items-center justify-between gap-4 border-b border-line py-2.5">
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-ink">{p.label}</div>
                <p role="status" className="text-[13px] leading-relaxed text-ink-2 empty:hidden">
                  {mine ? `Probando ${Math.min(running.done + 1, BENCH_REQUESTS.length)} de ${BENCH_REQUESTS.length}…` : result ? summary(result) : ''}
                </p>
              </div>
              {mine ? (
                <Button size="sm" variant="ghost" icon={<Spinner size={13} />} onClick={() => stopper?.abort()}>
                  Detener
                </Button>
              ) : (
                <Button size="sm" variant="ghost" disabled={Boolean(running)} onClick={() => void run(p)}>
                  {result ? 'Repetir' : 'Probar'}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
