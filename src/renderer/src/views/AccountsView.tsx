import { useEffect, useState, type ReactNode } from 'react';
import { Cpu, Database, LogIn, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import type { ServiceId } from '@shared/types';
import { cx } from '@/lib/cx';
import { bridge, isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { Button, Kbd, Sonar, Toggle } from '@/components/ui';

const isMac = /Mac/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl';

const SHORTCUTS: Array<[ReactNode, string]> = [
  [<Kbd key="a">Espacio</Kbd>, 'Reproducir / pausar'],
  [<><Kbd>←</Kbd> <Kbd>→</Kbd></>, 'Retroceder / avanzar 10 s'],
  [<><Kbd>{MOD}</Kbd> <Kbd>←</Kbd> <Kbd>→</Kbd></>, 'Anterior / siguiente'],
  [<><Kbd>↑</Kbd> <Kbd>↓</Kbd></>, 'Volumen'],
  [<Kbd key="m">M</Kbd>, 'Silenciar'],
  [<Kbd key="l">L</Kbd>, 'Favorita la que suena'],
  [<Kbd key="s">S</Kbd>, 'Aleatorio'],
  [<Kbd key="r">R</Kbd>, 'Repetir (no / todo / una)'],
  [<><Kbd>Shift</Kbd> <Kbd>R</Kbd></>, 'Radio a partir de la que suena'],
  [<Kbd key="q">Q</Kbd>, 'Mostrar la cola'],
  [<Kbd key="v">V</Kbd>, 'Sonando y vídeo'],
  [<><Kbd>{MOD}</Kbd> <Kbd>K</Kbd></>, 'Búsqueda rápida'],
  [<Kbd key="slash">/</Kbd>, 'Escribir en Explorar'],
  [<><Kbd>1</Kbd>…<Kbd>5</Kbd></>, 'Cambiar de sección'],
  [<Kbd key="esc">Esc</Kbd>, 'Cerrar panel'],
];

function ServiceCard({ service, title, accent, features, note }: { service: ServiceId; title: string; accent: string; features: string[]; note?: string }) {
  const account = useAccounts((s) => s.accounts[service]);
  const busy = useAccounts((s) => s.busy);
  const loading = useAccounts((s) => s.loading);
  const waiting = busy === service;
  return (
    <div className={cx('ticks flex flex-col gap-4 rounded-2xl border bg-deep/60 p-5', account.connected ? 'border-sonar/40' : 'border-kelp/60')}>
      <div className="flex items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full border border-kelp" style={{ background: `radial-gradient(circle at 30% 30%, ${accent}55, transparent 70%)` }}>
          {account.avatar ? <img src={account.avatar} alt="" className="size-full object-cover" /> : <span className="font-display text-[13px]" style={{ color: accent }}>{title[0]}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-[15px] font-medium">{title}</h3>
          <div className="flex items-center gap-1.5 text-[12.5px]">
            {loading ? (
              <span className="text-fog">Comprobando…</span>
            ) : account.connected ? (
              <>
                <span className="size-1.5 rounded-full bg-sonar shadow-[0_0_8px_rgb(13_223_242)]" />
                <span className="truncate text-foam">{account.name ?? 'Conectado'}</span>
                {account.handle && <span className="truncate text-fog">{account.handle}</span>}
                {account.plan && <span className="rounded-full border border-ember/50 px-1.5 font-mono text-[9.5px] uppercase text-ember">{account.plan}</span>}
              </>
            ) : (
              <>
                <span className="size-1.5 rounded-full bg-kelp" />
                <span className="text-mist">Sin conectar</span>
              </>
            )}
          </div>
          {account.error && <div className="mt-1 text-[12px] text-coral">{account.error}</div>}
        </div>
      </div>
      <ul className="flex flex-col gap-1.5 text-[12.5px] text-mist">
        {features.map((f) => (
          <li key={f} className="flex gap-2">
            <span className="mt-[7px] size-1 shrink-0 rounded-full" style={{ background: accent }} />
            {f}
          </li>
        ))}
      </ul>
      {note && <p className="text-[11.5px] leading-relaxed text-fog">{note}</p>}
      <div className="mt-auto flex gap-2">
        {account.connected ? (
          <>
            <Button size="sm" variant="ghost" icon={<LogOut size={14} />} disabled={waiting} onClick={() => void useAccounts.getState().logout(service)}>
              Cerrar sesión aquí
            </Button>
            <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} disabled={waiting} onClick={() => void useAccounts.getState().login(service)}>
              Cambiar de cuenta
            </Button>
          </>
        ) : (
          <Button variant="primary" icon={waiting ? <Sonar size={14} /> : <LogIn size={15} />} disabled={!isDesktop || waiting} onClick={() => void useAccounts.getState().login(service)}>
            {waiting ? 'Esperando a que inicies sesión…' : `Conectar ${title}`}
          </Button>
        )}
      </div>
    </div>
  );
}

function AiCard() {
  const ai = useAccounts((s) => s.ai);
  const model = useSettings((s) => s.aiModel);
  const [checking, setChecking] = useState(false);
  return (
    <div className={cx('ticks flex flex-col gap-4 rounded-2xl border bg-deep/60 p-5', ai.available ? 'border-sonar/40' : 'border-kelp/60')}>
      <div className="flex items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-full border border-kelp text-ember">
          <Cpu size={18} />
        </div>
        <div className="flex-1">
          <h3 className="font-display text-[15px] font-medium">IA local <span className="font-mono text-[10px] uppercase tracking-wider text-fog">opcional</span></h3>
          <div className="text-[12.5px] text-mist">{ai.available ? `Ollama activo · ${ai.models.length} modelo${ai.models.length === 1 ? '' : 's'}` : 'Ollama no detectado en este equipo'}</div>
        </div>
      </div>
      <p className="text-[12.5px] leading-relaxed text-mist">
        Para frases libres («música para un viaje en tren por los Andes»), Atlas Sónico puede pedir ideas a un modelo que corre en tu equipo, sin claves ni cuentas. Cada idea se verifica en YouTube Music antes de mostrarse.
      </p>
      {ai.available ? (
        <label className="flex items-center gap-3 text-[12.5px]">
          <span className="label-mono">Modelo</span>
          <select
            value={model}
            onChange={(e) => useSettings.getState().set({ aiModel: e.target.value })}
            className="h-8 flex-1 rounded-lg border border-kelp bg-hull px-2 text-[12.5px] text-foam outline-none focus:border-sonar/60"
          >
            <option value="">Automático ({ai.models[0]})</option>
            {ai.models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="rounded-lg border border-dashed border-kelp p-3 font-mono text-[11px] leading-relaxed text-fog">
          1. Instala Ollama (ollama.com)
          <br />
          2. En una terminal: <span className="select-text text-mist">ollama pull llama3.2</span>
          <br />
          3. Vuelve aquí y pulsa «Buscar de nuevo»
        </p>
      )}
      <div className="mt-auto">
        <Button
          size="sm"
          variant="ghost"
          icon={checking ? <Sonar size={14} /> : <RefreshCw size={14} />}
          onClick={() => {
            setChecking(true);
            void useAccounts.getState().refreshAi().finally(() => setChecking(false));
          }}
        >
          Buscar de nuevo
        </Button>
      </div>
    </div>
  );
}

export function AccountsView() {
  const continueWithRadio = useSettings((s) => s.continueWithRadio);
  const [version, setVersion] = useState('');
  useEffect(() => {
    void bridge.system.version().then(setVersion).catch(() => undefined);
  }, []);

  return (
    <div data-scroll className="h-full overflow-y-auto p-4 md:p-6">
      <div className="label-mono mb-2">Cuentas y ajustes</div>
      <h1 className="max-w-2xl font-display text-[22px] font-medium leading-tight tracking-tight">
        Sin claves de API. <span className="text-sonar">Con tus propias sesiones.</span>
      </h1>
      <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-mist">
        Inicias sesión en las páginas oficiales de cada servicio, dentro de la app. Las cookies quedan guardadas solo en este equipo, en un espacio aparte del resto de la app, y nunca pasan por ningún servidor nuestro: no hay servidor.
      </p>

      {!isDesktop && (
        <div className="mt-4 max-w-2xl rounded-xl border border-ember/40 bg-ember/5 p-4 text-[13px] leading-relaxed text-foam/90">
          Estás en el <b>modo navegador</b>: aquí no se pueden usar tus cuentas (los navegadores lo impiden). Ejecuta la app de escritorio con <span className="font-mono text-ember">npm run dev</span> o instálala con <span className="font-mono text-ember">npm run dist</span>.
        </div>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        <ServiceCard
          service="youtube"
          title="YouTube Music"
          accent="#ff4e45"
          features={[
            'Reproduce todo con tu cuenta (sin anuncios si tienes Premium)',
            'Búsquedas y radios con tus gustos',
            'Tus listas y «Me gusta»; crear listas y marcar canciones',
          ]}
          note="Sin conectar también funciona: busca y reproduce de forma anónima."
        />
        <ServiceCard
          service="spotify"
          title="Spotify"
          accent="#1ed760"
          features={['Buscar en el catálogo de Spotify', 'Ver y reproducir tus listas', 'Guardar exploraciones como listas de Spotify', 'Abrir canciones en la app de Spotify']}
          note="La reproducción dentro de Atlas Sónico va por YouTube Music: Spotify no permite reproducir fuera de su app sin una clave de desarrollador."
        />
        <AiCard />
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="flex flex-col gap-4">
          <h2 className="font-display text-[15px] font-medium">Reproducción</h2>
          <label className="flex items-center justify-between gap-4 rounded-xl border border-kelp/60 bg-deep/40 p-4">
            <span>
              <span className="block text-[13.5px]">Seguir con la radio al terminar</span>
              <span className="block text-[12px] text-mist">Cuando se acaba la cola, continúa con canciones parecidas de YouTube Music.</span>
            </span>
            <Toggle label="Seguir con la radio" checked={continueWithRadio} onChange={(v) => useSettings.getState().set({ continueWithRadio: v })} />
          </label>
          <div className="flex items-start gap-3 rounded-xl border border-kelp/60 bg-deep/40 p-4 text-[12.5px] leading-relaxed text-mist">
            <Database size={16} className="mt-0.5 shrink-0 text-sonar" />
            <span>
              El país de cada artista se consulta en <b className="text-foam">MusicBrainz</b>, una base de datos musical abierta y gratuita. Tu historial, favoritas y exploraciones se guardan solo en este equipo.
            </span>
          </div>
          <div className="flex items-start gap-3 rounded-xl border border-kelp/60 bg-deep/40 p-4 text-[12.5px] leading-relaxed text-mist">
            <ShieldCheck size={16} className="mt-0.5 shrink-0 text-sonar" />
            <span>«Cerrar sesión aquí» borra las cookies de ese servicio en Atlas Sónico; no cierra tu sesión en el navegador ni en otros dispositivos.</span>
          </div>
        </section>
        <section>
          <h2 className="mb-4 font-display text-[15px] font-medium">Atajos de teclado</h2>
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {SHORTCUTS.map(([keys, label]) => (
              <div key={label} className="flex items-center justify-between gap-3 border-b border-kelp/30 pb-2 text-[12.5px]">
                <span className="text-mist">{label}</span>
                <span className="flex shrink-0 items-center gap-1 text-fog">{keys}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="mt-10 font-mono text-[10.5px] uppercase tracking-[0.16em] text-fog">Atlas Sónico {version && `v${version}`} · uso personal</div>
    </div>
  );
}
