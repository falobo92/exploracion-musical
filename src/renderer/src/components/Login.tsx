import { useState, type FormEvent, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { ApiError } from '@/platform/api';
import { useAuth } from '@/stores/auth';
import { DiscoveryArt } from './atlas/DiscoveryArt';
import { Button, Spinner } from './ui';

/** Pantalla de acceso de la versión web: un solo usuario, el tuyo. */
export function LoginScreen() {
  const notice = useAuth((s) => s.notice);
  const login = useAuth((s) => s.login);
  return <LoginForm login={login} notice={notice} explain={(e) => (e instanceof ApiError ? e.message : 'No pude conectar. Revisa tu internet.')} />;
}

export function LoginForm({ login, notice, explain, children }: { login: (user: string, password: string) => Promise<unknown>; notice?: string | null; explain: (error: unknown) => string; children?: ReactNode }) {
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!user.trim() || !password) {
      setError('Escribe tu usuario y tu contraseña.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(user, password);
    } catch (e) {
      setError(explain(e));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid h-full place-items-center overflow-y-auto bg-paper p-4 text-ink">
      <form onSubmit={submit} className="w-full max-w-[400px] animate-fade py-6" noValidate>
        <header className="group">
          <div className="mix mb-6 w-[clamp(88px,17vh,136px)]"><DiscoveryArt mix="world" /></div>
          <h1 className="display text-[clamp(40px,12vw,56px)]">Atlas Sónico</h1>
          <p className="mt-2 text-[14px] text-ink-3">Acceso privado</p>
        </header>

        {notice && <p className="mt-6 border-l-2 border-line-2 pl-3 text-[14px] text-ink-2">{notice}</p>}

        <label className="mt-6 block">
          <span className="kicker">Usuario</span>
          <input
            value={user}
            onChange={(e) => setUser(e.target.value)}
            autoFocus
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            className="mt-1 block h-11 w-full rounded-lg border border-line-2 bg-surface px-3 text-[16px] outline-none transition-colors focus:border-ink"
          />
        </label>
        <label className="mt-5 block">
          <span className="kicker">Contraseña</span>
          <span className="relative mt-1 block">
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              className="block h-11 w-full rounded-lg border border-line-2 bg-surface pr-10 pl-3 text-[16px] outline-none transition-colors focus:border-ink"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              className="absolute top-1/2 right-1 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-ink-3 hover:text-ink"
              aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            >
              {show ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </span>
        </label>

        <p role="alert" className="mt-4 min-h-5 text-[14px] text-danger">
          {error}
        </p>

        <Button type="submit" variant="primary" size="lg" disabled={busy} className="mt-3 w-full">
          {busy ? <Spinner size={16} /> : 'Entrar'}
        </Button>
        {children}
      </form>
    </div>
  );
}

/** Mientras se confirma la sesión (solo si no había pista de una sesión abierta). */
export function AuthChecking({ opening = false }: { opening?: boolean } = {}) {
  return (
    <div className="grid h-full place-items-center bg-paper text-ink-3">
      <span role="status" className="flex items-center gap-3"><Spinner size={18} /> {opening ? 'Abriendo el atlas…' : 'Comprobando sesión…'}</span>
    </div>
  );
}
