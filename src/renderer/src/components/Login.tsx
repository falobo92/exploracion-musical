import { useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, Lock } from 'lucide-react';
import { ApiError } from '@/platform/api';
import { useAuth } from '@/stores/auth';
import { Spinner } from './ui';

/** Pantalla de acceso de la versión web: un solo usuario, el tuyo. */
export function LoginScreen() {
  const notice = useAuth((s) => s.notice);
  const login = useAuth((s) => s.login);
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
      setError(e instanceof ApiError ? e.message : 'No pude conectar. Revisa tu internet.');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative grid h-full place-items-center overflow-hidden bg-paper px-6 text-ink">
      {/* Ondas: el mismo motivo del icono, muy tenue. */}
      <svg aria-hidden className="pointer-events-none absolute -right-40 -bottom-40 size-[720px] text-line" viewBox="0 0 200 200" fill="none">
        {[30, 50, 70, 90].map((r) => (
          <circle key={r} cx="100" cy="100" r={r} stroke="currentColor" strokeWidth="0.6" />
        ))}
        <circle cx="100" cy="100" r="10" fill="var(--accent)" opacity="0.9" />
      </svg>

      <form onSubmit={submit} className="relative w-full max-w-[380px] animate-fade" noValidate>
        <p className="kicker flex items-center gap-1.5">
          <Lock size={12} aria-hidden /> Acceso privado
        </p>
        <h1 className="mt-3 font-display text-[56px] leading-[0.95] tracking-[-0.01em]">
          Atlas <em className="text-accent">Sónico</em>
        </h1>
        <p className="mt-3 font-serif text-[17px] text-ink-2">Música poco conocida de todo el mundo.</p>

        {notice && <p className="mt-6 rounded-lg bg-sunken px-3 py-2 text-[13px] text-ink-2">{notice}</p>}

        <label className="mt-9 block">
          <span className="text-[12px] font-medium text-ink-3">Usuario</span>
          <input
            value={user}
            onChange={(e) => setUser(e.target.value)}
            autoFocus
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            className="mt-1 block h-11 w-full border-b border-line-2 bg-transparent text-[17px] outline-none transition-colors focus:border-accent"
          />
        </label>
        <label className="mt-5 block">
          <span className="text-[12px] font-medium text-ink-3">Contraseña</span>
          <span className="relative mt-1 block">
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              className="block h-11 w-full border-b border-line-2 bg-transparent pr-10 text-[17px] outline-none transition-colors focus:border-accent"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              className="absolute top-1/2 right-0 grid size-9 -translate-y-1/2 place-items-center rounded-full text-ink-3 hover:text-ink"
              aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            >
              {show ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </span>
        </label>

        <p role="alert" className="mt-4 min-h-5 text-[13px] text-danger">
          {error}
        </p>

        <button
          type="submit"
          disabled={busy}
          className="mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-accent text-[15px] font-medium text-accent-ink transition-colors hover:bg-accent-strong disabled:opacity-60"
        >
          {busy ? <Spinner size={16} /> : <>Entrar <ArrowRight size={16} /></>}
        </button>
      </form>
    </div>
  );
}

/** Mientras se confirma la sesión (solo si no había pista de una sesión abierta). */
export function AuthChecking() {
  return (
    <div className="grid h-full place-items-center bg-paper text-ink-3">
      <Spinner size={18} />
    </div>
  );
}
