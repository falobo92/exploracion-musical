import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Monitor, QrCode, RefreshCw } from 'lucide-react';
import { cleanCode } from '@shared/link';
import { formatAgo } from '@/lib/format';
import { bridge, errorMessage } from '@/platform/bridge';
import { readPairing } from '@/platform/desk';
import { useDesk } from '@/stores/desk';
import { useUi } from '@/stores/ui';
import { DiscoveryArt } from './atlas/DiscoveryArt';
import { LoginForm } from './Login';
import { Button, IconButton, Spinner } from './ui';

const FIELD = 'mt-1 block h-11 w-full rounded-lg border border-line-2 bg-surface px-3 text-[16px] outline-none transition-colors focus:border-ink';

/** Emparejar con el computador: la cámara, o la dirección y el código a mano. */
export function PairForm({ code: initial = '', auto = false }: { code?: string; auto?: boolean }) {
  const desk = bridge.desk!;
  // Servida por el computador, la página ya sabe la dirección: es la suya.
  const askUrl = bridge.platform === 'phone';
  const [url, setUrl] = useState('');
  const [code, setCode] = useState(initial);
  const [manual, setManual] = useState(!desk.scan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pair = async (at: string, key: string) => {
    setBusy(true);
    setError(null);
    try {
      const state = await desk.pair(at, cleanCode(key));
      useUi.getState().toast(state.name ? `Conectado con ${state.name}.` : 'Conectado con tu computador.', 'success');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (auto && initial) void pair(location.origin, initial);
    // Solo una vez, con lo que trae la dirección.
  }, []);

  const scan = async () => {
    setError(null);
    try {
      const text = await desk.scan!();
      if (!text) return;
      const read = readPairing(text);
      await pair(read.url, read.code);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    let at = location.origin;
    if (askUrl) {
      const host = url.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/.*$/, '');
      at = `https://${host.includes(':') ? host : `${host}:8443`}`;
    }
    void pair(at, code);
  };

  return (
    <div>
      {desk.scan && (
        <Button size="lg" variant="primary" className="w-full" disabled={busy} icon={busy ? <Spinner size={15} className="text-accent-ink" /> : <QrCode size={18} />} onClick={() => void scan()}>
          {busy ? 'Conectando…' : 'Leer el código'}
        </Button>
      )}
      {desk.scan && !manual && <button type="button" className="link mt-3 min-h-9 text-[14px] text-ink-2" onClick={() => setManual(true)}>Escribirlo a mano</button>}
      {manual && (
        <form onSubmit={submit} className={desk.scan ? 'mt-4' : undefined}>
          {askUrl && (
            <label className="block text-[14px] text-ink-2">
              Dirección del computador
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="equipo.tu-red.ts.net" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} className={FIELD} />
            </label>
          )}
          <label className="mt-3 block text-[14px] text-ink-2">
            Código
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX" autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} className={`${FIELD} font-mono tracking-[0.08em]`} />
          </label>
          <Button type="submit" size="lg" className="mt-4 w-full" variant={desk.scan ? 'secondary' : 'primary'} disabled={busy || cleanCode(code).length !== 8 || (askUrl && !url.trim())}>
            {busy ? <Spinner size={16} /> : 'Emparejar'}
          </Button>
        </form>
      )}
      <p role="alert" className="mt-3 min-h-5 text-[14px] text-danger">{error}</p>
    </div>
  );
}

