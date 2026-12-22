import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, ChevronDown, Copy, RefreshCw, Smartphone } from 'lucide-react';
import type { LinkPairing, LinkStatus, TailscaleState } from '@shared/link';
import { qrMatrix, qrPath } from '@shared/qr';
import { formatAgo } from '@/lib/format';
import { bridge, errorMessage } from '@/platform/bridge';
import { useUi } from '@/stores/ui';
import { Button, IconButton, Spinner, Toggle } from './ui';
import { WebLink } from './WebLink';

const isLinux = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);

/** Qué falta para que el teléfono llegue hasta aquí, y cómo se resuelve. */
const STEPS: Record<Exclude<TailscaleState, 'ready' | 'error'>, { title: string; text: string; commands?: string[]; page?: [string, string] }> = {
  missing: {
    title: 'Instala Tailscale',
    text: 'Es una red privada gratuita entre tus aparatos: el teléfono llega a este computador desde cualquier parte, cifrado y sin abrir nada a internet. Instálalo también en el iPhone, desde la App Store, con la misma cuenta.',
    page: ['Abrir la página de descarga', 'https://tailscale.com/download'],
  },
  stopped: {
    title: 'Enciende Tailscale',
    text: isLinux ? 'Está instalado, pero apagado. Enciéndelo con estas órdenes en una terminal:' : 'Está instalado, pero apagado. Ábrelo y conéctalo.',
    commands: ['sudo systemctl enable --now tailscaled', 'sudo tailscale up'],
  },
  signedOut: {
    title: 'Entra con tu cuenta de Tailscale',
    text: isLinux ? 'Escribe esta orden en una terminal; te dará una dirección para entrar.' : 'Ábrelo e inicia sesión.',
    commands: ['sudo tailscale up'],
  },
  needsPermission: {
    title: 'Deja que Atlas use Tailscale',
    text: 'Una sola vez, para no tener que abrir Atlas como administrador:',
    commands: ['sudo tailscale set --operator=$USER'],
  },
  needsHttps: {
    title: 'Activa HTTPS en tu red',
    text: 'Tailscale pide aprobarlo una vez en su página. El nombre de este equipo quedará en el registro público de certificados: si lleva tu nombre, cámbialo antes ahí mismo.',
    page: ['Aprobar en Tailscale', 'https://login.tailscale.com/admin/dns'],
  },
};

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-sunken py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-[13px] whitespace-nowrap text-ink select-all">{text}</code>
      <IconButton
        size="sm"
        label={copied ? 'Copiado' : 'Copiar'}
        onClick={() => void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        })}
      >
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </IconButton>
    </div>
  );
}

function QrCode({ text }: { text: string }) {
  const matrix = useMemo(() => qrMatrix(text), [text]);
  const size = matrix.length + 8;
  // Siempre negro sobre blanco, también de noche: así lo lee cualquier cámara.
  return (
    <svg viewBox={`-4 -4 ${size} ${size}`} role="img" aria-label="Código QR para emparejar el teléfono" shapeRendering="crispEdges" className="size-[208px] shrink-0 rounded-xl bg-white">
      <path d={qrPath(matrix)} fill="#000" />
    </svg>
  );
}

