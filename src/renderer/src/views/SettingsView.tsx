import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { CrateInfo } from '@shared/crates';
import { Check, ChevronDown, Copy, Lock, RefreshCw } from '@/components/icons';
import { SPOTIFY_PKCE_REDIRECT_URI, isValidSpotifyClientId } from '@shared/spotifyPkce';
import { isCli, lockedOn } from '@shared/aiDevices';
import type { AccountStatus, AiProviderId, AiProviderStatus, ServiceId } from '@shared/types';
import { nameWidth } from '@/lib/nameWidth';
import { cx } from '@/lib/cx';
import { choiceKeys } from '@/lib/choiceKeys';
import { bridge, hasAccounts, isDesktop, isPhone } from '@/platform/bridge';
import { device, isTouch } from '@/platform/device';
import { useMusicAccounts } from '@/stores/desk';
import { limitedLabel, pickAi, useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { useUi, type SettingsSection } from '@/stores/ui';
import { useUpdates } from '@/stores/updates';
import { Artwork, Button, IconButton, Kbd, Spinner, Toggle } from '@/components/ui';
import { AccessSettings } from '@/components/AccessSettings';
import { DataSettings } from '@/components/DataSettings';
import { AiBench } from '@/components/AiBench';
import { aiChain } from '@/lib/ai';
import { ApiKeySettings } from '@/components/ApiKeySettings';
import { COMPAT_PROVIDERS, KEY_IDS, isCompatId, isKeyId } from '@shared/aiApi';
import { DeskSettings } from '@/components/DeskSettings';
import { PhoneSettings } from '@/components/PhoneSettings';
import { ModelPicker } from '@/components/ModelPicker';
import { AiUsageMonitor } from '@/components/AiUsageMonitor';

const isMac = /Mac/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl';

const SHORTCUTS: Array<[ReactNode, string]> = [
  [<Kbd key="k">{MOD} K</Kbd>, 'Buscar'],
  [<Kbd key="sp">Espacio</Kbd>, 'Reproducir o pausar'],
  [<Kbd key="ar">← →</Kbd>, 'Retroceder o avanzar 10 s'],
  [<Kbd key="nx">{MOD} ← →</Kbd>, 'Anterior o siguiente'],
  [<Kbd key="sar">Shift ← →</Kbd>, 'Retroceder o avanzar 30 s'],
  [<Kbd key="v">↑ ↓</Kbd>, 'Volumen'],
  [<Kbd key="m">M</Kbd>, 'Silenciar o activar el sonido'],
  [<Kbd key="s">S</Kbd>, 'Aleatorio'],
  [<Kbd key="rp">R</Kbd>, 'Repetir'],
  [<Kbd key="sl">/</Kbd>, 'Ir al buscador'],
  [<Kbd key="g">G</Kbd>, 'Seguir el avión en el globo o soltar la cámara'],
  [<Kbd key="bk">{isMac ? '⌥' : 'Alt'} ← →</Kbd>, 'Volver al lugar anterior o al siguiente'],
  [<Kbd key="esc">Esc</Kbd>, 'Cerrar el panel o subir un nivel en el atlas'],
  [<Kbd key="l">L</Kbd>, 'Favorita la que suena'],
  [<Kbd key="q">Q o V</Kbd>, 'Reproduciendo y cola'],
  [<Kbd key="i">I</Kbd>, 'Historia y disco de la canción'],
  [<Kbd key="r">Shift R</Kbd>, 'Radio de la que suena'],
  [<Kbd key="n">1 – 4</Kbd>, 'Cambiar de sección'],
  [<Kbd key="mv">{isMac ? '⌥' : 'Alt'} ↑ ↓</Kbd>, 'Mover en la cola la canción enfocada'],
];

function Section({ title, description, children, aside }: { title: string; description?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="min-w-0 border-t border-line pt-8 first:border-0 first:pt-0 max-md:pt-5">
      <div className="flex items-start justify-between gap-4">
        <h2 className="headline min-w-0 text-display text-ink max-md:text-heading">{title}</h2>
        {/* Sin alto propio: el botón no separa el título de su descripción. */}
        {aside && <div className="flex h-0">{aside}</div>}
      </div>
      {description && <p className="mt-2.5 max-w-[560px] text-body leading-relaxed text-ink-2 max-md:mt-1.5">{description}</p>}
      <div className="mt-4 min-w-0 max-md:mt-3">{children}</div>
    </section>
  );
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-sunken py-0.5 pl-2 pr-0.5">
      <code className="select-text truncate font-mono text-note text-ink-2">{command}</code>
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
  geminiKey: 'Gemini de Google con una clave gratis de AI Studio. Sin tarjeta.',
};

/** Cómo se llega a cada IA: así se agrupan. */
const AI_GROUPS: Array<{ title: string; ids: AiProviderId[] }> = [
  { title: 'Con tu cuenta', ids: ['claude', 'chatgpt', 'gemini'] },
  { title: 'Con una clave', ids: KEY_IDS },
  { title: 'Otras', ids: ['ollama', 'gateway'] },
];
/** Nombres de las que este aparato no puede ni detectar. */
const AI_NAMES: Partial<Record<AiProviderId, string>> = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', ollama: 'Ollama', gateway: 'IA de Vercel' };

/** Qué se paga con cada IA (debajo del selector de modelo). */
const COST_NOTES: Partial<Record<string, string>> = {
  claude: 'Con tu suscripción no pagas por consulta: cada exploración cuenta para tu límite de uso.',
  chatgpt: 'Con tu suscripción no pagas por consulta: cada exploración cuenta para tu límite de uso.',
  gemini: 'Con tu cuenta no pagas por consulta: cada exploración cuenta para tu límite de uso.',
  ollama: 'Corre en tu computador: gratis y sin límite, pero más lento que los de suscripción.',
  geminiKey: 'Gratis con tu clave; si se acaba la cuota del día, la app prueba sola con otro modelo.',
  gateway: 'Se paga por uso con el crédito de tu cuenta de Vercel.',
};

function aiState(p: AiProviderStatus): { text: string; tone: 'ok' | 'muted' | 'warn' } {
  if (isKeyId(p.id) && !p.signedIn) return p.error ? { text: p.error, tone: 'warn' } : { text: 'Sin clave', tone: 'muted' };
  if (!p.installed) {
    if (p.error) return { text: p.error, tone: 'warn' };
    const text = p.id === 'ollama' ? 'No detectado' : p.id === 'gateway' ? 'Se activa al desplegar en Vercel' : 'No instalado';
    return { text, tone: 'muted' };
  }
  if (p.error) return { text: p.error, tone: 'warn' };
  if (p.signedIn === false) return { text: 'Instalado, falta iniciar sesión', tone: 'warn' };
  if (p.signedIn === null) return { text: ['Instalado', p.account, 'la sesión se comprueba al explorar'].filter(Boolean).join(', '), tone: 'ok' };
  return { text: ['Conectado', p.account, p.version].filter(Boolean).join(', '), tone: 'ok' };
}

function Radio({ on, label, disabled, onSelect }: { on: boolean; label: string; disabled?: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      aria-label={label}
      disabled={disabled}
      onClick={onSelect}
      className={cx("relative mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full border transition-colors after:absolute after:-inset-[7px] after:content-[''] disabled:opacity-30 max-md:after:-inset-[12px]", on ? 'border-ink' : 'border-line-2 hover:border-ink-3')}
    >
      {on && <span className="size-2.5 rounded-full bg-ink" />}
    </button>
  );
}

/** Una IA que este aparato no puede usar: se ve, con el motivo, pero no se elige. */
function LockedRow({ id, reason }: { id: AiProviderId; reason: string }) {
  return (
    <div className="grid grid-cols-[18px_minmax(0,1fr)] items-center gap-x-3 border-b border-line py-3 text-ink-3">
      <Lock size={15} aria-hidden className="justify-self-center" />
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 text-label">
        <span className="text-body font-medium text-ink-2">{AI_NAMES[id]}</span>
        <span>{reason}</span>
      </p>
    </div>
  );
}

/** `chosen`: la elegiste tú. `active`: es la que responde ahora (con «Automática» puede ser cualquiera). */
function AiRow({ provider, chosen, active }: { provider: AiProviderStatus; chosen: boolean; active: boolean }) {
  const busy = useAccounts((s) => s.busy === provider.id);
  const state = aiState(provider);
  const usable = provider.installed && provider.signedIn !== false;
  // Lo del computador se instala y se conecta en él. Ollama también puede estar en el equipo donde abres la web.
  const here = isDesktop || (!isPhone && provider.id === 'ollama');
  return (
    <div className="grid grid-cols-[18px_minmax(0,1fr)] items-start gap-x-3 gap-y-2 border-b border-line py-4 sm:grid-cols-[18px_minmax(0,1fr)_auto]">
      <Radio on={chosen} label={`Usar ${provider.label}`} disabled={!usable} onSelect={() => useSettings.getState().set({ aiProvider: provider.id })} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-body font-semibold text-ink">{provider.label}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-label text-ink-3">
            <span className={cx('size-1.5 shrink-0 rounded-full', state.tone === 'ok' ? 'bg-ok' : state.tone === 'warn' ? 'bg-warn' : 'bg-line-2')} />
            <span className="truncate">{state.text}</span>
          </span>
        </div>
        <p className="text-label text-ink-3">{isCompatId(provider.id) ? COMPAT_PROVIDERS[provider.id].note : AI_NOTES[provider.id]}</p>
        {active && usable && <ModelPicker provider={provider} note={isCompatId(provider.id) ? (COMPAT_PROVIDERS[provider.id].free ? 'Gratis mientras quede cupo.' : 'Cada consulta se cobra en tu cuenta.') : COST_NOTES[provider.id]} />}
        {isKeyId(provider.id) && bridge.platform !== 'linked' && <ApiKeySettings id={provider.id} configured={Boolean(provider.signedIn)} />}
        {!here && !usable && !isKeyId(provider.id) && provider.id !== 'gateway' && <p className="text-label text-ink-3">Se conecta en tu computador, en Ajustes.</p>}
        {here && !provider.installed && provider.install && (
          <div className="mt-1.5">
            {provider.install.startsWith('http') ? (
              <button type="button" className="link min-h-8 text-label text-ink" onClick={() => void bridge.system.openExternal(provider.install!)}>
                Descargar
              </button>
            ) : (
              <span className="flex flex-wrap items-center gap-2 text-label text-ink-3">
                {provider.install.startsWith('irm ') ? 'Instálalo en PowerShell:' : 'Instálalo en una terminal:'} <CopyCommand command={provider.install} />
              </span>
            )}
          </div>
        )}
      </div>
      <div className="shrink-0 empty:hidden max-sm:col-start-2">
        {here && provider.installed && provider.signedIn === false && isCli(provider.id) ? (
          <Button size="sm" variant="primary" disabled={busy} icon={busy ? <Spinner size={13} className="text-cta-ink" /> : undefined} onClick={() => void useAccounts.getState().loginAi(provider.id)}>
            {busy ? 'Esperando…' : 'Iniciar sesión'}
          </Button>
        ) : active ? (
          <span className="text-label font-semibold text-ink">En uso</span>
        ) : usable ? (
          <Button size="sm" variant="ghost" onClick={() => useSettings.getState().set({ aiProvider: provider.id })}>
            Usar
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function AiSection() {
  const ai = useAccounts((s) => s.ai);
  const checked = useAccounts((s) => s.aiChecked);
  const preferred = useSettings((s) => s.aiProvider);
  const aiWebScene = useSettings((s) => s.aiWebScene);
  const aiTasteSummary = useSettings((s) => s.aiTasteSummary);
  const active = pickAi(ai, preferred);
  const [checking, setChecking] = useState(false);
  const cliActive = active && isCli(active.id);
  const aiBackup = useSettings((s) => s.aiBackup);
  const withKey = ai.providers.filter((p) => isKeyId(p.id) && p.signedIn);
  const automatic = preferred !== 'none' && active?.id !== preferred;
  const backups = active ? aiChain(active).slice(1) : [];
  return (
    <Section
      title="Inteligencia artificial"
      description={
        isDesktop
          ? 'Interpreta tus búsquedas, propone canciones y escribe las notas. Aquí puedes usar tus cuentas de Claude, ChatGPT y Gemini, claves gratuitas, o las dos cosas a la vez.'
          : isPhone
            ? 'Interpreta tus búsquedas, propone canciones y escribe las notas. En el teléfono funciona con claves (la de Gemini es gratis y no pide tarjeta) y, con tu computador conectado, también con tus cuentas de Claude, ChatGPT y Gemini.'
            : 'Interpreta tus búsquedas, propone canciones y escribe las notas. Aquí funciona con claves (la de Gemini es gratis y no pide tarjeta) y, con tu computador conectado, también con tus cuentas de Claude, ChatGPT y Gemini.'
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
        <div className="flex items-center gap-2 py-4 text-label text-ink-3">
          <Spinner /> {isDesktop ? 'Buscando Claude, ChatGPT, Gemini y Ollama en este equipo…' : 'Revisando la IA disponible…'}
        </div>
      ) : (
        <div role="radiogroup" onKeyDown={choiceKeys} aria-label="IA para explorar">
          <div className="grid grid-cols-[18px_minmax(0,1fr)] items-start gap-x-3 border-b border-line pb-4">
            <Radio on={automatic} label="Automática" onSelect={() => useSettings.getState().set({ aiProvider: '' })} />
            <div>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-body font-semibold text-ink">Automática</span>
                {automatic && <span className="text-label text-ink-3">{active ? `Ahora usa ${active.label}` : 'Todavía no hay ninguna conectada'}</span>}
              </div>
              <p className="text-label text-ink-3">
                {isDesktop ? 'En este computador usa primero tus cuentas y, si no hay, tus claves gratuitas.' : device === 'linked' ? 'Usa primero las cuentas de tu computador y, si no contesta, tus claves gratuitas.' : `En ${device === 'phone' ? 'el teléfono' : 'la web'} usa tus claves gratuitas.`} Las que cobran por consulta solo se usan si las eliges.
              </p>
            </div>
          </div>
          {AI_GROUPS.filter((group) => group.ids.some((id) => lockedOn(device, id) || ai.providers.some((p) => p.id === id))).map((group) => (
            <div key={group.title}>
              <h3 className="mt-6 border-b border-line pb-2 text-note text-ink-3">{group.title}</h3>
              {group.ids.map((id) => {
                const reason = lockedOn(device, id);
                if (reason) return <LockedRow key={id} id={id} reason={reason} />;
                const provider = ai.providers.find((p) => p.id === id);
                return provider && <AiRow key={id} provider={provider} chosen={!automatic && preferred === id} active={active?.id === id} />;
              })}
            </div>
          ))}
          <div className="grid grid-cols-[18px_minmax(0,1fr)] items-start gap-x-3 py-4">
            <Radio on={preferred === 'none'} label="No usar IA" onSelect={() => useSettings.getState().set({ aiProvider: 'none' })} />
            <div>
              <div className="text-body font-semibold text-ink">Sin IA</div>
              <p className="text-label text-ink-3">Las frases se interpretan con reglas sencillas y la nota viene de Wikipedia.</p>
            </div>
          </div>
        </div>
      )}
      {(isDesktop || device === 'linked') && preferred !== 'none' && (
        <div className="mt-4 flex items-start justify-between gap-4 border-t border-line pt-4">
          <div className="min-w-0">
            <div className="text-body font-semibold text-ink">Investigar escenas en la web con la IA</div>
            <p className="mt-0.5 max-w-[560px] text-label leading-relaxed text-ink-3">
              Desactivado por defecto. Al activarlo, la app puede lanzar{' '}
              {cliActive ? `«${active.label}»` : 'tu CLI elegida (Claude, ChatGPT o Gemini)'} en segundo plano con búsqueda web (hasta 5 min, sin precargas) para encontrar artistas emergentes o poco documentados.
              Solo se envían género, país y período normalizados (nunca tu historial ni texto libre). Cuenta para la cuota de tu plan y los resultados se guardan 30 días.
            </p>
          </div>
          <Toggle
            label="Investigar escenas en la web con la IA"
            checked={aiWebScene}
            onChange={(v) => useSettings.getState().set({ aiWebScene: v })}
          />
        </div>
      )}
      {preferred !== 'none' && (
        <div className="mt-4 flex items-start justify-between gap-4 border-t border-line pt-4">
          <div className="min-w-0">
            <div className="text-body font-semibold text-ink">Enviar resumen de gustos a la IA para «Para mí»</div>
            <p className="mt-0.5 max-w-[560px] text-label leading-relaxed text-ink-3">
              Desactivado por defecto. Sin esto, «Para mí» funciona 100 % en local usando radios de YouTube Music. Si lo activas, Atlas puede enviar un resumen compacto (tus estilos, países y hasta 10 artistas más escuchados, nunca tu historial completo) a tu IA para sumar propuestas inéditas.
            </p>
          </div>
          <Toggle
            label="Enviar resumen de gustos a la IA para Para mí"
            checked={aiTasteSummary}
            onChange={(v) => useSettings.getState().set({ aiTasteSummary: v })}
          />
        </div>
      )}
      {preferred !== 'none' && withKey.length > 0 && (
        <>
          <div className="mt-4 flex items-start justify-between gap-4 border-t border-line pt-4">
            <div className="min-w-0">
              <div className="text-body font-semibold text-ink">Respaldo automático</div>
              <p className="mt-0.5 max-w-[560px] text-label leading-relaxed text-ink-3">
                Si la IA en uso falla o agota su cupo, sigue con otra gratuita que tengas con clave (Gemini, Groq u OpenRouter). Las de pago nunca entran solas.
                {aiBackup && backups.length > 0 && ` Ahora: ${backups.map((p) => p.label).join(', ')}.`}
              </p>
            </div>
            <Toggle label="Respaldo automático" checked={aiBackup} onChange={(v) => useSettings.getState().set({ aiBackup: v })} />
          </div>
          <AiBench providers={withKey} />
        </>
      )}
    </Section>
  );
}

const SERVICES: Array<{ id: ServiceId; name: string; text: string }> = [
  { id: 'youtube', name: 'YouTube Music', text: 'Reproduce con tu cuenta (sin anuncios si tienes Premium), tus listas y «Me gusta». Sin conectar también funciona, de forma anónima.' },
  { id: 'spotify', name: 'Spotify', text: 'Busca en su catálogo, abre tus listas y guarda exploraciones como listas de Spotify. El audio suena vía YouTube Music.' },
];

/** Opción oficial recomendada para Spotify: OAuth 2.0 + PKCE con tu propia app (loopback 127.0.0.1). */
function SpotifyPkceForm({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLFormElement>(null);
  // En Chromium reciente scrollIntoView devuelve una promesa: el efecto no debe devolverla (React la tomaría por limpieza).
  useEffect(() => {
    void ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);
  const [clientId, setClientId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const busy = useAccounts((s) => s.busy === 'spotify');
  useEffect(() => {
    void bridge.accounts.spotifyPkceStatus?.().then((s) => {
      if (s?.clientId) setClientId(s.clientId);
    }).catch(() => undefined);
  }, []);
  const valid = isValidSpotifyClientId(clientId);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const problem = await useAccounts.getState().spotifyPkce(clientId);
    if (problem) setError(problem);
    else onDone();
  };
  return (
    <form ref={ref} onSubmit={(e) => void submit(e)} className="mt-3 border-l-2 border-line pl-4">
      <div className="kicker">Conectar Spotify con tu propia app (PKCE)</div>
      <ol className="mt-1.5 list-decimal space-y-1.5 pl-4 text-label leading-relaxed text-ink-2">
        <li>
          Abre{' '}
          <button type="button" className="link font-medium text-ink" onClick={() => void bridge.system.openExternal('https://developer.spotify.com/dashboard')}>
            developer.spotify.com/dashboard
          </button>{' '}
          y crea una app gratuita (elige <b>Web API</b>).
        </li>
        <li className="flex flex-wrap items-center gap-1.5">
          <span>En <b>Redirect URIs</b> añade exactamente:</span>
          <CopyCommand command={SPOTIFY_PKCE_REDIRECT_URI} />
        </li>
        <li>Copia el <b>Client ID</b> (32 caracteres) y pégalo aquí. No hace falta Client Secret.</li>
      </ol>
      <p className="mt-2 text-label leading-relaxed text-ink-3">
        Spotify exige que la cuenta que crea la app tenga <b>Premium</b>. Esa cuenta queda autorizada sola; otras personas (hasta 5) se añaden en «User Management» de la app.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-56">
          <span className="sr-only">Client ID de Spotify</span>
          <input
            type="text"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="Client ID de 32 caracteres hexadecimales"
            autoComplete="off"
            spellCheck={false}
            className="block h-9 w-full rounded-lg border border-line-2 bg-surface px-3 font-mono text-label outline-none transition-colors placeholder:font-sans placeholder:text-ink-3 focus:border-ink"
          />
        </label>
        <Button type="submit" size="sm" variant="primary" disabled={busy || !valid} icon={busy ? <Spinner size={13} className="text-cta-ink" /> : undefined}>
          {busy ? 'Autorizando…' : 'Autorizar en navegador'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
      </div>
      <p className="mt-2 text-label leading-relaxed text-ink-3">
        Usa OAuth 2.0 + PKCE en loopback local (127.0.0.1). Los tokens quedan cifrados en este equipo y evitan los bloqueos del reproductor web.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-label text-warn">
          {error}
        </p>
      )}
    </form>
  );
}

/** Plan B de Spotify: copiar la cookie «sp_dc» de tu navegador, donde ya iniciaste sesión. */
function SpotifyCookieForm({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLFormElement>(null);
  // En Chromium reciente scrollIntoView devuelve una promesa: el efecto no debe devolverla (React la tomaría por limpieza).
  useEffect(() => {
    void ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);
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
    <form ref={ref} onSubmit={(e) => void submit(e)} className="mt-3 border-l-2 border-line pl-4">
      <ol className="list-decimal space-y-1 pl-4 text-label leading-relaxed text-ink-2">
        <li>
          En Chrome o Edge abre{' '}
          <button type="button" className="link font-medium text-ink" onClick={() => void bridge.system.openExternal('https://open.spotify.com')}>
            open.spotify.com
          </button>{' '}
          e inicia sesión como siempre.
        </li>
        <li>
          Pulsa <Kbd>F12</Kbd>, abre la pestaña «Aplicación» (Application), entra en «Cookies» y elige https://open.spotify.com.
        </li>
        <li>
          Busca la fila «sp_dc», copia su valor (una línea larga) y pégalo aquí. También vale la fila entera, «sp_dc=…» o la
          cabecera Cookie completa: Atlas saca el valor solo.
        </li>
      </ol>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-56">
          <span className="sr-only">Valor de sp_dc</span>
          <input
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Pega el valor de sp_dc (o la fila entera)"
            autoComplete="off"
            spellCheck={false}
            className="block h-9 w-full rounded-lg border border-line-2 bg-surface px-3 font-mono text-label outline-none transition-colors placeholder:font-sans placeholder:text-ink-3 focus:border-ink"
          />
        </label>
        <Button type="submit" size="sm" variant="primary" disabled={busy || !value.trim()} icon={busy ? <Spinner size={13} className="text-cta-ink" /> : undefined}>
          {busy ? 'Probando…' : 'Conectar'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
      </div>
      <p className="mt-2 text-label leading-relaxed text-ink-3">
        Es tu sesión de Spotify: queda guardada solo en este computador, como en un navegador, y no se envía a ningún otro lugar. No la compartas con nadie. Para quitarla, pulsa
        «Desconectar».
      </p>
      {error && (
        <p role="alert" className="mt-2 text-label text-warn">
          {error}
        </p>
      )}
    </form>
  );
}

/** Lo que se dice junto al punto de estado: nunca «Conectado» a secas si hay un problema vigente. */
function statusText(account: AccountStatus, now: number): string {
  if (!account.connected) return 'Sin conectar';
  const who = [account.name, account.plan].filter(Boolean).join(', ');
  if (account.issue === 'limited') return [limitedLabel(account.retryAt, now), who].filter(Boolean).join(', ');
  if (account.issue === 'offline') return ['Sin conexión', who].filter(Boolean).join(', ');
  if (account.issue === 'unavailable') return ['Sin respuesta', who].filter(Boolean).join(', ');
  return ['Conectado', who].filter(Boolean).join(', ');
}

function ServiceRow({ id, name, text, active }: { id: ServiceId; name: string; text: string; active: boolean }) {
  const account = useAccounts((s) => s.accounts[id]);
  const loading = useAccounts((s) => s.loading);
  const busy = useAccounts((s) => s.busy === id);
  const help = useAccounts((s) => id === 'spotify' && s.spotifyHelp);
  const [mode, setMode] = useState<'none' | 'pkce' | 'cookie'>('none');
  // Si Spotify bloquea el inicio de sesión embebido, abrimos por defecto PKCE (evita los 429 del reproductor web)
  // pero siempre dejando visible el selector para cambiar a cookie sp_dc con un clic.
  const activeMode: 'none' | 'pkce' | 'cookie' = mode !== 'none' ? mode : help ? 'pkce' : 'none';
  // Con la cookie del reproductor web, Spotify suele quedar en pausa (429) sin fin: también se ofrece PKCE.
  const canSwitch = id === 'spotify' && isDesktop && (!account.connected || account.issue === 'limited');
  // La app de iPhone tiene su propia sesión de YouTube; lo demás es del computador.
  const canManage = isDesktop || (bridge.platform === 'phone' && id === 'youtube');
  // Solo refresca cuentas al entrar realmente a «Música y reproducción» (y una sola vez, no dos por fila).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (active && id === 'youtube') void useAccounts.getState().refresh();
  }, [active, id]);
  useEffect(() => {
    if (account.issue !== 'limited') return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [account.issue]);
  const closeAlt = () => {
    setMode('none');
    useAccounts.getState().setSpotifyHelp(false);
  };
  return (
    <div className="border-b border-line py-3.5 last:border-0">
      <div className="flex items-center gap-4 max-md:flex-wrap max-md:gap-2">
        {/* La foto caduca o falta: queda la inicial, y las dos filas siguen alineadas. */}
        <span aria-hidden className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-sunken text-label font-semibold text-ink-2 max-sm:hidden">
          <Artwork src={account.avatar} className="size-full object-cover" fallback={name[0]} />
        </span>
        <div className="min-w-0 flex-1 max-md:basis-full">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-body font-semibold text-ink">{name}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-label text-ink-3">
              <span className={cx('size-1.5 shrink-0 rounded-full', account.connected && !account.issue ? 'bg-ok' : account.issue ? 'bg-warn' : 'bg-line-2')} />
              <span className="truncate">{loading ? 'Comprobando…' : statusText(account, now)}</span>
            </span>
          </div>
          <p className="text-label text-ink-3">{account.error ?? (account.issue && account.issue !== 'limited' ? account.notice : null) ?? text}</p>
          {!canManage && <p className="text-label text-ink-3">Se conecta en tu computador; aquí se usa a través de él.</p>}
          {canSwitch && (
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-label">
              <button
                type="button"
                className={cx('link min-h-8 text-left text-ink', activeMode === 'pkce' && 'font-semibold decoration-ink')}
                onClick={() => setMode('pkce')}
              >
                Conectar con tu propia app (PKCE, recomendado)
              </button>
              <button
                type="button"
                className={cx('link min-h-8 text-left', activeMode === 'cookie' ? 'font-semibold text-ink decoration-ink' : 'text-ink-2')}
                onClick={() => setMode('cookie')}
              >
                O pegar cookie sp_dc del navegador
              </button>
            </div>
          )}
        </div>
        <div className="shrink-0">
          {!canManage ? null : account.connected ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void useAccounts.getState().logout(id)}>
              Desconectar
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              icon={busy ? <Spinner size={13} className="text-cta-ink" /> : undefined}
              // Spotify: el inicio de sesión dentro de la app lo bloquea Spotify y su token compartido responde 429.
              // La vía que funciona es tu propia app (PKCE), que se abre directamente.
              onClick={() => (id === 'spotify' ? setMode('pkce') : void useAccounts.getState().login(id))}
            >
              {busy ? 'Esperando…' : 'Conectar'}
            </Button>
          )}
        </div>
      </div>
      {activeMode === 'pkce' && canSwitch && <SpotifyPkceForm onDone={closeAlt} />}
      {activeMode === 'cookie' && canSwitch && <SpotifyCookieForm onDone={closeAlt} />}
    </div>
  );
}

/** Si este equipo tiene el catálogo de Discogs, cuántos discos trae y de cuándo es. */
function CrateNote() {
  const [info, setInfo] = useState<CrateInfo | null>(null);
  useEffect(() => {
    void bridge.crates?.info().then(setInfo).catch(() => undefined);
  }, []);
  if (!info) return null;
  const date = new Date(`${info.date}T12:00:00Z`).toLocaleDateString('es', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <p className="mt-3 text-label leading-relaxed text-ink-2">
      Este equipo guarda además {info.discs.toLocaleString('es')} discos de Discogs ({date}), para encontrar rarezas de cualquier época sin depender de otros catálogos.
    </p>
  );
}

function UpdatesRow() {
  const state = useUpdates((s) => s.state);
  if (!state) return null;
  if (state.status === 'unsupported') {
    return <p className="mt-2 text-label text-ink-3">Las actualizaciones automáticas funcionan en la app instalada (Windows o el AppImage de Linux).</p>;
  }
  const busy = state.status === 'checking' || state.status === 'downloading';
  const text = {
    idle: 'Busca versiones nuevas sola al abrir y cada 4 horas.',
    checking: 'Buscando versiones nuevas…',
    current: 'Tienes la última versión.',
    downloading: `Descargando la versión ${state.available ?? 'nueva'}${state.progress ? `, ${state.progress} %` : '…'}`,
    ready: `La versión ${state.available} está lista. Se instala sola al cerrar la app.`,
    error: state.error ?? 'No pude buscar actualizaciones.',
  }[state.status];
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-line py-2.5">
      <p className={cx('flex min-w-0 flex-1 basis-60 items-center gap-2 text-label', state.status === 'error' ? 'text-warn' : 'text-ink-2')}>
        {busy && <Spinner size={13} />}
        {state.status === 'ready' && <span className="size-1.5 shrink-0 rounded-full bg-ink" />}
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

const SETTINGS_SECTIONS = ([
  { id: 'ai', title: 'Inteligencia artificial' },
  { id: 'usage', title: 'Uso de la IA' },
  { id: 'music', title: 'Música y reproducción' },
  { id: 'access', title: 'Acceso' },
  { id: 'phone', title: isDesktop ? 'Teléfono' : 'Tu computador' },
  { id: 'data', title: 'Datos y velocidad' },
  { id: 'keys', title: 'Atajos' },
  { id: 'about', title: 'Acerca de' },
] as const).filter(({ id }) => (id === 'access' ? !hasAccounts : id !== 'keys' || !isPhone));

/** La sección abierta, a la vista en la fila aunque se llegue desde otra pantalla. */
const centerChip = (el: HTMLElement | null) => el?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });

export function SettingsView() {
  const linked = useMusicAccounts();
  const continueWithRadio = useSettings((s) => s.continueWithRadio);
  const theme = useSettings((s) => s.theme);
  const [version, setVersion] = useState('');
  const section = useUi((s) => s.settingsSection);
  const mobile = useIsMobile();
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void bridge.system.version().then(setVersion).catch(() => undefined);
  }, []);
  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
  }, [section]);

  const themeOptions = [
    { id: 'system' as const, label: 'Sistema' },
    { id: 'light' as const, label: 'Claro' },
    { id: 'dark' as const, label: 'Oscuro' },
  ];

  return (
    // Con el hueco de la barra siempre reservado, la página no se corre al pasar de una sección corta a una larga.
    <div data-scroll tabIndex={0} ref={scroll} className="lamp @container h-full min-h-0 overflow-y-auto overscroll-y-contain md:[scrollbar-gutter:stable] focus-visible:outline-offset-[-3px]">
      <div className="mx-auto max-w-[1146px] px-5 pt-5 pb-16 md:px-9 max-md:px-4 max-md:pt-3 max-md:pb-6">
        <header className="flex flex-wrap items-end justify-between gap-4 pb-6 max-md:items-center max-md:gap-2 max-md:pb-1">
          {mobile ? <h2 className="text-lead text-ink-2">Apariencia</h2> : <h1 style={nameWidth('Ajustes')} className="headline text-page text-ink">Ajustes</h1>}
          <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" onKeyDown={choiceKeys} aria-label="Tema de apariencia" className="flex rounded-full border border-line bg-surface p-1">
            {themeOptions.map(({ id, label }) => {
              const active = theme === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => useSettings.getState().set({ theme: id })}
                  className={cx('h-9 rounded-full px-4 text-label transition-colors max-md:h-10 max-md:px-3', active ? 'bg-line-2 font-semibold text-ink' : 'text-ink-2 hover:text-ink')}
                >
                  {label}
                </button>
              );
            })}
          </div>
          </div>
        </header>
        {mobile && (
          <nav aria-label="Secciones de ajustes" className="phone-chips mb-3">
            {SETTINGS_SECTIONS.map(({ id, title }) => (
              <button key={id} type="button" aria-current={section === id ? 'page' : undefined} ref={section === id ? centerChip : undefined} onClick={() => useUi.getState().showSettings(id)}>{title}</button>
            ))}
          </nav>
        )}
        <div className="grid grid-cols-1 items-start gap-4 md:mt-4 md:gap-6 @min-[800px]:grid-cols-[230px_minmax(0,780px)] @min-[800px]:gap-16 max-md:gap-2">
          {!mobile && <nav aria-label="Secciones de ajustes" className="sticky top-0 z-10 bg-paper/95 py-2 backdrop-blur @min-[800px]:top-5 @min-[800px]:bg-transparent @min-[800px]:py-0">
            <div className="relative @min-[800px]:hidden">
              <select
                className="h-11 w-full appearance-none rounded-xl border border-line-2 bg-surface pr-10 pl-3.5 text-lead font-medium"
                aria-label="Sección de ajustes"
                value={section}
                onChange={(e) => useUi.getState().showSettings(e.target.value as SettingsSection)}
              >
                {SETTINGS_SECTIONS.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
              </select>
              <ChevronDown size={17} aria-hidden className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-ink-2" />
            </div>
            <div className="hidden flex-col gap-0.5 @min-[800px]:-mx-3.5 @min-[800px]:flex">
              {SETTINGS_SECTIONS.map(({ id, title }) => (
                <button
                  key={id}
                  type="button"
                  aria-current={section === id ? 'page' : undefined}
                  className={cx(
                    'flex h-11 items-center rounded-lg px-3.5 text-left text-lead tracking-[-0.01em] transition-colors',
                    section === id ? 'bg-sunken font-semibold text-ink' : 'text-ink-2 hover:bg-sunken/60 hover:text-ink',
                  )}
                  onClick={() => useUi.getState().showSettings(id)}
                >
                  {title}
                </button>
              ))}
            </div>
          </nav>}
          <div className="min-w-0 rounded-2xl border border-line bg-surface p-5 md:p-8 max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:[&_input]:text-lead max-md:[&_select]:text-lead max-md:[&_textarea]:text-lead">
            {/* Lo que consulta datos al montarse (IA, uso, caché, acceso) se monta solo al verlo. */}
            {!hasAccounts && section === 'access' && (
              <div>
                <Section title="Acceso" description="Usa tu nombre de usuario y contraseña para entrar desde otro dispositivo.">
                  <AccessSettings />
                </Section>
              </div>
            )}
            {section === 'ai' && <AiSection />}
            {section === 'usage' && (
              <Section title="Uso de la IA" description="Consulta el consumo de hoy, los últimos siete días y los límites de tu plan.">
                <AiUsageMonitor />
              </Section>
            )}
            <div hidden={section !== 'music'} className="space-y-8">
              {linked ? (
                <Section title="Música" description={isDesktop || bridge.platform === 'phone' ? 'Inicia sesión en la página oficial de cada servicio. Puedes desconectarte aquí sin cerrar la sesión en otros equipos.' : 'Son las cuentas de tu computador: se conectan y desconectan en él.'}>
                  {SERVICES.map((s) => (
                    <ServiceRow key={s.id} {...s} active={section === 'music'} />
                  ))}
                </Section>
              ) : (
                <Section
                  title="Música"
                  description="En la web las búsquedas en YouTube Music son anónimas y la música suena con el reproductor de YouTube. Con tu computador conectado se suman tus listas y «Me gusta» de YouTube Music y Spotify."
                >
                  {null}
                </Section>
              )}

              <Section title="Reproducción">
                <div className="flex items-center justify-between gap-4 py-1">
                  <div>
                    <div className="text-body font-semibold text-ink">Seguir con la radio al terminar</div>
                    <p className="text-label text-ink-3">Cuando se acaba la cola, continúa con canciones parecidas.</p>
                  </div>
                  <Toggle label="Seguir con la radio" checked={continueWithRadio} onChange={(v) => useSettings.getState().set({ continueWithRadio: v })} />
                </div>
                {(isPhone || isTouch) && (
                  <div className="border-t border-line py-3">
                    <div className="text-body font-semibold text-ink">Con la pantalla apagada</div>
                    <p className="text-label text-ink-3">
                      {bridge.platform === 'phone' ? 'La música sigue y pasa sola a la siguiente, con los botones en la pantalla de bloqueo. Hace falta YouTube Premium.' : 'En el navegador, el iPhone corta la música al apagar la pantalla. Para seguir escuchando, usa «Pasar a YouTube o Spotify» en la lista o en la cola.'}
                    </p>
                  </div>
                )}
              </Section>
            </div>
            {section === 'phone' && (
              <div>
                <Section title={isDesktop ? 'Teléfono' : 'Tu computador'} description={isDesktop ? 'Usa Atlas en el teléfono, conectado a este computador.' : 'Suma aquí lo que solo existe en tu computador: Claude, ChatGPT, los discos de Discogs y tus cuentas de música.'}>
                  {isDesktop ? <PhoneSettings /> : <DeskSettings />}
                </Section>
              </div>
            )}
            {section === 'data' && (
              <Section title="Datos y velocidad" description="Atlas guarda búsquedas, notas y fichas en este dispositivo para abrirlas más rápido.">
                <DataSettings />
              </Section>
            )}
            <div hidden={section !== 'keys'}>
              <Section title="Atajos">
                <div className="grid gap-x-8 sm:grid-cols-2">
                  {SHORTCUTS.map(([keys, label]) => (
                    <div key={label} className="flex items-center justify-between gap-3 border-b border-line py-2 text-label">
                      <span className="text-ink-2">{label}</span>
                      {keys}
                    </div>
                  ))}
                </div>
              </Section>
            </div>
            <div hidden={section !== 'about'}>
              <Section title="Acerca de">
                <p className="text-label leading-relaxed text-ink-2">
                  Atlas Sónico{version && ` ${version}`}, uso personal.{' '}
                  {hasAccounts
                    ? `Tu historial, favoritas y listas guardadas viven solo en este equipo y, si los conectas, en tu ${isPhone ? 'computador' : 'teléfono'}.`
                    : 'Tu historial, favoritas y listas guardadas se sincronizan entre tus dispositivos cuando hay Redis conectado.'}{' '}
                  El país de cada artista sale primero del catálogo que trae la app (hecho con Wikidata) y, si falta, de MusicBrainz y Wikidata.
                </p>
                {isDesktop && <CrateNote />}
                {isDesktop && <UpdatesRow />}
                <button type="button" className="link mt-2 min-h-8 max-md:min-h-11 text-label text-ink" onClick={() => useUi.getState().setView('explore')}>
                  Volver al atlas
                </button>
              </Section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
