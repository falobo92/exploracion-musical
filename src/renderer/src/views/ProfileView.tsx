import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, RefreshCw, Sparkles, X } from 'lucide-react';
import type { Track } from '@shared/types';
import { continentInfo, countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { cx } from '@/lib/cx';
import { formatAgo, plural } from '@/lib/format';
import { locateArtists } from '@/lib/enrich';
import { coverage, heatBreaks, nextDestinations, type CountryListening } from '@/lib/listening';
import { isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useAuth } from '@/stores/auth';
import { useExplore } from '@/stores/explore';
import { useExternal } from '@/stores/external';
import { useUi } from '@/stores/ui';
import { useListening } from '@/hooks/useAtlas';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { HEAT_OPACITY, WorldMap } from '@/components/WorldMap';
import { Button, IconButton, Spinner } from '@/components/ui';

/* Sorteo reproducible (para que «otros destinos» no cambie en cada render). */
function seeded(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function detailOf(row: CountryListening | undefined): string {
  if (!row) return '';
  return [
    row.plays ? plural(row.plays, 'escucha', 'escuchas') : '',
    row.favorites ? plural(row.favorites, 'favorita', 'favoritas') : '',
    row.liked ? `${row.liked} Me gusta` : '',
    row.saved ? `${row.saved} en guardadas` : '',
    row.playlists ? `${row.playlists} en tus listas` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function discover(countryCode?: string) {
  void useExplore.getState().discoverNew(countryCode);
  useUi.getState().setView('explore');
}

function exploreCountry(countryCode: string) {
  void useExplore.getState().run({ text: '', countryCode, scene: '', decade: '' });
  useUi.getState().setView('explore');
}

/* ─────────────── Leyenda del mapa de calor ─────────────── */

function HeatLegend({ max }: { max: number }) {
  const breaks = heatBreaks(max);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-ink-3">
      <div className="flex items-center gap-2">
        <span>Menos</span>
        <div className="flex gap-[2px]">
          {[1, 2, 3, 4, 5].map((level) => (
            <span
              key={level}
              title={level === 1 ? `1 punto` : `hasta ${breaks[level - 1]} puntos`}
              className="h-2.5 w-7 first:rounded-l-[3px] last:rounded-r-[3px]"
              style={{ background: 'var(--accent)', opacity: HEAT_OPACITY[level] }}
            />
          ))}
        </div>
        <span>Más</span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="h-2.5 w-4 rounded-[3px] border border-line-2 bg-[var(--land)]" />
        Aún sin escuchar
      </div>
    </div>
  );
}

/* ─────────────── Encabezado: cuánto del mundo ya sonó ─────────────── */

function WorldMeter({ heard, total, continents }: { heard: number; total: number; continents: number }) {
  const share = total ? heard / total : 0;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline gap-3">
        <span className="font-display text-[72px] leading-none tracking-[-0.02em] text-ink sm:text-[88px]">{heard}</span>
        <span className="text-[15px] text-ink-2">
          de {total} países
          <span className="mx-2 text-ink-3">·</span>
          {continents} de 6 continentes
        </span>
      </div>
      <div className="mt-4 h-[3px] w-full max-w-[460px] overflow-hidden rounded-full bg-sunken" role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={heard} aria-label="Países escuchados">
        <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(share * 100, heard ? 1.2 : 0)}%` }} />
      </div>
      <p className="mt-3 max-w-[460px] text-[13.5px] leading-relaxed text-ink-2">
        {heard === 0
          ? 'Tu mapa está en blanco. Cada canción que escuches pinta su país: la meta es llenar el mundo.'
          : `Te faltan ${total - heard} países. La meta es escuchar música de todo el mundo.`}
      </p>
    </div>
  );
}

/* ─────────────── Ranking de países ─────────────── */

function TopCountries({ ranked, selected, onSelect }: { ranked: CountryListening[]; selected: string | null; onSelect: (code: string) => void }) {
  const max = ranked[0]?.score ?? 1;
  if (!ranked.length) return <p className="py-4 text-[13px] text-ink-3">Cuando escuches algo, aquí aparecerán los países que más suenan en tu vida.</p>;
  return (
    <ol className="divide-y divide-line">
      {ranked.slice(0, 10).map((row, i) => {
        const country = countryByCode(row.code)!;
        return (
          <li key={row.code}>
            <button
              type="button"
              onClick={() => onSelect(row.code)}
              aria-pressed={selected === row.code}
              className={cx('group grid w-full grid-cols-[20px_1fr_auto] items-center gap-x-3 py-2.5 text-left', selected === row.code && 'text-accent')}
            >
              <span className="self-start pt-[3px] text-[12px] tabular-nums text-ink-3">{i + 1}</span>
              <span className="min-w-0">
                <span className="flex items-baseline justify-between gap-3">
                  <span className={cx('truncate text-[14px] group-hover:text-accent', selected === row.code ? 'font-medium text-accent' : 'text-ink')}>
                    <span className="mr-1.5" aria-hidden>
                      {country.flag}
                    </span>
                    {country.name}
                  </span>
                </span>
                <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-sunken">
                  <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(4, (row.score / max) * 100)}%` }} />
                </span>
                <span className="mt-1 block truncate text-[12px] text-ink-3">{detailOf(row)}</span>
              </span>
              <span className="self-start text-[13px] tabular-nums text-ink-2" title="Puntos: escucha 1, favorita 3, Me gusta 2, guardada o en tus listas 1">
                {row.score}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/* ─────────────── Cobertura por continente ─────────────── */

function Continents({ rows }: { rows: ReturnType<typeof coverage>['byContinent'] }) {
  return (
    <ul className="space-y-3.5">
      {rows.map((c) => (
        <li key={c.code}>
          <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
            <span className="truncate text-ink">{c.name}</span>
            <span className="shrink-0 tabular-nums text-ink-3">
              {c.heard} <span className="text-ink-3/70">/ {c.total}</span>
            </span>
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-sunken">
            <div className="h-full rounded-full bg-accent" style={{ width: `${c.heard ? Math.max(3, (c.heard / c.total) * 100) : 0}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ─────────────── Próximos destinos ─────────────── */

function Destinations({ codes, onReroll }: { codes: string[]; onReroll: () => void }) {
  return (
    <section>
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-[28px] leading-none text-ink">Próximos destinos</h2>
          <p className="mt-2 text-[13px] text-ink-2">Países que nunca has escuchado, empezando por los continentes que menos recorres.</p>
        </div>
        <IconButton size="sm" label="Otros destinos" onClick={onReroll}>
          <RefreshCw size={15} />
        </IconButton>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {codes.map((code) => {
          const country = countryByCode(code);
          if (!country) return null;
          const scenes = (SCENES[code] ?? []).slice(0, 3).map((s) => s.label);
          return (
            <button
              key={code}
              type="button"
              onClick={() => discover(code)}
              onPointerEnter={() => useExplore.getState().prefetch({ text: '', countryCode: code, scene: '', decade: '' })}
              className="group flex flex-col items-start rounded-xl border border-line bg-surface p-4 text-left transition-colors hover:border-accent"
            >
              <span className="text-[26px] leading-none" aria-hidden>
                {country.flag}
              </span>
              <span className="mt-3 text-[15px] font-medium text-ink group-hover:text-accent">{country.name}</span>
              <span className="text-[12px] text-ink-3">{continentInfo(country.continent)?.label}</span>
              {scenes.length > 0 && <span className="mt-2 line-clamp-2 font-serif text-[14px] italic text-ink-2">{scenes.join(', ')}</span>}
              <span className="mt-3 inline-flex items-center gap-1 text-[12.5px] text-accent">
                Escuchar algo nuevo de aquí <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/* ─────────────── De dónde sale el mapa ─────────────── */

function Sources({ input }: { input: ReturnType<typeof useListening>['input'] }) {
  const external = useExternal();
  const accounts = useAccounts((s) => s.accounts);
  const connected = accounts.youtube.connected || accounts.spotify.connected;
  const rows: Array<[string, number]> = [
    ['Escuchas en Atlas', input.history.length],
    ['Favoritas', input.favorites.length],
    ['Canciones en exploraciones guardadas', input.saved.reduce((n, s) => n + s.tracks.length, 0)],
  ];
  if (isDesktop || external.liked.length || external.playlists.length) {
    rows.push(['Me gusta (YouTube Music)', external.liked.length], ['Canciones de tus listas', external.playlists.length]);
  }
  return (
    <section className="border-t border-line pt-6">
      <h2 className="font-display text-[28px] leading-none text-ink">De dónde sale tu mapa</h2>
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[12px] text-ink-3">{label}</dt>
            <dd className="mt-0.5 text-[20px] tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 text-[13px] leading-relaxed text-ink-2">
        {isDesktop ? (
          connected ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={() => void external.importLibrary()} disabled={external.status === 'loading'} icon={external.status === 'loading' ? <Spinner size={13} /> : <RefreshCw size={13} />}>
                {external.fetchedAt ? 'Volver a leer mis Me gusta y listas' : 'Leer mis Me gusta y listas'}
              </Button>
              <span className="text-ink-3">
                {external.status === 'error'
                  ? external.error
                  : external.fetchedAt
                    ? `Leídos ${formatAgo(external.fetchedAt)}. Los artistas se ubican en el mapa poco a poco.`
                    : 'Suma tus «Me gusta» y listas de YouTube Music y Spotify al mapa.'}
              </span>
            </div>
          ) : (
            <>
              Conecta YouTube Music o Spotify en{' '}
              <button type="button" className="text-accent hover:underline" onClick={() => useUi.getState().setView('settings')}>
                Ajustes
              </button>{' '}
              para sumar tus «Me gusta» y listas.
            </>
          )
        ) : (
          'En la web el mapa se arma con lo que escuchas aquí. Tus «Me gusta» y listas de YouTube Music y Spotify se leen desde la app de escritorio.'
        )}
      </div>
    </section>
  );
}

/* ─────────────── Vista ─────────────── */

export function ProfileView() {
  const { input, stats } = useListening();
  const user = useAuth((s) => s.session?.user);
  const mobile = useIsMobile();
  const cov = useMemo(() => coverage(stats), [stats]);
  const ranked = useMemo(() => [...stats.values()].sort((a, b) => b.score - a.score), [stats]);
  const heat = useMemo(() => new Map(ranked.map((r) => [r.code, r.score])), [ranked]);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const destinations = useMemo(() => nextDestinations(stats, 3, seeded(seed)), [stats, seed]);
  const [selected, setSelected] = useState<string | null>(null);
  const continents = cov.byContinent.filter((c) => c.heard > 0).length;

  // Ubica en el mapa lo que aún no tiene país (MusicBrainz, con caché y sin apuro).
  useEffect(() => {
    const pending: Track[] = [...input.favorites, ...input.history.map((h) => h.track)];
    locateArtists(pending, 40);
    // Solo al entrar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedCountry = selected ? countryByCode(selected) : null;
  const selectedRow = selected ? stats.get(selected) : undefined;

  return (
    <div data-scroll className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1100px] px-5 pb-16 pt-8 sm:px-8">
        <p className="kicker">{user ? `Tu mapa de escucha · ${user}` : 'Tu mapa de escucha'}</p>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
          <WorldMeter heard={cov.heard} total={cov.total} continents={continents} />
          <div className="flex max-w-[320px] flex-col items-start gap-2">
            <Button
              variant="primary"
              size="lg"
              icon={<Sparkles size={16} />}
              onClick={() => discover()}
              onPointerEnter={() => useExplore.getState().prepareNew()}
            >
              Absolutamente nuevo
            </Button>
            <p className="text-[12.5px] leading-relaxed text-ink-3">Un país que nunca escuchaste y artistas que no están en tu historial, tus favoritas ni tus listas.</p>
          </div>
        </div>

        <section className="mt-8">
          <div className="relative overflow-hidden rounded-xl border border-line bg-paper">
            <WorldMap
              heat={heat}
              describe={(code) => detailOf(stats.get(code)) || 'aún sin escuchar'}
              selected={selected}
              onSelect={setSelected}
              className="relative h-[300px] sm:h-[440px]"
              compact={mobile}
            />
            {selectedCountry && (
              <div className="absolute inset-x-3 bottom-3 z-[500] flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-surface/95 px-4 py-3 shadow-card backdrop-blur sm:inset-x-auto sm:left-3 sm:max-w-[520px]">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium text-ink">
                    <span className="mr-1.5" aria-hidden>
                      {selectedCountry.flag}
                    </span>
                    {selectedCountry.name}
                  </div>
                  <div className="truncate text-[12.5px] text-ink-3">{detailOf(selectedRow) || 'Todavía no escuchas nada de aquí'}</div>
                </div>
                {selectedRow ? (
                  <Button size="sm" onClick={() => exploreCountry(selectedCountry.code)}>
                    Explorar más
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" onClick={() => discover(selectedCountry.code)}>
                    Escuchar algo de aquí
                  </Button>
                )}
                <IconButton size="sm" label="Cerrar" onClick={() => setSelected(null)}>
                  <X size={15} />
                </IconButton>
              </div>
            )}
          </div>
          <div className="mt-3">
            <HeatLegend max={ranked[0]?.score ?? 0} />
          </div>
        </section>

        <div className="mt-10 grid gap-10 lg:grid-cols-[1.3fr_1fr]">
          <section>
            <h2 className="font-display text-[28px] leading-none text-ink">Dónde más escuchas</h2>
            <div className="mt-3">
              <TopCountries ranked={ranked} selected={selected} onSelect={(code) => setSelected((s) => (s === code ? null : code))} />
            </div>
          </section>
          <section>
            <h2 className="font-display text-[28px] leading-none text-ink">Por continente</h2>
            <div className="mt-5">
              <Continents rows={cov.byContinent} />
            </div>
          </section>
        </div>

        <div className="mt-12">
          <Destinations codes={destinations} onReroll={() => setSeed((s) => s + 1)} />
        </div>

        <div className="mt-12">
          <Sources input={input} />
        </div>
      </div>
    </div>
  );
}
