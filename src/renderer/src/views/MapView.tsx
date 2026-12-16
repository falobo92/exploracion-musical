import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Play, Shuffle, X } from 'lucide-react';
import type { KnowledgeSummary } from '@shared/types';
import { shuffle } from '@shared/text';
import { COUNTRIES, continentInfo, countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { POPULARITY } from '@/lib/discovery';
import { plural } from '@/lib/format';
import { bridge } from '@/platform/bridge';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { usePassport, usePlayingCode, useResultMarkers } from '@/hooks/useAtlas';
import { WorldMap } from '@/components/WorldMap';
import { Button, Cover, IconButton, Segmented, Spinner } from '@/components/ui';

const TOTAL = COUNTRIES.filter((c) => c.continent !== 'AN').length;

/** Explora un país (y opcionalmente una escena) y lleva a los resultados. */
function exploreCountry(countryCode: string, scene = '') {
  void useExplore.getState().run({ text: '', countryCode, scene });
  useUi.getState().setView('explore');
}

/** Resumen corto de Wikipedia sobre la música del país (se guarda en memoria). */
const summaries = new Map<string, KnowledgeSummary | null>();

function useCountrySummary(code: string) {
  const [state, setState] = useState<{ code: string; summary: KnowledgeSummary | null; loading: boolean }>({ code, summary: summaries.get(code) ?? null, loading: !summaries.has(code) });
  useEffect(() => {
    const country = countryByCode(code);
    if (!country) return;
    if (summaries.has(code)) return setState({ code, summary: summaries.get(code) ?? null, loading: false });
    let alive = true;
    setState({ code, summary: null, loading: true });
    void bridge.knowledge
      .summary(`Música de ${country.name}`)
      .catch(() => null)
      .then((summary) => {
        summaries.set(code, summary);
        if (alive) setState({ code, summary, loading: false });
      });
    return () => {
      alive = false;
    };
  }, [code]);
  return state.code === code ? state : { code, summary: null, loading: true };
}

function CountryCard({ code, onClose }: { code: string; onClose: () => void }) {
  const country = countryByCode(code)!;
  const scenes = SCENES[code] ?? [];
  const results = useExplore((s) => s.results);
  const cache = useLibrary((s) => s.artistCountry);
  const passport = usePassport();
  const { summary, loading } = useCountrySummary(code);
  const here = useMemo(() => results.filter((t) => countryOfTrack(t, cache) === code), [results, cache, code]);
  const heard = passport.get(code) ?? 0;

  return (
    <div className="flex max-h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
      <div className="flex items-start justify-between gap-3 px-5 pb-1 pt-5">
        <div className="min-w-0">
          <p className="kicker">{continentInfo(country.continent)?.label}</p>
          <h2 className="mt-1 font-display text-[36px] leading-none text-ink">{country.name}</h2>
          {heard > 0 && <p className="mt-1.5 text-[12px] text-ink-3">Has escuchado {plural(heard, 'canción', 'canciones')} de aquí</p>}
        </div>
        <IconButton size="sm" label="Cerrar" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        {loading ? (
          <div className="mt-3 flex flex-col gap-2" aria-hidden>
            {[100, 92, 70].map((w) => (
              <div key={w} className="h-2.5 animate-pulse rounded-full bg-sunken" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : (
          summary && (
            <div className="mt-3">
              <p className="line-clamp-5 font-serif text-[15px] leading-[1.55] text-ink-2">{summary.extract}</p>
              <button type="button" className="mt-1 text-[11.5px] text-ink-3 hover:text-accent hover:underline" onClick={() => void bridge.system.openExternal(summary.url)}>
                Wikipedia · {summary.title}
              </button>
            </div>
          )
        )}

        <div className="mt-4 flex gap-2">
          <Button variant="primary" className="flex-1" onClick={() => exploreCountry(code)}>
            Explorar {country.name}
          </Button>
          {scenes.length > 0 && (
            <IconButton label="Escena al azar" onClick={() => exploreCountry(code, shuffle(scenes)[0].label)} className="border border-line-2">
              <Shuffle size={15} />
            </IconButton>
          )}
        </div>

        {scenes.length > 0 && (
          <div className="mt-5">
            <p className="kicker mb-1">Escenas</p>
            <div className="flex flex-col">
              {scenes.map((scene) => (
                <button
                  key={scene.label}
                  type="button"
                  onClick={() => exploreCountry(code, scene.label)}
                  className="group flex items-center justify-between border-b border-line py-2.5 text-left text-[14px] text-ink transition-colors last:border-0 hover:text-accent"
                >
                  {scene.label}
                  <ArrowRight size={14} className="text-ink-3 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:text-accent group-hover:opacity-100" />
                </button>
              ))}
            </div>
          </div>
        )}

        {here.length > 0 && (
          <div className="mt-5">
            <p className="kicker mb-1">En tus resultados</p>
            {here.slice(0, 5).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => usePlayer.getState().playTrack(t, here, country.name)}
                className="group flex w-full items-center gap-3 rounded-lg py-1.5 text-left"
              >
                <Cover src={t.thumbnail} alt={`${t.artist} ${t.title}`} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-ink group-hover:text-accent">{t.title}</span>
                  <span className="block truncate text-[12px] text-ink-3">{t.artist}</span>
                </span>
                <Play size={13} className="shrink-0 fill-current text-ink-3 opacity-0 group-hover:opacity-100" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function MapView() {
  const results = useExplore((s) => s.results);
  const popularity = useExplore((s) => s.criteria.popularity);
  const running = useExplore((s) => s.status === 'running');
  const mapCountry = useUi((s) => s.mapCountry);
  const passport = usePassport();
  const markers = useResultMarkers(results);
  const playingCode = usePlayingCode();
  const mobile = useIsMobile();

  const randomCountry = () => {
    const codes = Object.keys(SCENES).filter((c) => c !== mapCountry);
    useUi.getState().setMapCountry(shuffle(codes)[0]);
  };

  return (
    <div className="relative h-full bg-paper">
      <WorldMap
        className="absolute inset-0"
        markers={markers}
        passport={passport}
        selected={mapCountry}
        onSelect={(code) => useUi.getState().setMapCountry(code)}
        playingCode={playingCode}
        follow
        focusInset={mobile ? { bottomRatio: 0.55 } : { right: 404 }}
      />

      <div className="pointer-events-none absolute inset-x-4 top-4 z-[500] flex flex-col gap-3 sm:left-6 sm:right-auto sm:top-6 sm:max-w-[560px]">
        <div className="pointer-events-auto">
          <h1 className="font-display text-[40px] leading-none text-ink max-sm:hidden">Mapa</h1>
          <p className="mt-1.5 text-[13px] text-ink-2 max-sm:hidden">Toca un país para leer sobre su música y explorar sus escenas.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Segmented
              label="Qué tan conocida"
              value={popularity}
              options={POPULARITY.map((p) => ({ id: p.id, label: p.label, hint: p.hint }))}
              onChange={(popularity) => useExplore.getState().setCriteria({ popularity })}
              className="bg-surface shadow-[0_0_0_1px_var(--line)]"
            />
            <Button size="sm" icon={<Shuffle size={13} />} onClick={randomCountry}>
              País al azar
            </Button>
            {running && <Spinner size={14} className="text-accent" />}
          </div>
        </div>
      </div>

      {passport.size > 0 && !mobile && (
        <div className="pointer-events-none absolute bottom-6 left-6 z-[500] text-[12px] text-ink-3">
          <span className="font-medium text-ink">{passport.size}</span> de {TOTAL} países escuchados
        </div>
      )}

      {mapCountry && countryByCode(mapCountry) && (
        <div className={mobile ? 'absolute inset-x-3 bottom-3 top-[45%] z-[600]' : 'absolute bottom-6 right-6 top-6 z-[600] flex w-[380px] flex-col justify-start'}>
          <CountryCard key={mapCountry} code={mapCountry} onClose={() => useUi.getState().setMapCountry(null)} />
        </div>
      )}
    </div>
  );
}
