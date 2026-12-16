import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { GATEWAY_MODELS, type AiProviderStatus, type ServiceId } from '@shared/types';
import { TIER_CHOICES, effortLabel, isTiered, modelLabel, type TieredProvider } from '@shared/aiModels';
import { cx } from '@/lib/cx';
import { bridge, isDesktop } from '@/platform/bridge';
import { pickAi, useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { useUpdates } from '@/stores/updates';
import { Button, IconButton, Kbd, Spinner, Toggle } from '@/components/ui';
import { AccessSettings } from '@/components/AccessSettings';
import { DataSettings } from '@/components/DataSettings';
import { GeminiKeySettings } from '@/components/GeminiKeySettings';
import { ModelPicker } from '@/components/ModelPicker';

const isMac = /Mac/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl';

const SHORTCUTS: Array<[ReactNode, string]> = [
  [<Kbd key="k">{MOD} K</Kbd>, 'Buscar'],
  [<Kbd key="sp">Espacio</Kbd>, 'Reproducir o pausar'],
  [<Kbd key="ar">← →</Kbd>, 'Retroceder o avanzar 10 s'],
  [<Kbd key="nx">{MOD} ← →</Kbd>, 'Anterior o siguiente'],
  [<Kbd key="v">↑ ↓</Kbd>, 'Volumen'],
  [<Kbd key="l">L</Kbd>, 'Favorita la que suena'],
  [<Kbd key="q">Q</Kbd>, 'Reproduciendo y cola'],
  [<Kbd key="r">Shift R</Kbd>, 'Radio de la que suena'],
  [<Kbd key="n">1 – 5</Kbd>, 'Cambiar de sección'],
];

function Section({ title, description, children, aside }: { title: string; description?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="border-t border-line pt-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-[28px] leading-none text-ink">{title}</h2>
          {description && <p className="mt-2 max-w-[560px] text-[13px] leading-relaxed text-ink-2">{description}</p>}
        </div>
        {aside}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-sunken py-0.5 pl-2 pr-0.5">
      <code className="select-text truncate font-mono text-[11.5px] text-ink-2">{command}</code>
      <IconButton
        size="xs"
        label={copied ? 'Copiado' : 'Copiar comando'}
        onClick={() =>
          void navigator.clipboard.writeText(command).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          })
        }
      >
        {copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
      </IconButton>
    </span>
  );
}

const AI_NOTES: Record<string, string> = {
  claude: 'Usa Claude Code con tu cuenta de Claude (Pro o Max).',
  chatgpt: 'Usa Codex con tu cuenta de ChatGPT (Plus, Pro o Team).',
  gemini: 'Usa Antigravity CLI, el reemplazo de Gemini CLI, con tu cuenta de Google (gratis, AI Pro o AI Ultra).',
  ollama: 'Un modelo que corre en tu equipo, sin cuenta.',
  gateway: 'La AI Gateway de tu cuenta de Vercel. Su crédito gratis pide una tarjeta registrada en Vercel.',
  geminiKey: 'Gemini de Google con tu clave gratis de AI Studio. Sin tarjeta; funciona también en el celular.',
};

/** Solo las herramientas del escritorio se conectan con «Iniciar sesión». */
const CLI_LOGIN = new Set(['claude', 'chatgpt', 'gemini']);

function GatewayModel() {
  const model = useSettings((s) => s.gatewayModel);
  return (
    <ModelPicker
      label="Modelo de la IA de Vercel"
      value={model}
      options={GATEWAY_MODELS.map((m) => ({ id: m.id as string, label: m.label, hint: m.hint }))}
      onChange={(v) => useSettings.getState().set({ gatewayModel: v })}
      note="Se paga por uso con el crédito de tu cuenta de Vercel."
    />
  );
}

function TierModel({ provider }: { provider: TieredProvider }) {
  const tier = useSettings((s) => s.aiTiers[provider] ?? '');
  return (
    <ModelPicker
      label={`Modelo de ${provider === 'chatgpt' ? 'ChatGPT' : 'Claude'}`}
      value={tier}
      options={TIER_CHOICES[provider]}
      onChange={(v) => useSettings.getState().set({ aiTiers: { ...useSettings.getState().aiTiers, [provider]: v } })}
      note="Con tu suscripción no pagas por consulta: cada exploración cuenta para tu límite de uso."
    />
  );
}

