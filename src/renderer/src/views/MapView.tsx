import { useMemo } from 'react';
import { Stamp } from 'lucide-react';
import { CONTINENTS, COUNTRIES, countryByCode } from '@/data/countries';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { CountryInspector } from '@/components/CountryInspector';
import { WorldMap } from '@/components/WorldMap';
import { usePassport, usePlayingCode, useResultMarkers } from './ExploreView';

const TOTAL = COUNTRIES.filter((c) => c.continent !== 'AN').length;

export function MapView() {
  const results = useExplore((s) => s.results);
  const mapCountry = useUi((s) => s.mapCountry);
  const passport = usePassport();
  const markers = useResultMarkers(results);
  const playingCode = usePlayingCode();
  const mobile = useIsMobile();

  const byContinent = useMemo(() => {
    const visited = new Map<string, number>();
    for (const code of passport.keys()) {
      const c = countryByCode(code);
      if (c) visited.set(c.continent, (visited.get(c.continent) ?? 0) + 1);
    }
    return visited;
  }, [passport]);
  const stamped = passport.size;
  const plays = [...passport.values()].reduce((a, b) => a + b, 0);

  return (
    <div className="relative h-full">
      <WorldMap
        className="absolute inset-0"
        markers={markers}
        passport={passport}
        selected={mapCountry}
        onSelect={(code) => useUi.getState().setMapCountry(code)}
        playingCode={playingCode}
        follow
      />

      {/* Pasaporte */}
      <div className="pointer-events-none absolute left-4 top-4 z-[500] w-[260px] max-md:hidden">
        <div className="panel ticks pointer-events-auto rounded-2xl p-4" style={{ background: 'rgb(8 19 21 / 0.88)' }}>
          <div className="label-mono mb-1 flex items-center gap-2 text-sonar/80">
            <Stamp size={12} /> Pasaporte sonoro
          </div>
          <div className="flex items-baseline gap-2">
            <span className="font-display text-[34px] font-medium leading-none text-foam">{stamped}</span>
            <span className="font-mono text-[11px] text-fog">de {TOTAL} países y territorios</span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-kelp/50">
            <div className="h-full rounded-full bg-sonar shadow-[0_0_10px_rgb(13_223_242)]" style={{ width: `${Math.max(1, (stamped / TOTAL) * 100)}%` }} />
          </div>
          <div className="mt-1 font-mono text-[10.5px] text-fog">{plays} escuchas con país conocido</div>
          <div className="mt-4 flex flex-col gap-1.5">
            {CONTINENTS.filter((c) => c.code !== 'AN').map((c) => (
              <div key={c.code} className="flex items-center gap-2 text-[12px]">
                <span className="size-2 rounded-full" style={{ background: c.color, boxShadow: `0 0 8px ${c.color}` }} />
                <span className="flex-1 truncate text-mist">{c.code === 'NA' ? 'Norte y Centroamérica' : c.label}</span>
                <span className="font-mono text-[11px] text-foam">{byContinent.get(c.code) ?? 0}</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[11.5px] leading-relaxed text-fog">Toca un país para ver sus escenas. Los países se iluminan a medida que escuchas música de ahí.</p>
        </div>
      </div>

      {mapCountry && (
        <div className={mobile ? 'absolute inset-x-3 bottom-3 z-[600]' : 'absolute right-4 top-4 z-[600] w-[360px]'}>
          <CountryInspector code={mapCountry} results={results} onClose={() => useUi.getState().setMapCountry(null)} />
        </div>
      )}
    </div>
  );
}
