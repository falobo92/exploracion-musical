import { Compass, Dices, ListFilter, X } from 'lucide-react';
import type { Track } from '@shared/types';
import { SCENES } from '@/data/scenes';
import { continentInfo, countryByCode, formatCoords } from '@/data/countries';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { cx } from '@/lib/cx';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { Button, Cover, IconButton } from './ui';

function explore(patch: Partial<typeof EMPTY_CRITERIA>) {
  const { criteria } = useExplore.getState();
  useUi.getState().setView('explore');
  void useExplore.getState().run({ ...EMPTY_CRITERIA, count: criteria.count, engine: criteria.engine === 'spotify' || criteria.engine === 'ai' ? 'auto' : criteria.engine, ...patch });
}

/** Ficha de un país: escenas, sellos del pasaporte y accesos directos para explorarlo. */
export function CountryInspector({
  code,
  results = [],
  onClose,
  onFilter,
  className,
}: {
  code: string;
  results?: Track[];
  onClose: () => void;
  onFilter?: () => void;
  className?: string;
}) {
  const country = countryByCode(code);
  const history = useLibrary((s) => s.history);
  const cache = useLibrary((s) => s.artistCountry);
  if (!country) return null;
  const continent = continentInfo(country.continent);
  const scenes = SCENES[country.code] ?? [];
  const heard = history.filter((h) => countryOfTrack(h.track, cache) === country.code);
  const inResults = results.filter((t) => countryOfTrack(t, cache) === country.code);
  const recent = [...new Map(heard.map((h) => [h.track.id, h.track])).values()].slice(0, 4);

  return (
    <div className={cx('panel ticks flex animate-rise flex-col gap-4 rounded-2xl p-4', className)} style={{ background: 'rgb(8 19 21 / 0.94)' }}>
      <div className="flex items-start gap-3">
        <span className="text-[38px] leading-none">{country.flag}</span>
        <div className="min-w-0 flex-1">
          <div className="label-mono flex items-center gap-2" style={{ color: continent?.color }}>
            <span className="size-1.5 rounded-full" style={{ background: continent?.color }} />
            {continent?.label}
          </div>
          <h3 className="truncate font-display text-[20px] font-medium tracking-tight">{country.name}</h3>
          <div className="font-mono text-[10.5px] tracking-wider text-fog">{formatCoords(country.lat, country.lng)}</div>
        </div>
        <IconButton size="sm" label="Cerrar" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        {[
          { n: heard.length, l: 'escuchas' },
          { n: new Set(heard.map((h) => h.track.artist)).size, l: 'artistas' },
          { n: inResults.length, l: 'en resultados' },
        ].map((s) => (
          <div key={s.l} className="rounded-lg border border-kelp/60 bg-abyss/50 py-2">
            <div className={cx('font-display text-[17px]', s.n ? 'text-sonar' : 'text-fog')}>{s.n}</div>
            <div className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-fog">{s.l}</div>
          </div>
        ))}
      </div>

      {scenes.length > 0 && (
        <div>
          <div className="label-mono mb-2">Escenas para explorar</div>
          <div className="flex flex-wrap gap-1.5">
            {scenes.map((scene) => (
              <button
                key={scene.label}
                type="button"
                onClick={() => explore({ countryCode: country.code, scene: scene.label })}
                className="rounded-full border border-kelp px-2.5 py-1 text-[12px] text-foam/90 transition-colors hover:border-sonar/70 hover:bg-sonar/10 hover:text-sonar"
              >
                {scene.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" icon={<Compass size={14} />} onClick={() => explore({ countryCode: country.code })}>
          Explorar {country.name}
        </Button>
        <Button size="sm" icon={<Dices size={14} />} onClick={() => explore({ continent: country.continent })}>
          Sorpresa de {continent?.short}
        </Button>
        {onFilter && inResults.length > 0 && (
          <Button size="sm" variant="ghost" icon={<ListFilter size={14} />} onClick={onFilter}>
            Ver sus {inResults.length}
          </Button>
        )}
      </div>

      {recent.length > 0 && (
        <div>
          <div className="label-mono mb-2">Sellos recientes</div>
          <div className="flex flex-col gap-1">
            {recent.map((t) => (
              <button key={t.id} type="button" onClick={() => usePlayer.getState().playTrack(t)} className="flex items-center gap-2.5 rounded-lg p-1 text-left hover:bg-reef/70">
                <Cover src={t.thumbnail} alt={`${t.artist} ${t.title}`} size={30} rounded="rounded-md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-foam">{t.title}</span>
                  <span className="block truncate text-[11px] text-fog">{t.artist}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
