import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { cacheClear, cacheCount } from '@/lib/cache';
import { syncNow, useSync } from '@/lib/syncEngine';
import { isDesktop } from '@/platform/bridge';
import { useAuth } from '@/stores/auth';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';
import { formatAgo } from '@/lib/format';
import { Button, IconButton, Spinner } from './ui';
import { ResetApp } from './ResetApp';

/** Ajustes › Datos y velocidad: caché local y sincronización de la biblioteca. */
export function DataSettings() {
  const [count, setCount] = useState<number | null>(null);
  const recent = useExplore((s) => s.recent.length);
  const sync = useSync();
  const storage = useAuth((s) => s.session?.storage ?? false);

  useEffect(() => {
    void cacheCount().then(setCount);
  }, []);

  return (
    <div className="grid gap-0">
      <div className="flex items-center justify-between gap-4 border-b border-line py-3.5">
        <div>
          <div className="text-[14px] text-ink">Caché de este dispositivo</div>
          <p className="text-[12.5px] text-ink-3">
            {count === null ? 'Contando…' : `${count} respuestas guardadas`} · {recent} búsquedas recientes para sugerirte
          </p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            await cacheClear();
            useExplore.setState({ recent: [] });
            setCount(0);
            useUi.getState().toast('Caché vaciada. Las próximas búsquedas se harán de nuevo.', 'info');
          }}
        >
          Vaciar
        </Button>
      </div>
      {!isDesktop && (
        <div className="flex items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[14px] text-ink">Sincronización entre dispositivos</div>
            <p className="text-[12.5px] text-ink-3">
              {!storage
                ? 'Necesita Redis conectado en Vercel (ver Acceso).'
                : sync.status === 'syncing'
                  ? 'Sincronizando…'
                  : sync.status === 'error'
                    ? `No se pudo sincronizar: ${sync.error ?? 'error'}`
                    : sync.lastAt
                      ? `Al día · ${formatAgo(sync.lastAt)}`
                      : 'Tu historial, favoritas y listas se comparten entre tus dispositivos.'}
            </p>
          </div>
          {storage && (
            <IconButton label="Sincronizar ahora" onClick={() => void syncNow()}>
              {sync.status === 'syncing' ? <Spinner /> : <RefreshCw size={16} />}
            </IconButton>
          )}
        </div>
      )}
      <ResetApp />
    </div>
  );
}
