import { lazy, Suspense, useId, useRef, useState, type ComponentType, type FormEvent, type ReactNode } from 'react';
import { Eye, EyeOff } from '@/components/icons';
import { ApiError } from '@/platform/api';
import { isTouch } from '@/platform/device';
import { useAuth } from '@/stores/auth';
import { Button, Spinner } from './ui';
import './access.css';

/** El globo pesa: primero se ve el formulario y él aparece después. Sin él, la pantalla sirve igual. */
const LoginGlobe = lazy<ComponentType>(() => import('./LoginGlobe').catch(() => ({ default: () => null })));

/** Lo que se ve antes de entrar: el globo girando y, encima, lo que haya que escribir. */
export function AccessScreen({ children }: { children: ReactNode }) {
  return (
    <div className="access">
      <div className="access-globe" aria-hidden="true" inert>
        <Suspense fallback={null}><div className="absolute inset-0 animate-fade"><LoginGlobe /></div></Suspense>
      </div>
      <main className="access-body">
        <h1 className="headline access-title">Atlas Sónico</h1>
        {children}
      </main>
    </div>
  );
}

const explainLogin = (error: unknown): string => {
  if (!(error instanceof ApiError)) return 'No pude conectar. Revisa tu internet.';
  const seconds = Number(error.data.retryAfter);
  if (error.status !== 429 || !(seconds > 0)) return error.message;
  const minutes = Math.ceil(seconds / 60);
  return `Demasiados intentos. Vuelve a probar en ${minutes === 1 ? 'un minuto' : `${minutes} minutos`}.`;
};

/** Pantalla de acceso de la versión web: un solo usuario, el tuyo. */
export function LoginScreen() {
  const notice = useAuth((s) => s.notice);
  const login = useAuth((s) => s.login);
  return <LoginForm login={login} notice={notice} explain={explainLogin} />;
}

export function LoginForm({ login, notice, explain, children }: { login: (user: string, password: string) => Promise<unknown>; notice?: string | null; explain: (error: unknown) => string; children?: ReactNode }) {
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const secret = useRef<HTMLInputElement>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!user.trim() || !password) {
      setError('Escribe tu usuario y tu contraseña.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(user, password);
    } catch (e) {
      // Lo escrito se queda, seleccionado: se puede mirar qué tenía mal o escribir encima.
      setError(explain(e));
      secret.current?.focus();
      secret.current?.select();
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccessScreen>
      <form onSubmit={submit} noValidate>
        {notice && <p className="mb-4 text-body leading-relaxed text-ink-2">{notice}</p>}
        <div className="access-fields" data-wrong={error ? '' : undefined}>
          <label>
            <span>Usuario</span>
            <input
              name="username" value={user} onChange={(e) => setUser(e.target.value)}
              autoFocus={!isTouch} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              enterKeyHint="next" aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
              onKeyDown={(e) => {
                if (isTouch && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  secret.current?.focus();
                }
              }}
            />
          </label>
          <label>
            <span>Contraseña</span>
            <input
              ref={secret} name="password" value={password} onChange={(e) => setPassword(e.target.value)}
              type={show ? 'text' : 'password'} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              enterKeyHint="go" className="pr-13!" aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
            />
          </label>
          <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}>
            {show ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        <p id={errorId} role="alert" className="text-label leading-relaxed text-danger not-empty:mt-3">{error}</p>
        <Button type="submit" variant="primary" size="lg" disabled={busy} className="mt-4 h-12! w-full">
          {busy ? <Spinner size={16} className="text-cta-ink" /> : 'Entrar'}
        </Button>
      </form>
      {children}
    </AccessScreen>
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
