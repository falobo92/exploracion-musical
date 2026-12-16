import { useMemo, useState } from 'react';
import { Download, List, ListEnd, Map as MapIcon, Play, Radar, Save, Shuffle, X } from 'lucide-react';
import type { Track } from '@shared/types';
import { shuffle } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { cx } from '@/lib/cx';
import { isDesktop } from '@/platform/bridge';
import { useIsWide, useMediaQuery } from '@/hooks/useMediaQuery';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, passportCounts, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { useAccounts } from '@/stores/accounts';
import { Composer, ROUTES, runRoute } from '@/components/Composer';
import { CountryInspector } from '@/components/CountryInspector';
import { TrackList } from '@/components/tracks';
import { Button, EmptyState, IconButton } from '@/components/ui';
import { WorldMap, type MapMarker } from '@/components/WorldMap';

export function useResultMarkers(tracks: Track[]): MapMarker[] {
  const cache = useLibrary((s) => s.artistCountry);
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tracks) {
      const code = countryOfTrack(t, cache);
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return [...counts].map(([code, count]) => ({ code, count }));
  }, [tracks, cache]);
}

export function usePassport() {
  const history = useLibrary((s) => s.history);
  const cache = useLibrary((s) => s.artistCountry);
  return useMemo(() => passportCounts(history, cache), [history, cache]);
}

export function usePlayingCode(): string | undefined {
  const current = usePlayer((s) => s.queue[s.index]);
  const cache = useLibrary((s) => s.artistCountry);
  return current ? countryOfTrack(current, cache) : undefined;
}

