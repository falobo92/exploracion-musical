import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { api, ApiError } from '@/platform/api';
import { bridge } from '@/platform/bridge';
import type { GeminiKeyStatus } from '@/platform/webBridge';
import { useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { geminiFamily, type ModelTier } from '@shared/aiModels';
import { ModelPicker } from './ModelPicker';
import { Button, Spinner } from './ui';

const KEY_PAGE = 'https://aistudio.google.com/apikey';

/**
 * Ajustes › IA › Gemini (solo versión web): pegar, cambiar o quitar tu clave gratis de
 * Google AI Studio y elegir el modelo. La clave va directo al servidor y nunca vuelve al navegador.
 */
export function GeminiKeySettings({ configured }: { configured: boolean }) {
  const [status, setStatus] = useState<GeminiKeyStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const model = useSettings((s) => s.geminiModel);

  useEffect(() => {
    let alive = true;
    api<GeminiKeyStatus>('ai/gemini')
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [configured]);

  const apply = async (next: GeminiKeyStatus, toast: string) => {
    setStatus(next);
    setKey('');
    setEditing(false);
    await useAccounts.getState().refreshAi();
    useUi.getState().toast(toast, 'success');
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!key.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api<GeminiKeyStatus>('ai/gemini', { body: { action: 'save', key: key.trim() } });
      if (!useSettings.getState().aiProvider || useSettings.getState().aiProvider === 'gateway') useSettings.getState().set({ aiProvider: 'geminiKey' });
      await apply(next, 'Clave de Gemini guardada. Ya puedes explorar con IA.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'No pude guardarla. Revisa tu conexión.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await apply(await api<GeminiKeyStatus>('ai/gemini', { body: { action: 'remove' } }), 'Clave de Gemini quitada.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'No pude quitarla.');
    } finally {
      setBusy(false);
    }
  };

  const openKeyPage = () => void bridge.system.openExternal(KEY_PAGE);
  const showForm = !configured || editing;
  const models = status?.models ?? [];
  const FAMILY: Record<ModelTier, { label: string; hint: string }> = {
    best: { label: 'Pro', hint: 'el más avanzado. Escribe mejor, pero tarda más y la cuota gratis alcanza para pocas exploraciones al día.' },
    balanced: { label: 'Flash', hint: 'equilibrado y rápido; el recomendado.' },
    fast: { label: 'Flash-Lite', hint: 'el más rápido, con la cuota gratis más amplia.' },
  };
  const options = [
    { id: '', label: 'Automático', hint: models[0] ? `Usa ${models[0].label}, rápido y con buena cuota gratis.` : 'El mejor disponible para tu clave.' },
    ...(['best', 'balanced', 'fast'] as const).flatMap((family) => {
      const m = models.find((x) => geminiFamily(x.id) === family);
      return m ? [{ id: m.id, label: FAMILY[family].label, hint: `${m.label}: ${FAMILY[family].hint}` }] : [];
    }),
  ];

  return (
    <div className="mt-2 space-y-2.5">
      {configured && !editing && (
        <>
          {models.length > 1 && (
            <ModelPicker
              label="Modelo de Gemini"
              value={options.some((o) => o.id === model) ? model : ''}
              options={options}
              onChange={(v) => useSettings.getState().set({ geminiModel: v })}
              note="Gratis con tu clave; si se acaba la cuota del día, la app prueba sola con otro modelo."
            />
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
            {status?.source === 'env' ? (
              <span className="text-ink-3">La clave viene de la variable GEMINI_API_KEY del proyecto en Vercel.</span>
            ) : (
              <>
                <button type="button" className="text-accent hover:underline" onClick={() => setEditing(true)}>
                  Cambiar clave
                </button>
                <button type="button" className="text-ink-3 hover:text-ink hover:underline disabled:opacity-50" disabled={busy} onClick={() => void remove()}>
                  Quitar clave
                </button>
              </>
            )}
            <button type="button" className="inline-flex items-center gap-1 text-ink-3 hover:text-ink hover:underline" onClick={openKeyPage}>
              Ver mis claves y límites <ExternalLink size={11} aria-hidden />
            </button>
          </div>
        </>
      )}

      {showForm && (
        <form onSubmit={(e) => void save(e)} className="rounded-lg border border-line bg-sunken/50 p-3.5">
          <ol className="list-decimal space-y-1 pl-4 text-[12.5px] leading-relaxed text-ink-2">
            <li>
              Abre{' '}
              <button type="button" className="inline-flex items-center gap-1 font-medium text-accent hover:underline" onClick={openKeyPage}>
                Google AI Studio <ExternalLink size={11} aria-hidden />
              </button>{' '}
              con tu cuenta de Google y pulsa «Create API key». No pide tarjeta.
            </li>
            <li>Copia la clave y pégala aquí. Se guarda en tu Redis privado; esta página no vuelve a mostrarla.</li>
          </ol>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 basis-56">
              <span className="sr-only">Clave de Gemini</span>
              <input
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="Pega tu clave (AIza…)"
                autoComplete="off"
                spellCheck={false}
                className="block h-9 w-full border-b border-line-2 bg-transparent font-mono text-[13px] outline-none transition-colors placeholder:font-sans placeholder:text-ink-3 focus:border-accent"
              />
            </label>
            <Button type="submit" size="sm" variant="primary" disabled={busy || !key.trim() || status?.canSave === false} icon={busy ? <Spinner size={13} className="text-accent-ink" /> : undefined}>
              {busy ? 'Probando…' : 'Guardar'}
            </Button>
            {editing && (
              <Button size="sm" variant="ghost" onClick={() => (setEditing(false), setError(null), setKey(''))}>
                Cancelar
              </Button>
            )}
          </div>
          {status?.canSave === false && <p className="mt-2 text-[12.5px] text-[#a8710f]">Para guardarla, primero conecta Redis (Upstash) al proyecto en Vercel → Storage.</p>}
          <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
            El nivel gratis tiene un límite diario de consultas, y Google puede usar lo que envías para mejorar sus productos (aquí solo van tus búsquedas de música). Las respuestas se guardan,
            así que repetir una búsqueda no gasta cuota.
          </p>
        </form>
      )}

      {error && (
        <p role="alert" className="text-[12.5px] text-[#a8710f]">
          {error}
        </p>
      )}
    </div>
  );
}
