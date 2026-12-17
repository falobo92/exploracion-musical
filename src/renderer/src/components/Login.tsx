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
    <div className="grid h-full place-items-center overflow-y-auto bg-paper p-4 text-ink">
      <form onSubmit={submit} className="w-full max-w-[520px] animate-fade overflow-hidden rounded-3xl border border-line bg-surface px-6 pb-8 shadow-card sm:px-9" noValidate>
        <header className="login-art -mx-6 mb-7 flex h-40 flex-col justify-center gap-2 px-6 text-white sm:-mx-9 sm:h-48 sm:px-9">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.12em] text-[#b6d4ff] uppercase">
            <Lock size={12} aria-hidden /> Acceso privado
          </p>
          <h1 className="font-display text-[40px] leading-none tracking-[-0.01em] sm:text-[52px]">
            Atlas <em className="text-[#a6caff]">Sónico</em>
          </h1>
        </header>

        {notice && <p className="mt-6 rounded-lg bg-sunken px-3 py-2 text-[13px] text-ink-2">{notice}</p>}

        <label className="mt-6 block">
          <span className="text-[12px] font-medium text-ink-3">Usuario</span>
          <input
            value={user}
            onChange={(e) => setUser(e.target.value)}
            autoFocus
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            className="mt-1 block h-11 w-full rounded-xl border border-line-2 bg-paper px-3 text-[16px] outline-none transition-colors focus:border-accent"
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
              className="block h-11 w-full rounded-xl border border-line-2 bg-paper pr-10 pl-3 text-[16px] outline-none transition-colors focus:border-accent"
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
          className="mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent text-[15px] font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:opacity-60"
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
