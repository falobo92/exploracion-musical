import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { COMPAT_PROVIDERS, type KeyProviderId, type KeyStatus } from '@shared/aiApi';
import { isPaid } from '@shared/aiDevices';
import { bridge, errorMessage, isDesktop, isPhone } from '@/platform/bridge';
import { activeAi } from '@/lib/ai';
import { useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { Button, Spinner } from './ui';

function infoFor(id: KeyProviderId) {
  if (id === 'geminiKey') {
    return {
      name: 'Gemini',
      keyPage: 'https://aistudio.google.com/apikey',
      site: 'Google AI Studio',
      env: 'GEMINI_API_KEY',
      steps: 'con tu cuenta de Google y pulsa «Create API key». No pide tarjeta.',
      warning:
        'El nivel gratis tiene un límite diario. Google puede usar lo que envías para mejorar sus productos y personas suyas pueden revisarlo: van tus búsquedas y, a veces, nombres de artistas que ya conoces.',
    };
  }
  const spec = COMPAT_PROVIDERS[id];
  return {
    name: spec.label,
    keyPage: spec.keyUrl,
    site: spec.label,
    env: spec.env,
    steps: 'con tu cuenta y crea una clave.',
    warning: `Lo que se envía a ${spec.label}: tus búsquedas y, a veces, nombres de artistas que ya conoces.`,
  };
}

/**
 * Ajustes › IA: pegar, cambiar o quitar la clave de un servicio. El modelo se elige como en las demás
 * IA. En el escritorio la clave queda en este equipo; en la web, en tu servidor. Nunca vuelve a la interfaz.
 */
export function ApiKeySettings({ id, configured }: { id: KeyProviderId; configured: boolean }) {
  const info = infoFor(id);
  const [status, setStatus] = useState<KeyStatus | null>(null);
  // En la web, la de Gemini (la recomendada) se ofrece abierta; las demás, al pedirlo.
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    bridge.ai.keyStatus(id)
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id, configured]);

  const apply = async (next: KeyStatus, toast: string) => {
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
      const next = await bridge.ai.saveKey(id, key.trim());
      await apply(next, `Clave de ${info.name} guardada.`);
      // «Automática» ya cuenta con las gratuitas. Una de pago solo se usa si no hay otra: la acabas de conectar para eso.
      if (isPaid(id) && !useSettings.getState().aiProvider && !activeAi()) useSettings.getState().set({ aiProvider: id });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await apply(await bridge.ai.removeKey(id), `Clave de ${info.name} quitada.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const openKeyPage = () => void bridge.system.openExternal(info.keyPage);
  const showForm = editing || (!configured && !isDesktop && id === 'geminiKey');
  return (
    <div className="mt-2 space-y-2.5">
      {!configured && !showForm && (
        <button type="button" className="link min-h-8 text-[13px] text-ink" onClick={() => setEditing(true)}>
          Pegar clave
        </button>
      )}
      {configured && !editing && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
          {status?.source === 'env' ? (
            <span className="text-ink-3">La clave viene de la variable {info.env} del proyecto en Vercel.</span>
          ) : (
            <>
              <button type="button" className="link min-h-8 text-ink" onClick={() => setEditing(true)}>
                Cambiar clave
              </button>
              <button type="button" className="link min-h-8 text-ink-2 hover:text-ink disabled:opacity-50" disabled={busy} onClick={() => void remove()}>
                Quitar clave
              </button>
            </>
          )}
          <button type="button" className="link inline-flex min-h-8 items-center gap-1 text-ink-2 hover:text-ink" onClick={openKeyPage}>
            Ver mis claves y límites <ExternalLink size={11} aria-hidden />
          </button>
        </div>
      )}

      {showForm && (
        <form onSubmit={(e) => void save(e)} className="border-l-2 border-line pl-4">
          <ol className="list-decimal space-y-1 pl-4 text-[13.5px] leading-relaxed text-ink-2">
            <li>
              Abre{' '}
              <button type="button" className="link inline-flex items-center gap-1 font-medium text-ink" onClick={openKeyPage}>
                {info.site} <ExternalLink size={11} aria-hidden />
              </button>{' '}
              {info.steps}
            </li>
            <li>Copia la clave y pégala aquí. {isDesktop ? 'Se guarda solo en este computador' : isPhone ? 'Se guarda solo en el llavero de este iPhone' : 'Se guarda en tu Redis privado'} y no se vuelve a mostrar.</li>
          </ol>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 basis-56">
              <span className="sr-only">Clave de {info.name}</span>
              <input
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="Pega tu clave"
                autoComplete="off"
                spellCheck={false}
                className="block h-9 w-full rounded-lg border border-line-2 bg-surface px-3 font-mono text-[13px] outline-none transition-colors placeholder:font-sans placeholder:text-ink-3 focus:border-ink"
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
          {status?.canSave === false && <p className="mt-2 text-[13px] text-warn">Para guardarla, primero conecta Redis (Upstash) al proyecto en Vercel, en la sección Storage.</p>}
          <p className="mt-2 text-[13px] leading-relaxed text-ink-3">{info.warning}</p>
        </form>
      )}

      {(error || (configured && status?.error)) && (
        <p role="alert" className="text-[13px] text-warn">
          {error ?? status?.error}
        </p>
      )}
    </div>
  );
}