/** Ajustes › Tu computador, en el teléfono. */
export function DeskSettings() {
  const { paired, online, name, checked, syncedAt, syncError } = useDesk();
  const [looking, setLooking] = useState(false);
  const desk = bridge.desk!;
  if (!checked) return <div className="flex items-center gap-2 py-4 text-[14px] text-ink-3"><Spinner /> Buscando tu computador…</div>;
  if (!paired) {
    return (
      <div className="max-w-[440px]">
        <ol className="mb-5 list-decimal space-y-1.5 pl-5 text-[15px] leading-relaxed text-ink-2">
          <li>Instala Tailscale en el iPhone y enciéndelo, con la misma cuenta que en el computador.</li>
          <li>En el computador abre Atlas › Ajustes › Teléfono y pulsa «Emparejar teléfono».</li>
          <li>Lee aquí el código que aparece.</li>
        </ol>
        <PairForm />
      </div>
    );
  }
  const row = (title: string, text: ReactNode, action: ReactNode) => (
    <div className="flex items-start justify-between gap-4 border-b border-line py-4 last:border-0">
      <div className="min-w-0">
        <div className="text-[15px] font-semibold text-ink">{title}</div>
        <p className="mt-0.5 text-[14px] leading-relaxed text-ink-3">{text}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
  return (
    <div>
      {row(
        name ?? 'Tu computador',
        <span className="flex items-baseline gap-2">
          <span className={`size-1.5 shrink-0 -translate-y-0.5 rounded-full ${online ? 'bg-ok' : 'bg-line-2'}`} />
          {online ? 'Conectado: puedes usar sus IA, los discos de Discogs y Spotify.' : 'No contesta. Revisa que esté encendido, con Atlas abierto, y que Tailscale esté activo en los dos. Lo demás sigue funcionando en el teléfono.'}
        </span>,
        <IconButton label="Buscar de nuevo" disabled={looking} onClick={() => {
          setLooking(true);
          void desk.check().finally(() => setLooking(false));
        }}>
          {looking ? <Spinner /> : <RefreshCw size={16} />}
        </IconButton>,
      )}
      {row('Biblioteca compartida', syncError && online ? `No se pudo sincronizar: ${syncError}` : syncedAt ? `Al día, ${formatAgo(syncedAt)}. Favoritas, historial y listas son las mismas en los dos.` : 'Favoritas, historial y listas se juntan cuando el computador contesta.', null)}
      {row('Desconectar', 'Este teléfono deja de tener acceso. Tu biblioteca se queda en los dos.', <Button size="sm" variant="ghost" onClick={() => void desk.forget().catch((e) => useUi.getState().toast(errorMessage(e), 'error'))}>Desconectar</Button>)}
    </div>
  );
}

/** Primera vez en el navegador del teléfono: con el código del QR entra solo; si no, usuario y contraseña. */
export function PairScreen() {
  const desk = bridge.desk!;
  const [code] = useState(() => /^#emparejar=([A-Z0-9]{8})$/.exec(location.hash)?.[1] ?? '');
  // El código no se queda en la dirección ni en el historial.
  useEffect(() => {
    if (location.hash) history.replaceState(null, '', location.pathname);
  }, []);
  const [byCode, setByCode] = useState(Boolean(code));
  if (!byCode) {
    return (
      <LoginForm login={desk.login!} explain={errorMessage}>
        <button type="button" className="link mt-4 min-h-9 text-[14px] text-ink-2" onClick={() => setByCode(true)}>Entrar con un código</button>
      </LoginForm>
    );
  }
  return (
    <div className="grid h-full place-items-center overflow-y-auto bg-paper p-5 text-ink">
      <div className="w-full max-w-[400px] animate-fade py-6">
        <div className="mix mb-6 w-[clamp(88px,17vh,136px)]"><DiscoveryArt mix="world" /></div>
        <h1 className="display text-[clamp(40px,12vw,56px)]">Atlas Sónico</h1>
        <p className="mt-3 mb-6 text-[15px] leading-relaxed text-ink-2">
          <Monitor size={16} aria-hidden className="mr-1.5 inline -translate-y-px" />
          Escribe el código que muestra tu computador en Ajustes › Teléfono.
        </p>
        <PairForm code={code} auto />
        <button type="button" className="link min-h-9 text-[14px] text-ink-2" onClick={() => setByCode(false)}>Entrar con usuario y contraseña</button>
      </div>
    </div>
  );
}