/** Los modelos que tu cuenta de Google tiene en Antigravity (los lista `agy models`). */
function AgyModel({ models }: { models: string[] }) {
  const model = useSettings((s) => s.agyModel);
  if (!models.length) return null;
  const options = [
    { id: '', label: 'Automático', hint: 'El modelo que Antigravity use por defecto' },
    ...models.slice(0, 12).map((m) => {
      const effort = effortLabel(m);
      return { id: m, label: `${modelLabel(m) ?? m}${effort ? ` · ${effort}` : ''}`, hint: `Usa «${m}» con tu cuenta de Google` };
    }),
  ];
  return (
    <ModelPicker
      label="Modelo de Antigravity"
      value={models.includes(model) ? model : ''}
      options={options}
      onChange={(v) => useSettings.getState().set({ agyModel: v })}
      note="Con tu cuenta no pagas por consulta: cada exploración cuenta para tu límite de uso."
    />
  );
}

function OllamaModel({ models }: { models: string[] }) {
  const model = useSettings((s) => s.ollamaModel);
  if (models.length < 2) return null;
  return (
    <ModelPicker
      label="Modelo de Ollama"
      value={models.includes(model) ? model : models[0]}
      options={models.slice(0, 5).map((m) => ({ id: m, label: m.replace(/:latest$/, ''), hint: `Usa «${m}», descargado en tu equipo.` }))}
      onChange={(v) => useSettings.getState().set({ ollamaModel: v })}
      note="Corre en tu computador: gratis y sin límite, pero más lento que los de suscripción."
    />
  );
}

function aiState(p: AiProviderStatus): { text: string; tone: 'ok' | 'muted' | 'warn' } {
  if (p.id === 'geminiKey' && !p.signedIn) return { text: 'Falta pegar tu clave', tone: 'muted' };
  if (!p.installed) {
    if (p.error) return { text: p.error, tone: 'warn' };
    const text = p.id === 'ollama' ? 'No detectado' : p.id === 'gateway' ? 'Se activa al desplegar en Vercel' : 'No instalado';
    return { text, tone: 'muted' };
  }
  if (p.error) return { text: p.error, tone: 'warn' };
  if (p.signedIn === false) return { text: 'Instalado · falta iniciar sesión', tone: 'warn' };
  if (p.signedIn === null) return { text: ['Instalado', p.account, 'la sesión se comprueba al explorar'].filter(Boolean).join(' · '), tone: 'ok' };
  return { text: ['Conectado', p.account, p.version].filter(Boolean).join(' · '), tone: 'ok' };
}

