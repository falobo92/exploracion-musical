import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { cacheClear, cacheCount } from '@/lib/cache';
import { knowledgeClear, knowledgeStats } from '@/lib/knowledge';
import { syncNow, useSync } from '@/lib/syncEngine';
import { hasAccounts } from '@/platform/bridge';
import { useAuth } from '@/stores/auth';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';
import { formatAgo, plural } from '@/lib/format';
import { Button, IconButton, Spinner } from './ui';
import { ResetApp } from './ResetApp';

/** Ajustes › Datos y velocidad: caché local y sincronización de la biblioteca. */
export function DataSettings() {
  const [count, setCount] = useState<number | null>(null);
  const [known, setKnown] = useState<{ searches: number; tracks: number } | null>(null);
  const recent = useExplore((s) => s.recent.length);
  const sync = useSync();
  const storage = useAuth((s) => s.session?.storage ?? false);

  useEffect(() => {
    void cacheCount().then(setCount);
    void knowledgeStats().then(setKnown);
  }, []);

  return (
    <div className="grid gap-0">
      <div className="flex items-center justify-between gap-4 border-b border-line py-3.5">
        <div>
          <div className="text-[15px] font-semibold text-ink">Caché de este dispositivo</div>
          <p className="text-[13px] text-ink-3">
            {count === null ? 'Contando…' : plural(count, 'respuesta guardada', 'respuestas guardadas')}, {plural(recent, 'búsqueda reciente', 'búsquedas recientes')} para sugerirte
          </p>
          {known && (known.searches > 0 || known.tracks > 0) && (
            <p className="text-[13px] text-ink-3">
              {plural(known.searches, 'búsqueda guardada', 'búsquedas guardadas')} y {plural(known.tracks, 'canción', 'canciones')} con el país del artista comprobado en catálogos
            </p>
          )}
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            await cacheClear();
            await knowledgeClear();
            useExplore.setState({ recent: [] });
            setCount(0);
            setKnown({ searches: 0, tracks: 0 });
            useUi.getState().toast('Caché vaciada. Las próximas búsquedas se harán de nuevo.', 'info');
          }}
        >
          Vaciar
        </Button>
      </div>
      {!hasAccounts && (
        <div className="flex items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[15px] font-semibold text-ink">Sincronización entre dispositivos</div>
            <p className="text-[13px] text-ink-3">
              {!storage
                ? 'Necesita Redis conectado en Vercel (ver Acceso).'
                : sync.status === 'syncing'
                  ? 'Sincronizando…'
                  : sync.status === 'error'
                    ? `No se pudo sincronizar: ${sync.error ?? 'error'}`
                    : sync.lastAt
                      ? `Al día, ${formatAgo(sync.lastAt)}`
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
