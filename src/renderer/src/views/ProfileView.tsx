import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { nameWidth } from '@/lib/nameWidth';
import { Download, RefreshCw, Share } from '@/components/icons';
import type { Track } from '@shared/types';
import { COUNTRIES, countryByCode, type ContinentCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { askForYou, askNew } from '@/lib/askFirst';
import { formatAgo, plural } from '@/lib/format';
import { locateArtists } from '@/lib/enrich';
import { coverage, describeListening, nextDestinations, type CountryListening } from '@/lib/listening';
import { renderPassport } from '@/lib/passport';
import { canSharePicture, savePicture, sharePicture } from '@/lib/share';
import { errorMessage } from '@/platform/bridge';
import { useMusicAccounts } from '@/stores/desk';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { useExternal } from '@/stores/external';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { useUi } from '@/stores/ui';
import { useListening } from '@/hooks/useAtlas';
import { MobileSheet, SheetHead, SheetTitle } from '@/components/MobileSheet';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { Sleeve } from '@/components/Record';
import { Button, IconButton, Menu, Spinner } from '@/components/ui';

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

function discover(countryCode?: string) {
  askNew(countryCode);
}

const Heading = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="divider mt-11 mb-3">
    <h2>{children}</h2>
    {aside && <span className="pb-0.5">{aside}</span>}
  </div>
);

/** Una barra fina: cuánto, frente al que más. */
const Bar = ({ part }: { part: number }) => (
  <span aria-hidden className="mt-2 block h-1 overflow-hidden rounded-full bg-sunken">
    <span className="block h-full rounded-full bg-ink-2" style={{ width: `${part ? Math.max(2, part * 100) : 0}%` }} />
  </span>
);

const point = (id: string) => ({
  onPointerEnter: () => useUi.getState().setHoverPlace(id),
  onPointerLeave: () => useUi.getState().setHoverPlace(null),
  onFocus: () => useUi.getState().setHoverPlace(id),
  onBlur: () => useUi.getState().setHoverPlace(null),
});

/* ─────────────── Países que más suenan ─────────────── */

/** Hasta tres portadas tuyas de cada país. */
function useCovers(tracks: Track[]): Map<string, Track[]> {
  const cache = useLibrary((s) => s.artistCountry);
  return useMemo(() => {
    const covers = new Map<string, Track[]>();
    for (const track of tracks) {
      const code = countryOfTrack(track, cache);
      if (!code || !track.thumbnail) continue;
      const list = covers.get(code) ?? [];
      if (list.length < 3 && !list.some((t) => t.thumbnail === track.thumbnail)) covers.set(code, [...list, track]);
    }
    return covers;
  }, [tracks, cache]);
}