function AiRow({ provider, active }: { provider: AiProviderStatus; active: boolean }) {
  const busy = useAccounts((s) => s.busy === provider.id);
  const state = aiState(provider);
  const usable = provider.installed && provider.signedIn !== false;
  return (
    <div className="flex items-start gap-4 border-b border-line py-3.5">
      <button
        type="button"
        role="radio"
        aria-checked={active}
        aria-label={`Usar ${provider.label}`}
        disabled={!usable}
        onClick={() => useSettings.getState().set({ aiProvider: provider.id })}
        className={cx('mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full border transition-colors disabled:opacity-30', active ? 'border-accent' : 'border-line-2 hover:border-ink-3')}
      >
        {active && <span className="size-2.5 rounded-full bg-accent" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-[14px] font-medium text-ink">{provider.label}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-3">
            <span className={cx('size-1.5 shrink-0 rounded-full', state.tone === 'ok' ? 'bg-ok' : state.tone === 'warn' ? 'bg-[#c98a1b]' : 'bg-line-2')} />
            <span className="truncate">{state.text}</span>
          </span>
        </div>
        <p className="text-[12.5px] text-ink-3">{AI_NOTES[provider.id]}</p>
        {provider.id === 'gateway' && usable && <GatewayModel />}
        {active && usable && isTiered(provider.id) && <TierModel provider={provider.id} />}
        {active && usable && provider.id === 'ollama' && <OllamaModel models={provider.models ?? []} />}
        {active && usable && provider.id === 'gemini' && <AgyModel models={provider.models ?? []} />}
        {provider.id === 'geminiKey' && <GeminiKeySettings configured={Boolean(provider.signedIn)} />}
        {!provider.installed && provider.install && (
          <div className="mt-1.5">
            {provider.install.startsWith('http') ? (
              <button type="button" className="text-[12.5px] text-accent hover:underline" onClick={() => void bridge.system.openExternal(provider.install!)}>
                Descargar
              </button>
            ) : (
              <span className="flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
                {provider.install.startsWith('irm ') ? 'Instálalo en PowerShell:' : 'Instálalo en una terminal:'} <CopyCommand command={provider.install} />
              </span>
            )}
          </div>
        )}
      </div>
      <div className="shrink-0">
        {provider.installed && provider.signedIn === false && CLI_LOGIN.has(provider.id) ? (
          <Button size="sm" variant="primary" disabled={busy} icon={busy ? <Spinner size={13} className="text-accent-ink" /> : undefined} onClick={() => void useAccounts.getState().loginAi(provider.id)}>
            {busy ? 'Esperando…' : 'Iniciar sesión'}
          </Button>
        ) : usable && !active ? (
          <Button size="sm" variant="ghost" onClick={() => useSettings.getState().set({ aiProvider: provider.id })}>
            Usar
          </Button>
        ) : active ? (
          <span className="text-[12.5px] font-medium text-accent">En uso</span>
        ) : null}
      </div>
    </div>
  );
}

function AiSection() {
  const ai = useAccounts((s) => s.ai);
  const checked = useAccounts((s) => s.aiChecked);
  const preferred = useSettings((s) => s.aiProvider);
  const active = pickAi(ai, preferred);
  const [checking, setChecking] = useState(false);
  return (
    <Section
      title="Inteligencia artificial"
      description={
        isDesktop ? (
          <>
            Entiende frases como «rock sin guitarras», elige canciones concretas y escribe la nota sobre cada estilo. Usa <b className="font-medium text-ink">tu propia cuenta</b>: Atlas Sónico
            llama a la herramienta oficial de cada servicio instalada en tu equipo; nunca ve tu contraseña ni usa claves de API. Cada búsqueda cuenta para los límites de tu plan.
          </>
        ) : (
          <>
            Entiende frases como «rock sin guitarras», elige canciones concretas y escribe la nota sobre cada estilo. En la web lo más simple es{' '}
            <b className="font-medium text-ink">Gemini con tu clave gratis</b> de Google. Las respuestas se guardan, así repetir una búsqueda no gasta de nuevo.
          </>
        )
      }
      aside={
        <IconButton
          label="Buscar de nuevo"
          onClick={() => {
            setChecking(true);
            void useAccounts.getState().refreshAi().finally(() => setChecking(false));
          }}
        >
          {checking ? <Spinner /> : <RefreshCw size={16} />}
        </IconButton>
      }
    >
      {!checked ? (
        <div className="flex items-center gap-2 py-4 text-[13px] text-ink-3">
          <Spinner /> {isDesktop ? 'Buscando Claude, ChatGPT, Gemini y Ollama en este equipo…' : 'Revisando la IA disponible…'}
        </div>
      ) : (
        <div role="radiogroup" aria-label="IA para explorar">
          {ai.providers.map((p) => (
            <AiRow key={p.id} provider={p} active={active?.id === p.id} />
          ))}
          <div className="flex items-center gap-4 py-3.5">
            <button
              type="button"
              role="radio"
              aria-checked={preferred === 'none'}
              aria-label="No usar IA"
              onClick={() => useSettings.getState().set({ aiProvider: 'none' })}
              className={cx('grid size-[18px] shrink-0 place-items-center rounded-full border', preferred === 'none' ? 'border-accent' : 'border-line-2 hover:border-ink-3')}
            >
              {preferred === 'none' && <span className="size-2.5 rounded-full bg-accent" />}
            </button>
            <div>
              <div className="text-[14px] text-ink">Sin IA</div>
              <p className="text-[12.5px] text-ink-3">Las frases se interpretan con reglas sencillas y la nota viene de Wikipedia.</p>
            </div>
          </div>
        </div>
      )}
      {!isDesktop && (
        <p className="mt-2 text-[12.5px] text-ink-3">Para usar tus suscripciones de Claude, ChatGPT o Gemini, abre la app de escritorio: allí inician sesión con tu cuenta.</p>
      )}
    </Section>
  );
}

const SERVICES: Array<{ id: ServiceId; name: string; text: string }> = [
  { id: 'youtube', name: 'YouTube Music', text: 'Reproduce con tu cuenta (sin anuncios si tienes Premium), tus listas y «Me gusta». Sin conectar también funciona, de forma anónima.' },
  { id: 'spotify', name: 'Spotify', text: 'Busca en su catálogo, abre tus listas y guarda exploraciones como listas de Spotify. El audio suena vía YouTube Music.' },
];

/** Plan B de Spotify: copiar la cookie «sp_dc» de tu navegador, donde ya iniciaste sesión. */
function SpotifyCookieForm({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), []);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const busy = useAccounts((s) => s.busy === 'spotify');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const problem = await useAccounts.getState().spotifyCookie(value);
    if (problem) setError(problem);
    else onDone();
  };
  return (
    <form ref={ref} onSubmit={(e) => void submit(e)} className="mt-2.5 rounded-lg border border-line bg-sunken/50 p-3.5">
      <ol className="list-decimal space-y-1 pl-4 text-[12.5px] leading-relaxed text-ink-2">
        <li>
          En Chrome o Edge abre{' '}
          <button type="button" className="font-medium text-accent hover:underline" onClick={() => void bridge.system.openExternal('https://open.spotify.com')}>
            open.spotify.com
          </button>{' '}
          e inicia sesión como siempre.
        </li>
        <li>
          Pulsa <Kbd>F12</Kbd> → pestaña «Aplicación» (Application) → «Cookies» → https://open.spotify.com.
        </li>
        <li>Busca la fila «sp_dc», copia su valor (una línea larga) y pégalo aquí.</li>
      </ol>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-56">
          <span className="sr-only">Valor de sp_dc</span>
          <input
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Pega el valor de sp_dc"
            autoComplete="off"
            spellCheck={false}
            className="block h-9 w-full border-b border-line-2 bg-transparent font-mono text-[13px] outline-none transition-colors placeholder:font-sans placeholder:text-ink-3 focus:border-accent"
          />
        </label>
        <Button type="submit" size="sm" variant="primary" disabled={busy || !value.trim()} icon={busy ? <Spinner size={13} className="text-accent-ink" /> : undefined}>
          {busy ? 'Probando…' : 'Conectar'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
        Es tu sesión de Spotify: queda guardada solo en este computador, como en un navegador, y no se envía a ningún otro lugar. No la compartas con nadie. Para quitarla, pulsa
        «Desconectar».
      </p>
      {error && (
        <p role="alert" className="mt-2 text-[12.5px] text-[#a8710f]">
          {error}
        </p>
      )}
    </form>
  );
}