function Pairing({ pairing, onEnd }: { pairing: LinkPairing; onEnd: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.ceil((pairing.expiresAt - now) / 1000);
  useEffect(() => {
    if (left <= 0) onEnd();
  }, [left, onEnd]);
  return (
    <div className="mt-4 flex flex-wrap items-center gap-6 rounded-xl border border-line p-4">
      <QrCode text={pairing.url} />
      <div className="min-w-0 flex-1 basis-60 text-[14px] leading-relaxed text-ink-2">
        <p>Apunta con la cámara del iPhone y ábrelo en Safari. Después, <span className="font-semibold text-ink">Compartir › Agregar a inicio</span>.</p>
        <p className="mt-2 text-ink-3">El teléfono tiene que tener Tailscale encendido.</p>
        <p className="mt-3">O entra con tu usuario y contraseña, o con este código:</p>
        <p className="num mt-0.5 font-mono text-[24px] font-semibold tracking-[0.08em] text-ink select-all">{pairing.code}</p>
        <p className="num mt-1 text-[13px] text-ink-3">Sirve una vez. Caduca en {Math.floor(Math.max(0, left) / 60)}:{String(Math.max(0, left) % 60).padStart(2, '0')}.</p>
      </div>
    </div>
  );
}

const FIELD = 'mt-1 block h-10 w-full rounded-lg border border-line-2 bg-surface px-3 text-[16px] outline-none transition-colors focus:border-ink';

/** Usuario y contraseña de la página. Se cambian aquí, en el computador, sin pedir los anteriores: así también se recuperan. */
function LoginSettings({ user, onSaved }: { user?: string; onSaved: (status: LinkStatus) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(user ?? '');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password !== repeat) return setError('Las dos contraseñas no coinciden.');
    setBusy(true);
    setError(null);
    try {
      onSaved(await bridge.link!.setLogin(name, password));
      setPassword('');
      setRepeat('');
      setOpen(false);
      useUi.getState().toast('Acceso cambiado. Tus teléfonos tendrán que entrar de nuevo.', 'success');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="border-b border-line py-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-[15px] font-semibold text-ink">Usuario y contraseña</div>
          <p className="mt-0.5 max-w-[560px] text-[14px] leading-relaxed text-ink-3">
            {user ? <>En el teléfono entras como <span className="text-ink-2">{user}</span>, sin usar el código.</> : 'Siguen los iniciales, que son fáciles de adivinar. Conviene cambiarlos.'}
          </p>
        </div>
        {!open && <Button size="sm" onClick={() => setOpen(true)}>Cambiar</Button>}
      </div>
      {open && (
        <form onSubmit={submit} className="mt-4 grid max-w-[420px] gap-4" noValidate>
          <label className="block text-[14px] text-ink-2">Usuario
            <input value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} className={FIELD} />
          </label>
          <label className="block text-[14px] text-ink-2">Nueva contraseña, de al menos 8 caracteres
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className={FIELD} />
          </label>
          <label className="block text-[14px] text-ink-2">Repítela
            <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" className={FIELD} />
          </label>
          {error && <p role="alert" className="text-[14px] text-danger">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" disabled={busy || !name.trim() || !password}>Guardar</Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Ajustes › Teléfono, en el computador. */
export function PhoneSettings() {
  const link = bridge.link!;
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState<LinkPairing | null>(null);
  const [privateOpen, setPrivateOpen] = useState(false);
  const known = status?.devices.length ?? 0;

  useEffect(() => {
    void link.status().then(setStatus).catch(() => undefined);
    const off = link.onChange(setStatus);
    return () => {
      off();
      void link.cancelPairing().catch(() => undefined);
    };
  }, [link]);
  // Al emparejar un teléfono el código ya se gastó.
  useEffect(() => setPairing(null), [known]);

  const run = async (job: () => Promise<LinkStatus>) => {
    setBusy(true);
    try {
      setStatus(await job());
    } catch (error) {
      useUi.getState().toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  };
  if (!status) return <div className="flex items-center gap-2 py-4 text-[14px] text-ink-3"><Spinner /> Mirando la conexión…</div>;
  const step = status.enabled && status.tailscale !== 'ready' && status.tailscale !== 'error' ? STEPS[status.tailscale] : null;

  return (
    <div>
      <WebLink key={status.relay?.url ?? ''} relay={status.relay} onChange={setStatus} />
      <details open={privateOpen || status.enabled} onToggle={(e) => setPrivateOpen(e.currentTarget.open)} className="group border-b border-line">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 text-[15px] font-semibold text-ink">
          Otra forma: red privada con Tailscale
          <ChevronDown size={16} className="ml-auto text-ink-3 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <p className="mb-4 max-w-[560px] text-[14px] leading-relaxed text-ink-3">Nada pasa por la web: el teléfono habla directo con este computador. A cambio, hay que instalar Tailscale en los dos.</p>
        <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
          <div>
            <div className="text-[15px] font-semibold text-ink">Atender por la red privada</div>
            <p className="mt-0.5 max-w-[560px] text-[14px] leading-relaxed text-ink-3">
              Tu iPhone abre la página que sirve este computador, con tus IA, tus catálogos y la misma biblioteca.
            </p>
          </div>
          <Toggle label="Atender por la red privada" checked={status.enabled} onChange={(on) => !busy && void run(on ? link.enable : link.disable)} />
        </div>

        {step && (
          <div className="border-b border-line py-4">
            <div className="flex items-start justify-between gap-4">
              <div className="text-[15px] font-semibold text-ink">{step.title}</div>
              <Button size="sm" variant="ghost" disabled={busy} icon={busy ? <Spinner size={13} /> : <RefreshCw size={13} />} onClick={() => void run(link.status)}>Ya está, revisar</Button>
            </div>
            <p className="mt-0.5 max-w-[560px] text-[14px] leading-relaxed text-ink-2">{step.text}</p>
            {isLinux && step.commands?.map((command) => <Command key={command} text={command} />)}
            {step.page && <Button size="sm" className="mt-3" onClick={() => void bridge.system.openExternal(status.approveUrl ?? step.page![1])}>{step.page[0]}</Button>}
          </div>
        )}
        {status.enabled && status.tailscale === 'error' && (
          <div className="flex items-start justify-between gap-4 border-b border-line py-4">
            <p role="alert" className="text-[14px] text-danger">{status.error ?? 'No pude abrir la conexión para el teléfono.'}</p>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(link.enable)}>Reintentar</Button>
          </div>
        )}

        {status.url && (
          <div className="border-b border-line py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[15px] font-semibold text-ink"><span className="size-1.5 rounded-full bg-ok" /> Listo para tu teléfono</div>
                <p className="mt-0.5 truncate text-[14px] text-ink-3 select-all">{status.url}</p>
              </div>
              <Button
                variant={pairing ? 'ghost' : known ? 'secondary' : 'primary'}
                size="sm"
                onClick={() => {
                  if (pairing) {
                    setPairing(null);
                    void link.cancelPairing();
                  } else void link.pair().then(setPairing).catch((error) => useUi.getState().toast(errorMessage(error), 'error'));
                }}
              >
                {pairing ? 'Cancelar' : known ? 'Emparejar otro' : 'Emparejar teléfono'}
              </Button>
            </div>
            {pairing && <Pairing key={pairing.code} pairing={pairing} onEnd={() => setPairing(null)} />}
          </div>
        )}

        {status.enabled && <LoginSettings user={status.user} onSaved={setStatus} />}

        {status.devices.map((device) => (
          <div key={device.id} className="flex items-center gap-3 border-b border-line py-3.5">
            <Smartphone size={18} aria-hidden className="shrink-0 text-ink-3" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold text-ink">{device.name}</div>
              <p className="text-[14px] text-ink-3">Visto {formatAgo(device.lastSeen)}</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => void run(() => link.revoke(device.id))}>Quitar</Button>
          </div>
        ))}
      </details>

      {(status.enabled || status.relay) && (
        <div className="flex items-start justify-between gap-4 pt-4">
          <div>
            <div className="text-[15px] font-semibold text-ink">No dejar que el equipo se duerma</div>
            <p className="mt-0.5 max-w-[560px] text-[14px] leading-relaxed text-ink-3">Dormido no contesta. La pantalla sí se apaga; el equipo gasta algo más de luz. Sin esto, solo se mantiene despierto mientras responde.</p>
          </div>
          <Toggle label="No dejar que el equipo se duerma" checked={status.keepAwake} onChange={(on) => void run(() => link.setKeepAwake(on))} />
        </div>
      )}
    </div>
  );
}
