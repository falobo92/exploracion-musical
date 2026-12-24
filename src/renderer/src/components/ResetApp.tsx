import { useState } from 'react';
import { RotateCcw } from '@/components/icons';
import { cacheClear } from '@/lib/cache';
import { knowledgeClear } from '@/lib/knowledge';
import { bridge, errorMessage, hasAccounts } from '@/platform/bridge';
import { PLAYER_KEY, usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { Button, Modal, Spinner } from './ui';

type Part = 'settings' | 'cache' | 'explore' | 'usage' | 'library' | 'sessions';

const PARTS: Array<{ id: Part; label: string; hint: string; webless?: boolean; risky?: boolean }> = [
  { id: 'settings', label: 'Ajustes', hint: 'IA elegida, modelo y razonamiento, volumen y reproducción' },
  { id: 'cache', label: 'Caché', hint: 'búsquedas, notas, fichas de canciones, canciones comprobadas, países y popularidad guardados' },
  { id: 'explore', label: 'Exploración actual y búsquedas recientes', hint: 'el Atlas vuelve a empezar, con la cola vacía' },
  { id: 'usage', label: 'Historial de uso de la IA', hint: 'tokens, consultas y límites registrados' },
  { id: 'library', label: 'Tu biblioteca', hint: 'favoritas, emisoras, historial de escucha y listas guardadas en la app', risky: true },
  { id: 'sessions', label: 'Sesiones y claves', hint: 'cierra YouTube Music y Spotify en la app (no en tu navegador) y quita las claves de IA de este equipo', webless: true, risky: true },
];

/** Qué claves de este equipo borra cada parte. */
const KEYS: Record<Exclude<Part, 'cache' | 'sessions'>, string[]> = {
  settings: ['atlas.settings.v3', 'atlas.pictures.v1'],
  explore: ['atlas.explore.v3', PLAYER_KEY, 'atlas.finds', 'atlas.today'],
  usage: ['atlas.aiUsage.v1'],
  library: ['atlas.library.v2', 'atlas.external.v1', 'atlas.firstHeard.v1'],
};
const CACHE_KEYS = ['atlas.identity.v1', 'atlas.areas.v1', 'atlas.fame.v1'];
const WARNING_MS = 6000;

/** Borra lo marcado y recarga. En el enlace, que el computador no conteste no impide borrar lo de aquí. */
export async function resetParts(chosen: ReadonlySet<Part>, all: boolean, warn: (message: string) => void): Promise<void> {
  let linkFailed = false;
  try {
    await bridge.system.reset({ sessions: chosen.has('sessions') });
  } catch (error) {
    if (bridge.platform !== 'linked') throw error;
    linkFailed = true;
  }
  if (chosen.has('cache')) {
    await cacheClear();
    await knowledgeClear();
    for (const key of CACHE_KEYS) localStorage.removeItem(key);
  }
  if (linkFailed) {
    warn('No pude desconectar este navegador de tu computador: sigue enlazado. Lo demás que marcaste se borra ahora. Puedes quitarlo en el computador, en Ajustes › Teléfono.');
    // La recarga se llevaría el aviso antes de que se pueda leer.
    await new Promise((resolve) => setTimeout(resolve, WARNING_MS));
  }
  // Al recargar se guarda la cola: que se guarde vacía.
  if (chosen.has('explore')) usePlayer.setState({ queue: [], index: -1, mine: [] });
  // Al final, justo antes de recargar: así ningún cambio de estado vuelve a escribirlas.
  for (const part of ['settings', 'explore', 'usage', 'library'] as const) {
    if (chosen.has(part)) for (const key of KEYS[part]) localStorage.removeItem(key);
  }
  if (all) localStorage.removeItem('atlas.webNotice.v2');
  // La app vuelve a arrancar limpia (nada queda en memoria).
  window.location.reload();
}

/** Ajustes › Datos: restablecer partes de la app, o todo para volver a empezar de cero. */
export function ResetApp() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState('');
  const linked = bridge.platform === 'linked';
  const available = PARTS.filter((p) => !p.webless || hasAccounts).map((p) =>
    linked && p.id === 'sessions'
      ? { ...p, label: 'Desconectar del computador', hint: 'olvida el enlace de este navegador con tu computador (no cierra tus cuentas allá)' }
      : p,
  );
  const [chosen, setChosen] = useState<Set<Part>>(new Set(['settings', 'cache', 'explore']));
  const all = available.every((p) => chosen.has(p.id));
  const toggle = (id: Part) => setChosen((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));

  const reset = async () => {
    setBusy(true);
    try {
      await resetParts(chosen, all, setWarning);
    } catch (error) {
      setBusy(false);
      useUi.getState().toast(errorMessage(error), 'error');
    }
  };

  return (
    <>
      <div className="flex items-center justify-between gap-4 border-t border-line py-3.5">
        <div>
          <div className="text-body font-semibold text-ink">Restablecer</div>
          <p className="text-note text-ink-3">Vuelve a los valores por defecto o empieza de cero.</p>
        </div>
        <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={() => setOpen(true)}>
          Restablecer…
        </Button>
      </div>
      <Modal open={open} onClose={() => !busy && setOpen(false)} title="Restablecer la app" width={520}>
        <p className="text-label leading-relaxed text-ink-2">Elige qué borrar de este equipo. La app se reinicia al terminar.</p>
        <div className="mt-3 divide-y divide-line border-y border-line">
          {available.map((p) => (
            <label key={p.id} className="flex cursor-pointer items-start gap-3 py-2.5">
              <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} className="mt-0.5 size-4 accent-[var(--ink)]" />
              <span className="min-w-0">
                <span className="block text-label text-ink">
                  {p.label}
                  {p.risky && <span className="ml-1.5 text-note text-ink-3">(no se puede deshacer)</span>}
                </span>
                <span className="block text-note text-ink-3">{p.hint}</span>
              </span>
            </label>
          ))}
        </div>
        {!hasAccounts && chosen.has('library') && (
          <p className="mt-2 text-note text-ink-3">Si tu biblioteca se sincroniza entre dispositivos, se vuelve a bajar del servidor.</p>
        )}
        {warning && (
          <p role="alert" className="mt-2 text-label text-ink">
            {warning}
          </p>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            className="link min-h-8 text-note text-ink"
            onClick={() => setChosen(all ? new Set(['settings', 'cache', 'explore']) : new Set(available.map((p) => p.id)))}
          >
            {all ? 'Solo lo básico' : 'Marcar todo (volver de cero)'}
          </button>
          <div className="flex gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button variant="primary" disabled={busy || chosen.size === 0} icon={busy ? <Spinner size={13} className="text-cta-ink" /> : undefined} onClick={() => void reset()}>
              {all ? 'Borrar todo y empezar' : 'Restablecer'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