function ServiceRow({ id, name, text }: { id: ServiceId; name: string; text: string }) {
  const account = useAccounts((s) => s.accounts[id]);
  const loading = useAccounts((s) => s.loading);
  const busy = useAccounts((s) => s.busy === id);
  const help = useAccounts((s) => id === 'spotify' && s.spotifyHelp);
  const [manual, setManual] = useState(false);
  const cookie = manual || help;
  const setCookie = (open: boolean) => {
    setManual(open);
    if (!open) useAccounts.getState().setSpotifyHelp(false);
  };
  return (
    <div className="border-b border-line py-3.5 last:border-0">
      <div className="flex items-center gap-4">
        <div className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-sunken font-display text-[16px] text-ink-2">
          {account.avatar ? <img src={account.avatar} alt="" className="size-full object-cover" /> : name[0]}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-[14px] font-medium text-ink">{name}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-3">
              <span className={cx('size-1.5 shrink-0 rounded-full', account.connected ? 'bg-ok' : 'bg-line-2')} />
              <span className="truncate">{loading ? 'Comprobando…' : account.connected ? ['Conectado', account.name, account.plan].filter(Boolean).join(' · ') : 'Sin conectar'}</span>
            </span>
          </div>
          <p className="text-[12.5px] text-ink-3">{account.error ?? text}</p>
          {id === 'spotify' && isDesktop && !account.connected && !cookie && (
            <button type="button" className="mt-1 text-[12.5px] text-accent hover:underline" onClick={() => setCookie(true)}>
              ¿No te deja entrar? Conéctalo desde tu navegador
            </button>
          )}
        </div>
        <div className="shrink-0">
          {account.connected ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void useAccounts.getState().logout(id)}>
              Desconectar
            </Button>
          ) : (
            <Button size="sm" variant="primary" disabled={!isDesktop || busy} icon={busy ? <Spinner size={13} className="text-accent-ink" /> : undefined} onClick={() => void useAccounts.getState().login(id)}>
              {busy ? 'Esperando…' : 'Conectar'}
            </Button>
          )}
        </div>
      </div>
      {cookie && !account.connected && isDesktop && <SpotifyCookieForm onDone={() => setCookie(false)} />}
    </div>
  );
}