function Skeleton() {
  return (
    <div className="flex flex-col gap-1">
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-2 py-1.5" style={{ opacity: 1 - i * 0.12 }}>
          <div className="w-8" />
          <div className="size-11 animate-pulse rounded-lg bg-reef" />
          <div className="flex flex-1 flex-col gap-2">
            <div className="h-3 w-1/2 animate-pulse rounded bg-reef" />
            <div className="h-2.5 w-1/3 animate-pulse rounded bg-hull" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Welcome() {
  const youtube = useAccounts((s) => s.accounts.youtube.connected);
  return (
    <div className="flex flex-col gap-6 py-6">
      <div>
        <div className="label-mono mb-3">Rutas sugeridas</div>
        <div className="flex flex-wrap gap-2">
          {ROUTES.map((r) => (
            <button
              key={r.label}
              type="button"
              onClick={() => runRoute(r.patch)}
              className="rounded-xl border border-kelp bg-hull/50 px-3.5 py-2 text-[13px] text-foam/90 transition-all hover:-translate-y-0.5 hover:border-sonar/60 hover:text-sonar"
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { k: '01', t: 'Elige un rumbo', d: 'Una frase, un país, una escena o una época. O pulsa «Sorpréndeme».' },
          { k: '02', t: 'Escucha y sella', d: 'Cada canción que escuchas sella su país en tu pasaporte del mapa.' },
          { k: '03', t: 'Guárdalo donde quieras', d: 'En tu biblioteca local, como lista de YouTube Music o de Spotify.' },
        ].map((s) => (
          <div key={s.k} className="rounded-xl border border-kelp/60 bg-deep/40 p-4">
            <div className="font-mono text-[11px] text-sonar">{s.k}</div>
            <div className="mt-1 font-display text-[13.5px] font-medium">{s.t}</div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-mist">{s.d}</p>
          </div>
        ))}
      </div>
      {isDesktop && !youtube && (
        <p className="rounded-xl border border-dashed border-kelp p-4 text-[12.5px] leading-relaxed text-mist">
          Ya puedes explorar sin iniciar sesión. Si conectas tu YouTube Music en <button type="button" className="text-sonar underline-offset-2 hover:underline" onClick={() => useUi.getState().setView('accounts')}>Cuentas</button>, la radio y las búsquedas usan tus gustos, puedes crear listas y, si tienes Premium, escuchas sin anuncios.
        </p>
      )}
    </div>
  );
}

export function ExploreView() {
  const results = useExplore((s) => s.results);
  const title = useExplore((s) => s.title);
  const status = useExplore((s) => s.status);
  const error = useExplore((s) => s.error);
  const criteria = useExplore((s) => s.criteria);
  const cache = useLibrary((s) => s.artistCountry);
  const mapCountry = useUi((s) => s.mapCountry);
  const focusTrackId = useUi((s) => s.focusTrackId);
  const panelOpen = useUi((s) => s.panel !== null);
  const roomy = useMediaQuery('(min-width: 1720px)');
  // Lista y mapa lado a lado solo si caben junto al panel lateral.
  const wide = useIsWide() && (!panelOpen || roomy);
  const [mode, setMode] = useState<'list' | 'map'>('list');
  const [onlyCountry, setOnlyCountry] = useState<string | null>(null);
  const markers = useResultMarkers(results);
  const passport = usePassport();
  const playingCode = usePlayingCode();

  const visible = useMemo(
    () => (onlyCountry ? results.filter((t) => countryOfTrack(t, cache) === onlyCountry) : results),
    [results, onlyCountry, cache],
  );
  const focusCode = useMemo(() => {
    const t = results.find((r) => r.id === focusTrackId);
    return t ? countryOfTrack(t, cache) : undefined;
  }, [results, focusTrackId, cache]);
  const countriesCount = markers.length;
  const running = status === 'running';
  const label = title || 'Exploración';
  const player = usePlayer.getState();

  const map = (
    <div className="relative h-full min-h-[380px] overflow-hidden rounded-2xl border border-kelp/50 bg-deep/40">
      <WorldMap
        className="absolute inset-0"
        markers={markers}
        passport={passport}
        selected={mapCountry}
        onSelect={(code) => useUi.getState().setMapCountry(code)}
        playingCode={playingCode}
        focusCode={focusCode}
        highlightContinent={criteria.countryCode ? '' : criteria.continent}
      />
      <div className="pointer-events-none absolute left-3 top-3 z-[500] flex items-center gap-2 rounded-md border border-kelp/60 bg-abyss/75 px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.14em] text-mist backdrop-blur">
        <Radar size={12} className="text-sonar" />
        {countriesCount ? `${countriesCount} ${countriesCount === 1 ? 'país' : 'países'} en el radar` : 'Radar en espera'}
      </div>
      {mapCountry && (
        <div className="absolute right-3 top-3 z-[600] w-[min(340px,calc(100%-24px))]">
          <CountryInspector
            code={mapCountry}
            results={results}
            onClose={() => useUi.getState().setMapCountry(null)}
            onFilter={() => {
              setOnlyCountry(mapCountry);
              setMode('list');
            }}
          />
        </div>
      )}
    </div>
  );

  const header = results.length > 0 && (
    <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-end justify-between gap-3 bg-gradient-to-b from-abyss via-abyss/95 to-abyss/0 px-1 pb-3 pt-4">
      <div className="min-w-0">
        <div className="label-mono mb-1">
          {running ? 'Recibiendo ecos' : 'Resultados'} · {results.length} pistas · {countriesCount} {countriesCount === 1 ? 'país' : 'países'}
        </div>
        <h2 className="truncate font-display text-[18px] font-medium tracking-tight">{label}</h2>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="primary" size="sm" icon={<Play size={14} className="fill-abyss" />} onClick={() => player.playList(visible, 0, label)}>
          Reproducir
        </Button>
        <IconButton size="sm" label="Reproducir en aleatorio" onClick={() => player.playList(shuffle(visible), 0, label)}>
          <Shuffle size={15} />
        </IconButton>
        <IconButton size="sm" label="Añadir todo a la cola" onClick={() => player.enqueue(visible, 'end')}>
          <ListEnd size={15} />
        </IconButton>
        <IconButton size="sm" label="Guardar como lista" onClick={() => useUi.getState().openDialog('save', label, visible)}>
          <Save size={15} />
        </IconButton>
        <IconButton size="sm" label="Exportar" onClick={() => useUi.getState().openDialog('export', label, visible)}>
          <Download size={15} />
        </IconButton>
        {!wide && (
          <div className="ml-1 flex rounded-full border border-kelp p-0.5">
            <IconButton size="xs" label="Lista" active={mode === 'list'} onClick={() => setMode('list')}>
              <List size={14} />
            </IconButton>
            <IconButton size="xs" label="Mapa" active={mode === 'map'} onClick={() => setMode('map')}>
              <MapIcon size={14} />
            </IconButton>
          </div>
        )}
      </div>
      {onlyCountry && (
        <div className="flex w-full items-center gap-2">
          <span className="flex items-center gap-1.5 rounded-full border border-ember/60 bg-ember/10 py-0.5 pl-2.5 pr-1 text-[12px] text-ember">
            Solo {countryByCode(onlyCountry)?.flag} {countryByCode(onlyCountry)?.name}
            <button type="button" aria-label="Quitar filtro" onClick={() => setOnlyCountry(null)} className="grid size-5 place-items-center rounded-full hover:bg-ember/20">
              <X size={12} />
            </button>
          </span>
        </div>
      )}
    </div>
  );

  const list = (
    <>
      {header}
      {results.length > 0 ? (
        <TrackList tracks={visible} label={label} />
      ) : running ? (
        <Skeleton />
      ) : error ? (
        <EmptyState icon={<Radar size={22} />} title="Sin ecos esta vez">
          {error}
        </EmptyState>
      ) : (
        <Welcome />
      )}
      {running && results.length > 0 && (
        <div className="py-4">
          <Skeleton />
        </div>
      )}
    </>
  );

  if (wide) {
    return (
      <div className="grid h-full min-h-0 grid-cols-[minmax(560px,1.1fr)_minmax(420px,1fr)] gap-5 p-5 pb-4">
        <div data-scroll className="min-h-0 overflow-y-auto pr-2">
          <Composer />
          <div className="mt-2">{list}</div>
        </div>
        <div className="min-h-0">{map}</div>
      </div>
    );
  }

  return (
    <div data-scroll className="h-full overflow-y-auto p-4 md:p-5">
      <Composer />
      <div className={cx('mt-2', mode === 'map' && results.length > 0 && 'hidden')}>{list}</div>
      {mode === 'map' && results.length > 0 && (
        <>
          {header}
          <div className="h-[min(560px,65vh)]">{map}</div>
        </>
      )}
    </div>
  );
}
