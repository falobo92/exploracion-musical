import { useState, type FormEvent } from 'react';
import { KeyRound, LogOut, ShieldAlert } from 'lucide-react';
import { ApiError } from '@/platform/api';
import { useAuth } from '@/stores/auth';
import { useUi } from '@/stores/ui';
import { Button, Spinner } from './ui';

function Field({ label, value, onChange, autoComplete }: { label: string; value: string; onChange: (v: string) => void; autoComplete: string }) {
  return (
    <label className="block">
      <span className="text-[12px] font-medium text-ink-3">{label}</span>
      <input
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        className="mt-1 block h-10 w-full border-b border-line-2 bg-transparent text-[15px] outline-none transition-colors focus:border-accent"
      />
    </label>
  );
}

/** Ajustes › Acceso (solo versión web): cambiar la contraseña y cerrar sesiones. */
export function AccessSettings() {
  const session = useAuth((s) => s.session);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const min = session?.minPassword ?? 8;

  if (!session) return null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (next.length < min) return setError(`La nueva contraseña debe tener al menos ${min} caracteres.`);
    if (next !== repeat) return setError('Las dos contraseñas nuevas no coinciden.');
    setBusy(true);
    try {
      await useAuth.getState().changePassword(current, next);
      setCurrent('');
      setNext('');
      setRepeat('');
      setOpen(false);
      useUi.getState().toast('Contraseña cambiada. Tus otras sesiones se cerraron.', 'success');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'No pude cambiarla. Revisa tu conexión.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-4 border-b border-line py-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-full bg-accent/10 font-display text-[17px] text-accent">{session.user[0]?.toUpperCase()}</div>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-ink">{session.user}</div>
          <p className="text-[12.5px] text-ink-3">Única cuenta con acceso a esta página. La sesión dura 30 días en cada dispositivo.</p>
        </div>
        <Button size="sm" variant="ghost" icon={<LogOut size={14} />} onClick={() => void useAuth.getState().logout()}>
          Cerrar sesión
        </Button>
      </div>

      {session.initialPassword && (
        <p className="mt-4 flex gap-2.5 rounded-lg border border-[#c98a1b]/40 bg-[#c98a1b]/8 px-3.5 py-3 text-[13px] leading-relaxed text-ink-2">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 text-[#a8710f]" aria-hidden />
          <span>
            Sigues con la contraseña inicial, que es muy fácil de adivinar. Cámbiala por una de al menos {min} caracteres.
            {!session.storage && ' Para poder cambiarla, primero conecta Redis (abajo).'}
          </span>
        </p>
      )}

      {session.storage ? (
        open ? (
          <form onSubmit={submit} className="mt-4 grid max-w-[420px] gap-4" noValidate>
            <Field label="Contraseña actual" value={current} onChange={setCurrent} autoComplete="current-password" />
            <Field label="Nueva contraseña" value={next} onChange={setNext} autoComplete="new-password" />
            <Field label="Repite la nueva" value={repeat} onChange={setRepeat} autoComplete="new-password" />
            {error && (
              <p role="alert" className="text-[13px] text-danger">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" variant="primary" disabled={busy || !current || !next} icon={busy ? <Spinner size={13} className="text-accent-ink" /> : undefined}>
                Guardar contraseña
              </Button>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
            </div>
          </form>
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant={session.initialPassword ? 'primary' : 'secondary'} icon={<KeyRound size={14} />} onClick={() => setOpen(true)}>
              Cambiar contraseña
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void useAuth.getState().logout(true)}>
              Cerrar sesión en todos los dispositivos
            </Button>
          </div>
        )
      ) : (
        <div className="mt-4 rounded-lg bg-sunken px-4 py-3.5 text-[13px] leading-relaxed text-ink-2">
          <p className="font-medium text-ink">Falta conectar dónde guardar tus datos</p>
          <p className="mt-1">
            Para cambiar la contraseña y sincronizar tu biblioteca entre dispositivos, en Vercel abre tu proyecto → <b className="font-medium">Storage</b> → <b className="font-medium">Upstash</b>{' '}
            → Redis (plan gratis) y conéctalo al proyecto. Luego vuelve a desplegar.
          </p>
        </div>
      )}
    </div>
  );
}