function UpdatesRow() {
  const state = useUpdates((s) => s.state);
  if (!state) return null;
  if (state.status === 'unsupported') {
    return <p className="mt-2 text-[12.5px] text-ink-3">Las actualizaciones automáticas funcionan en la app instalada (Windows o el AppImage de Linux).</p>;
  }
  const busy = state.status === 'checking' || state.status === 'downloading';
  const text = {
    idle: 'Busca versiones nuevas sola al abrir y cada 4 horas.',
    checking: 'Buscando versiones nuevas…',
    current: 'Tienes la última versión.',
    downloading: `Descargando la versión ${state.available ?? 'nueva'}${state.progress ? ` · ${state.progress} %` : '…'}`,
    ready: `La versión ${state.available} está lista. Se instala sola al cerrar la app.`,
    error: state.error ?? 'No pude buscar actualizaciones.',
  }[state.status];
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line px-3.5 py-2.5">
      <p className={cx('flex min-w-0 flex-1 basis-60 items-center gap-2 text-[13px]', state.status === 'error' ? 'text-[#a8710f]' : 'text-ink-2')}>
        {busy && <Spinner size={13} />}
        {state.status === 'ready' && <span className="size-1.5 shrink-0 rounded-full bg-accent" />}
        {text}
      </p>
      {state.status === 'ready' ? (
        <Button size="sm" variant="primary" onClick={() => useUpdates.getState().install()}>
          Reiniciar y actualizar
        </Button>
      ) : (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void useUpdates.getState().check()}>
          {state.status === 'error' ? 'Reintentar' : 'Buscar ahora'}
        </Button>
      )}
    </div>
  );
}

export function SettingsView() {
  const continueWithRadio = useSettings((s) => s.continueWithRadio);
  const [version, setVersion] = useState('');
  useEffect(() => {
    void bridge.system.version().then(setVersion).catch(() => undefined);
  }, []);

  return (
    <div data-scroll className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[760px] flex-col gap-10 px-5 pb-20 pt-8 sm:px-8">
        <h1 className="font-display text-[44px] leading-none text-ink">Ajustes</h1>

        {!isDesktop && (
          <Section title="Acceso" description="Esta página es privada: pide tu usuario y contraseña en cada dispositivo nuevo.">
            <AccessSettings />
          </Section>
        )}

        <AiSection />

        {isDesktop ? (
          <Section title="Música" description="Inicia sesión en la página oficial de cada servicio. La sesión queda solo en este equipo; desconectar aquí no cierra tu sesión en otros lugares.">
            {SERVICES.map((s) => (
              <ServiceRow key={s.id} {...s} />
            ))}
          </Section>
        ) : (
          <Section
            title="Música"
            description="En la web las búsquedas en YouTube Music son anónimas y la música suena con el reproductor de YouTube. Tus listas y «Me gusta» de YouTube Music y Spotify se conectan en la app de escritorio."
          >
            {null}
          </Section>
        )}

        <Section title="Reproducción">
          <div className="flex items-center justify-between gap-4 py-1">
            <div>
              <div className="text-[14px] text-ink">Seguir con la radio al terminar</div>
              <p className="text-[12.5px] text-ink-3">Cuando se acaba la cola, continúa con canciones parecidas.</p>
            </div>
            <Toggle label="Seguir con la radio" checked={continueWithRadio} onChange={(v) => useSettings.getState().set({ continueWithRadio: v })} />
          </div>
        </Section>

        <Section title="Datos y velocidad" description="Las búsquedas, las notas y las exploraciones se guardan en este dispositivo para que repetirlas sea instantáneo.">
          <DataSettings />
        </Section>

        <Section title="Atajos">
          <div className="grid gap-x-8 sm:grid-cols-2">
            {SHORTCUTS.map(([keys, label]) => (
              <div key={label} className="flex items-center justify-between gap-3 border-b border-line py-2 text-[13px]">
                <span className="text-ink-2">{label}</span>
                {keys}
              </div>
            ))}
          </div>
        </Section>

        <Section title="Acerca de">
          <p className="text-[13px] leading-relaxed text-ink-2">
            Atlas Sónico {version && `${version} `}· uso personal.{' '}
            {isDesktop
              ? 'Tu historial, favoritas y listas guardadas viven solo en este equipo.'
              : 'Tu historial, favoritas y listas guardadas se sincronizan entre tus dispositivos cuando hay Redis conectado.'}{' '}
            El país de cada artista se consulta en MusicBrainz, una base musical abierta.
          </p>
          {isDesktop && <UpdatesRow />}
          <button type="button" className="mt-2 text-[12.5px] text-accent hover:underline" onClick={() => useUi.getState().setView('explore')}>
            Volver a explorar
          </button>
        </Section>
      </div>
    </div>
  );
}
