import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, Dices, Earth, Moon, Sparkles, Square, Tags, Waves } from 'lucide-react';
import { SCENES } from '@/data/scenes';
import { CONTINENTS, continentInfo, countriesIn, countryByCode } from '@/data/countries';
import { DECADES, MOODS, STYLES } from '@/data/styles';
import { ENGINES, EMPTY_CRITERIA, hasAnyFilter, type Criteria, type Engine } from '@/lib/discovery';
import { cx } from '@/lib/cx';
import { isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { Button, Chip, Combobox, Sonar, type ComboOption } from './ui';

const PLACEHOLDERS = [
  'cumbia psicodélica de la Amazonía peruana…',
  'jazz etíope de los setenta…',
  'post-punk de Europa del Este con sintetizadores…',
  'algo para cocinar un domingo lento…',
  'canto difónico y electrónica…',
  'rock anatolio con saz fuzz…',
];

/** Rutas para empezar sin pensar. */
export const ROUTES: Array<{ label: string; patch: Partial<Criteria> }> = [
  { label: '🇵🇪 Cumbia amazónica', patch: { countryCode: 'PE', scene: 'Cumbia amazónica' } },
  { label: '🇪🇹 Ethio-jazz', patch: { countryCode: 'ET', scene: 'Ethio-jazz' } },
  { label: '🇯🇵 City pop', patch: { countryCode: 'JP', scene: 'City pop' } },
  { label: '🇹🇷 Rock anatolio', patch: { countryCode: 'TR', scene: 'Anatolian rock' } },
  { label: '🇬🇭 Highlife', patch: { countryCode: 'GH', scene: 'Highlife' } },
  { label: '🇧🇷 Tropicália', patch: { countryCode: 'BR', scene: 'Tropicália' } },
  { label: '🇷🇺 Synth soviético', patch: { countryCode: 'RU', scene: 'Synth soviético' } },
  { label: '🇹🇭 Molam', patch: { countryCode: 'TH', scene: 'Molam' } },
  { label: '🇨🇱 Nueva canción', patch: { countryCode: 'CL', scene: 'Nueva canción' } },
  { label: '🇲🇳 Canto difónico', patch: { countryCode: 'MN', scene: 'Canto difónico' } },
];

export function runRoute(patch: Partial<Criteria>) {
  const { criteria } = useExplore.getState();
  void useExplore.getState().run({ ...EMPTY_CRITERIA, count: criteria.count, engine: criteria.engine, ...patch });
}

function engineDisabled(engine: Engine, ctx: { spotify: boolean; ai: boolean }): string | undefined {
  if (engine === 'youtube' && !isDesktop) return 'Disponible en la app de escritorio';
  if (engine === 'spotify') return !isDesktop ? 'Disponible en la app de escritorio' : !ctx.spotify ? 'Conecta Spotify en Cuentas' : undefined;
  if (engine === 'ai' && !ctx.ai) return 'Instala Ollama para activar la IA local (opcional)';
  return undefined;
}

export function Composer() {
  const criteria = useExplore((s) => s.criteria);
  const status = useExplore((s) => s.status);
  const hasResults = useExplore((s) => s.results.length > 0);
  const progress = useExplore((s) => s.progress);
  const set = useExplore((s) => s.setCriteria);
  const spotify = useAccounts((s) => s.accounts.spotify.connected);
  const ai = useAccounts((s) => s.ai.available);
  const [placeholder, setPlaceholder] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const running = status === 'running';

  useEffect(() => {
    const id = setInterval(() => setPlaceholder((p) => (p + 1) % PLACEHOLDERS.length), 4200);
    return () => clearInterval(id);
  }, []);

  // Si el motor elegido deja de estar disponible, vuelve a «Mezcla».
  useEffect(() => {
    if (engineDisabled(criteria.engine, { spotify, ai })) set({ engine: 'auto' });
  }, [criteria.engine, spotify, ai, set]);

  const countryOptions = useMemo<ComboOption[]>(() => {
    const list = countriesIn(criteria.continent).sort((a, b) =>
      criteria.continent ? a.name.localeCompare(b.name, 'es') : a.continent.localeCompare(b.continent) || a.name.localeCompare(b.name, 'es'),
    );
    return list.map((c) => ({
      value: c.code,
      label: c.name,
      prefix: <span className="text-[15px] leading-none">{c.flag}</span>,
      hint: SCENES[c.code] ? `${SCENES[c.code].length} escenas` : undefined,
      group: criteria.continent ? undefined : continentInfo(c.continent)?.label,
    }));
  }, [criteria.continent]);

  const scenes = SCENES[criteria.countryCode] ?? [];
  const country = countryByCode(criteria.countryCode);
  const anyFilter = hasAnyFilter({ ...criteria, prompt: '' });

  const submit = () => {
    if (running) return;
    void useExplore.getState().run();
  };

  return (
    <section className="relative">
      <div className="label-mono mb-2 flex items-center gap-2">
        <span className="size-1.5 rounded-full bg-ember shadow-[0_0_8px_var(--color-ember)]" />
        Bitácora de exploración
      </div>
      {!hasResults && (
        <h1 className="mb-4 font-display text-[clamp(22px,2.6vw,32px)] font-medium leading-[1.1] tracking-tight text-foam">
          ¿Hacia dónde <span className="text-sonar">escuchamos</span> hoy?
        </h1>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className={cx(
          'group relative flex items-center gap-2 rounded-2xl border bg-deep/80 p-1.5 pl-4 transition-all',
          running ? 'border-sonar/60 shadow-glow' : 'border-kelp focus-within:border-sonar/60 focus-within:shadow-glow',
        )}
      >
        <Sparkles size={18} className="shrink-0 text-sonar/80" />
        <input
          id="composer-input"
          ref={inputRef}
          value={criteria.prompt}
          onChange={(e) => set({ prompt: e.target.value })}
          placeholder={`Describe lo que buscas: ${PLACEHOLDERS[placeholder]}`}
          spellCheck={false}
          className="h-11 min-w-0 flex-1 bg-transparent text-[15px] text-foam outline-none placeholder:text-fog"
        />
        {running ? (
          <Button variant="outline" icon={<Square size={13} className="fill-current" />} onClick={() => useExplore.getState().cancel()}>
            Detener
          </Button>
        ) : (
          <>
            <Button
              variant="ghost"
              className="max-sm:hidden"
              icon={<Dices size={16} />}
              title="Una ruta al azar por el mundo"
              onClick={() => void useExplore.getState().run({ ...EMPTY_CRITERIA, count: criteria.count, engine: criteria.engine === 'ai' ? 'ai' : 'auto' })}
            >
              Sorpréndeme
            </Button>
            <Button type="submit" variant="primary" size="lg" className="!h-11">
              Explorar
            </Button>
          </>
        )}
        {running && (
          <span className="pointer-events-none absolute inset-x-6 -bottom-px h-px overflow-hidden">
            <span className="block h-full w-1/4 bg-gradient-to-r from-transparent via-sonar to-transparent" style={{ animation: 'scan 1.6s linear infinite' }} />
          </span>
        )}
      </form>

      <div className="mt-2 flex min-h-6 items-center gap-2 font-mono text-[11px] text-mist">
        {running ? (
          <>
            <Sonar size={14} />
            <span className="truncate">{progress || 'Explorando…'}</span>
          </>
        ) : (
          <span className="truncate text-fog">Enter para explorar · las frases funcionan mejor con un lugar, un estilo o una época</span>
        )}
      </div>

      {/* Continentes */}
      <div className="-mx-1 mt-3 flex flex-wrap gap-1.5 px-1 max-md:flex-nowrap max-md:overflow-x-auto max-md:pb-1 max-md:[scrollbar-width:none]">
        <Chip active={!criteria.continent && !criteria.countryCode} onClick={() => set({ continent: '', countryCode: '', scene: '' })}>
          <Earth size={13} /> Todo el mundo
        </Chip>
        {CONTINENTS.filter((c) => c.code !== 'AN').map((c) => (
          <Chip
            key={c.code}
            color={c.color}
            active={criteria.continent === c.code || country?.continent === c.code}
            onClick={() => set({ continent: criteria.continent === c.code ? '' : c.code, countryCode: '', scene: '' })}
          >
            {c.code === 'NA' ? 'Norte y Centroamérica' : c.label}
          </Chip>
        ))}
      </div>

      {/* Filtros finos */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Combobox
          value={criteria.countryCode}
          onChange={(code) => set({ countryCode: code, scene: '', continent: code ? countryByCode(code)?.continent ?? criteria.continent : criteria.continent })}
          options={countryOptions}
          placeholder="País"
          emptyLabel={criteria.continent ? `Todo ${continentInfo(criteria.continent)?.label}` : 'Cualquier país'}
          searchPlaceholder="Busca un país…"
          icon={<Earth size={13} />}
        />
        {scenes.length > 0 && (
          <Combobox
            value={criteria.scene}
            onChange={(scene) => set({ scene, style: scene ? '' : criteria.style })}
            options={scenes.map((s) => ({ value: s.label, label: s.label }))}
            placeholder="Escena"
            emptyLabel="Varias escenas"
            icon={<Waves size={13} />}
            width={240}
          />
        )}
        <Combobox
          value={criteria.style}
          onChange={(style) => set({ style, scene: style ? '' : criteria.scene })}
          options={STYLES.map((s) => ({ value: s.label, label: s.label }))}
          placeholder="Estilo"
          emptyLabel="Cualquier estilo"
          icon={<Tags size={13} />}
          width={240}
        />
        <Combobox
          value={criteria.decade}
          onChange={(decade) => set({ decade })}
          options={DECADES.map((d) => ({ value: d, label: `Años ${d.slice(2)}`, hint: d }))}
          placeholder="Época"
          emptyLabel="Cualquier época"
          icon={<CalendarRange size={13} />}
          width={200}
        />
        <Combobox
          value={criteria.mood}
          onChange={(mood) => set({ mood })}
          options={MOODS.map((m) => ({ value: m.id, label: m.label }))}
          placeholder="Ánimo"
          emptyLabel="Cualquier ánimo"
          icon={<Moon size={13} />}
          width={200}
        />
        {anyFilter && (
          <button type="button" onClick={() => useExplore.getState().resetFilters()} className="ml-1 font-mono text-[10.5px] uppercase tracking-[0.12em] text-fog hover:text-coral">
            Limpiar
          </button>
        )}
      </div>

      {/* Motor y cantidad */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="label-mono">Fuente</span>
          <div className="flex flex-wrap gap-0.5 rounded-full border border-kelp/80 p-0.5">
            {ENGINES.map((e) => {
              const disabled = engineDisabled(e.id, { spotify, ai });
              return (
                <button
                  key={e.id}
                  type="button"
                  disabled={Boolean(disabled)}
                  title={disabled ?? e.hint}
                  onClick={() => set({ engine: e.id })}
                  className={cx(
                    'h-6 rounded-full px-2.5 text-[11.5px] transition-colors disabled:opacity-35',
                    criteria.engine === e.id ? 'bg-sonar/15 text-sonar' : 'text-mist enabled:hover:text-foam',
                  )}
                >
                  {e.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="label-mono">Pistas</span>
          <div className="flex gap-0.5 rounded-full border border-kelp/80 p-0.5">
            {[10, 20, 40].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => set({ count: n })}
                className={cx('h-6 w-9 rounded-full font-mono text-[11px] transition-colors', criteria.count === n ? 'bg-sonar/15 text-sonar' : 'text-mist hover:text-foam')}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
