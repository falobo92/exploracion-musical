import { useState, type FormEvent } from 'react';
import type { LinkStatus } from '@shared/link';
import { RELAY_URL, type RelayStatus } from '@shared/relay';
import { cx } from '@/lib/cx';
import { bridge, errorMessage } from '@/platform/bridge';
import { useUi } from '@/stores/ui';
import { Button, Spinner } from './ui';

const FIELD = 'mt-1 block h-10 w-full rounded-lg border border-line-2 bg-surface px-3 text-[16px] outline-none transition-colors focus:border-ink';

const STATES: Record<RelayStatus['state'], { title: string; tone: string; text: (url: string) => string }> = {
  connecting: { title: 'Conectando con la web…', tone: 'bg-line-2', text: () => 'Un momento.' },
  online: { title: 'Unido a la web', tone: 'bg-ok', text: (url) => `En el teléfono abre ${url} y entra con tu usuario. Este computador tiene que estar encendido, con Atlas abierto.` },
  offline: { title: 'Sin conexión con la web', tone: 'bg-warn', text: () => 'Se vuelve a intentar solo. Revisa el internet de este computador.' },
  rejected: { title: 'Hay que volver a entrar', tone: 'bg-warn', text: () => 'Cambiaste la contraseña, cerraste las sesiones o uniste otro computador.' },
};

/** Ajustes › Teléfono: une este computador a la web, con el usuario y la contraseña de allá. */
export function WebLink({ relay, onChange }: { relay?: RelayStatus; onChange: (status: LinkStatus) => void }) {
  const [url, setUrl] = useState(relay?.url ?? RELAY_URL);
  const [user, setUser] = useState(relay?.user ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = relay && STATES[relay.state];

  const run = async (job: () => Promise<LinkStatus>) => {
    setBusy(true);
    setError(null);
    try {
      onChange(await job());
      setPassword('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(() => bridge.link!.joinWeb(url, user, password));
  };

  return (
    <div className="border-b border-line pb-5">
      {state && (
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div role="status" className="flex items-center gap-2 text-[15px] font-semibold text-ink"><span className={cx('size-1.5 shrink-0 rounded-full', state.tone)} /> {state.title}</div>
            <p className="mt-0.5 max-w-[560px] text-[14px] leading-relaxed text-ink-3">{state.text(relay.url.replace('https://', ''))}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            {relay.state === 'online' && <Button size="sm" onClick={() => void navigator.clipboard.writeText(relay.url).then(() => useUi.getState().toast('Dirección copiada', 'success'))}>Copiar dirección</Button>}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(bridge.link!.leaveWeb)}>Desconectar</Button>
          </div>
        </div>
      )}
      {!state && (
        <>
          <div className="text-[15px] font-semibold text-ink">Unir este computador a la web</div>
          <p className="mt-0.5 max-w-[560px] text-[14px] leading-relaxed text-ink-3">
            Entra con el usuario y la contraseña que usas en la web. Desde ahí, tu teléfono podrá usar tus IA (Claude, ChatGPT, Gemini, Ollama), los discos de Discogs y tus cuentas de YouTube Music y Spotify. No hay que instalar nada más.
          </p>
        </>
      )}
      {(!state || relay.state === 'rejected') && (
        <form onSubmit={submit} className="mt-4 grid max-w-[420px] gap-4" noValidate>
          <label className="block text-[14px] text-ink-2">Usuario
            <input value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} className={FIELD} />
          </label>
          <label className="block text-[14px] text-ink-2">Contraseña
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className={FIELD} />
          </label>
          <label className="block text-[14px] text-ink-2">Dirección de la web
            <input value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoCapitalize="none" spellCheck={false} className={FIELD} />
          </label>
          <Button type="submit" variant="primary" className="justify-self-start" disabled={busy || !user.trim() || !password || !url.trim()} icon={busy ? <Spinner size={13} className="text-accent-ink" /> : undefined}>
            {busy ? 'Entrando…' : 'Unir'}
          </Button>
        </form>
      )}
      {error && <p role="alert" className="mt-3 max-w-[560px] text-[14px] text-danger">{error}</p>}
      <p className="mt-4 max-w-[560px] text-[13.5px] leading-relaxed text-ink-3">
        El teléfono solo puede pedir lo que hace Atlas; no puede ejecutar órdenes en este computador. Tus claves y sesiones no salen de aquí. Lo que pides y las respuestas pasan por tu proyecto de Vercel y se borran a los pocos minutos.
      </p>
    </div>
  );
}