function TopCountries({ ranked, covers }: { ranked: CountryListening[]; covers: Map<string, Track[]> }) {
  const max = ranked[0]?.score ?? 1;
  return (
    <ol>
      {ranked.slice(0, 10).map((row) => (
        <li key={row.code}>
          <button
            type="button"
            onClick={() => useUi.getState().openPlace(row.code)}
            title="Puntos: escucha 1, favorita 3, Me gusta 2, guardada o en tus listas 1"
            className="group -mx-3 flex w-[calc(100%+1.5rem)] items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-sunken/80"
            {...point(row.code)}
          >
            <span aria-hidden className="w-[70px] shrink-0">
              <span className="fan size-11">
                {(covers.get(row.code) ?? []).map((t) => <Sleeve key={t.id} src={t.thumbnail} videoId={t.videoId} alt={t.artist} />)}
              </span>
            </span>
            <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-3">
              <span className="truncate text-lead font-medium tracking-[-0.01em] text-ink">{countryByCode(row.code)!.name}</span>
              <span className="num text-label text-ink-2">{row.score}</span>
            </span>
            <Bar part={row.score / max} />
            <span className="mt-1.5 block truncate text-note text-ink-3">{describeListening(row)}</span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/* ─────────────── Cobertura por continente ─────────────── */

function Continents({ rows, stats }: { rows: ReturnType<typeof coverage>['byContinent']; stats: ReturnType<typeof useListening>['stats'] }) {
  const exploreMissing = (code: ContinentCode) => {
    const withScene = Object.keys(SCENES).filter((c) => countryByCode(c)?.continent === code && !stats.has(c));
    const fallback = COUNTRIES.filter((c) => c.continent === code && !stats.has(c.code)).map((c) => c.code);
    const pool = withScene.length ? withScene : fallback;
    if (pool.length) {
      discover(pool[Math.floor(Math.random() * pool.length)]);
    } else {
      useUi.getState().setView('explore');
      useUi.getState().setMapContinent(code);
    }
  };
  return (
    <ul className="space-y-4">
      {rows.map((c) => {
        const missing = c.heard < c.total;
        return (
          <li key={c.code}>
            <button
              type="button"
              onClick={() => {
                useUi.getState().setView('explore');
                useUi.getState().setMapContinent(c.code);
              }}
              className="group -mx-3 block w-[calc(100%+1.5rem)] rounded-xl px-3 py-2 text-left transition-colors hover:bg-sunken/80"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-lead text-ink group-hover:underline">{c.name}</span>
                <span className="num shrink-0 text-label text-ink-3">{c.heard} de {c.total}</span>
              </div>
              <Bar part={c.heard / c.total} />
            </button>
            {missing && (
              <button
                type="button"
                onClick={() => exploreMissing(c.code)}
                className="link mt-1 inline-flex min-h-6 items-center text-note text-ink-2 hover:text-ink"
              >
                Explorar un país que me falta en {c.name}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Leyenda sutil de la escala de intensidad del calor en el globo. */
function HeatLegend() {
  const levels = [0.1, 0.26, 0.42, 0.65, 1];
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 text-micro text-ink-3" aria-label="Leyenda de intensidad de escucha">
      <span>Menos escuchado</span>
      <span className="flex items-center gap-1" aria-hidden>
        {levels.map((alpha) => (
          <span
            key={alpha}
            className="inline-block size-3 rounded-sm border border-line bg-[var(--globe-light)]"
            style={{ opacity: alpha }}
          />
        ))}
      </span>
      <span>Más escuchado</span>
    </div>
  );
}

/* ─────────────── Próximos destinos ─────────────── */

function Destinations({ codes, onReroll }: { codes: string[]; onReroll: () => void }) {
  return (
    <section>
      <Heading aside={<IconButton size="sm" label="Otros tres países" onClick={onReroll}><RefreshCw size={15} /></IconButton>}>Todavía no has escuchado</Heading>
      <div className="divide-y divide-line border-b border-line">
        {codes.map((code) => {
          const country = countryByCode(code);
          if (!country) return null;
          return (
            <div key={code} className="flex items-center gap-4 py-3" {...point(code)}>
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => useUi.getState().openPlace(code)} className="max-w-full truncate text-left text-title font-medium tracking-[-0.015em] text-ink hover:text-ink">{country.name}</button>
                <p className="truncate text-label text-ink-3">{(SCENES[code] ?? []).slice(0, 3).map((s) => s.label).join(', ')}</p>
              </div>
              <Button onClick={() => discover(code)} onPointerEnter={() => useExplore.getState().prefetch({ text: '', countryCode: code, scene: '', decade: '' })}>Escuchar</Button>
            </div>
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
  const linked = useMusicAccounts();
  const connected = accounts.youtube.connected || accounts.spotify.connected;
  const rows: Array<[string, number]> = [
    ['Escuchas en Atlas', input.history.length],
    ['Favoritas', input.favorites.length],
    ['Canciones guardadas', input.saved.reduce((n, s) => n + s.tracks.length, 0)],
  ];
  if (linked || external.liked.length || external.playlists.length) {
    rows.push(['Me gusta de YouTube Music', external.liked.length], ['Canciones de tus listas', external.playlists.length]);
  }
  return (
    <section>
      <Heading>De dónde sale esto</Heading>
      <dl className="divide-y divide-line border-b border-line text-label">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-ink-2">{label}</dt>
            <dd className="num font-medium text-ink">{value.toLocaleString('es')}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 text-label text-ink-2">
        {linked ? (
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
              <button type="button" className="link text-ink" onClick={() => useUi.getState().showSettings('music')}>Música y reproducción</button>{' '}
              para sumar tus «Me gusta» y listas.
            </>
          )
        ) : (
          'Aquí cuenta lo que escuchas en Atlas. Tus «Me gusta» y listas de YouTube Music y Spotify se suman con tu computador conectado.'
        )}
      </div>
    </section>
  );
}

/* ─────────────── Vista ─────────────── */

/** Lo que escucho: el mismo globo, encendido donde más suena. */
export function ProfileView() {
  const { input, stats } = useListening();
  const cov = useMemo(() => coverage(stats), [stats]);
  const ranked = useMemo(() => [...stats.values()].sort((a, b) => b.score - a.score), [stats]);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const destinations = useMemo(() => nextDestinations(stats, 3, seeded(seed)), [stats, seed]);
  const continents = cov.byContinent.filter((c) => c.heard > 0).length;
  const mobile = useIsMobile();
  const tracks = useMemo(() => [...input.favorites, ...input.history.map((h) => h.track), ...input.saved.flatMap((s) => s.tracks)], [input]);
  const covers = useCovers(tracks);
  const exportAnchor = useRef<HTMLSpanElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  /** La imagen ya hecha: Safari solo abre la hoja de compartir dentro de un toque, así que se manda con otro. */
  const [ready, setReady] = useState<{ blob: Blob; name: string } | null>(null);
  // El pasaporte cuenta escuchas de verdad, no el peso con que se enciende el mapa.
  const played = useMemo(() => ranked.filter((row) => row.plays > 0).sort((a, b) => b.plays - a.plays), [ranked]);

  const exportPassport = async (format: '4:5' | '9:16') => {
    setExportOpen(false);
    if (!played.length || exporting) return;
    setExporting(true);
    try {
      const blob = await renderPassport({
        countries: played.map((row) => ({ code: row.code, count: row.plays, coverTrack: covers.get(row.code)?.[0] })),
        period: String(new Date().getFullYear()),
      }, format);
      const name = `atlas-pasaporte-${format.replace(':', 'x')}.png`;
      if (canSharePicture()) setReady({ blob, name });
      else {
        savePicture(blob, name);
        useUi.getState().toast(`Pasaporte ${format} guardado`, 'success');
      }
    } catch (error) {
      useUi.getState().toast(errorMessage(error), 'error');
    } finally {
      setExporting(false);
    }
  };

  const sharePassport = async () => {
    if (!ready) return;
    const result = await sharePicture(ready.blob, ready.name, 'Mi mapa musical en Atlas Sónico');
    if (result === 'cancelled') return;
    if (result === 'failed') savePicture(ready.blob, ready.name);
    setReady(null);
  };

  // Ubica en el globo lo que aún no tiene país (MusicBrainz, con caché y sin apuro).
  useEffect(() => {
    const pending: Track[] = [...input.favorites, ...input.history.map((h) => h.track)];
    locateArtists(pending, 40);
    return () => useUi.getState().setHoverPlace(null);
    // Solo al entrar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const heard = cov.heard ? `Has escuchado ${plural(cov.heard, 'país', 'países')}` : 'Tu mapa musical';
  const content = (
    <>
      <div className="mt-6 flex flex-wrap gap-2.5 max-md:mt-2">
        <Button variant="primary" size="lg" onClick={() => discover()} onPointerEnter={() => useExplore.getState().prepareNew()}>Un país nuevo</Button>
        <Button size="lg" onClick={askForYou}>Una mezcla para mí</Button>
        {played.length > 0 && (ready ? (
          <Button size="lg" icon={<Share size={15} />} onClick={() => void sharePassport()}>Compartir pasaporte</Button>
        ) : (
          <>
            <span ref={exportAnchor} className="inline-flex">
              <Button size="lg" disabled={exporting} icon={exporting ? <Spinner size={15} /> : <Download size={15} />} onClick={() => setExportOpen((o) => !o)}>
                Exportar pasaporte
              </Button>
            </span>
            <Menu anchor={exportAnchor.current} open={exportOpen} align="start" onClose={() => setExportOpen(false)} items={[
              { label: 'Formato 4:5 (Instagram)', onSelect: () => void exportPassport('4:5') },
              { label: 'Formato 9:16 (Historia)', onSelect: () => void exportPassport('9:16') },
            ]} />
          </>
        ))}
      </div>
      {ranked.length > 0 && <><Heading>De dónde más escuchas</Heading><TopCountries ranked={ranked} covers={covers} /></>}
      <Destinations codes={destinations} onReroll={() => setSeed((s) => s + 1)} />
      <Heading>Por continente</Heading>
      <Continents rows={cov.byContinent} stats={stats} />
      {ranked.length > 0 && <HeatLegend />}
      <Sources input={input} />
    </>
  );
  if (mobile) return (
    <MobileSheet label="Lo que escucho">
      <SheetHead><SheetTitle title={heard} detail={cov.heard ? `Quedan ${cov.total - cov.heard} por oír` : 'Escucha 30 segundos para iluminar un país'} /></SheetHead>
      {content}
    </MobileSheet>
  );
  return (
    <section aria-label="Lo que escucho" className="pointer-events-none flex h-full w-[calc(var(--column)+48px)] flex-col">
      <div data-scroll tabIndex={0} className="fade-y pointer-events-auto min-h-0 w-full flex-1 overflow-y-auto pt-6 pr-3 pb-12 pl-9 focus-visible:outline-offset-[-3px]">
        <h1 style={nameWidth(heard)} className="headline text-page text-ink">{heard}</h1>
        <p className="mt-4 text-body text-ink-2">
          {cov.heard
            ? `De ${plural(continents, 'continente', 'continentes')}. Cuanto más escuchas un país, más se enciende. Quedan ${cov.total - cov.heard} por oír.`
            : 'Escucha una canción durante 30 segundos para iluminar su país en el globo.'}
        </p>
        {content}
      </div>
    </section>
  );
}
