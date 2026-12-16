import { useMemo, useState } from 'react';
import { Download, History, Play, Trash2 } from 'lucide-react';
import type { Track } from '@shared/types';
import { CONTINENTS, COUNTRIES, countryByCode } from '@/data/countries';
import { artistKey, countryOfTrack, useLibrary, type HistoryEntry } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { TrackList } from '@/components/tracks';
import { Button, EmptyState } from '@/components/ui';
import { usePassport } from './ExploreView';

const TOTAL = COUNTRIES.filter((c) => c.continent !== 'AN').length;

function dayLabel(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86_400_000);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  if (diff < 7) return d.toLocaleDateString('es-CL', { weekday: 'long' });
  return d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function Stat({ value, label, accent }: { value: string | number; label: string; accent?: boolean }) {
  return (
    <div className="ticks rounded-xl border border-kelp/60 bg-deep/60 p-4">
      <div className={`font-display text-[28px] font-medium leading-none ${accent ? 'text-sonar' : 'text-foam'}`}>{value}</div>
      <div className="label-mono mt-2">{label}</div>
    </div>
  );
}

export function HistoryView() {
  const history = useLibrary((s) => s.history);
  const cache = useLibrary((s) => s.artistCountry);
  const passport = usePassport();
  const [limit, setLimit] = useState(150);
  const [confirmClear, setConfirmClear] = useState(false);

  const stats = useMemo(() => {
    const artists = new Map<string, { name: string; count: number; track: Track }>();
    for (const h of history) {
      const key = artistKey(h.track.artist);
      const entry = artists.get(key) ?? { name: h.track.artist.split(',')[0], count: 0, track: h.track };
      entry.count++;
      artists.set(key, entry);
    }
    const continents = new Set([...passport.keys()].map((c) => countryByCode(c)?.continent).filter(Boolean));
    const topCountries = [...passport].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const topArtists = [...artists.values()].sort((a, b) => b.count - a.count).slice(0, 8);
    return { artists: artists.size, continents: continents.size, topCountries, topArtists };
  }, [history, passport]);

  const groups = useMemo(() => {
    const out: Array<{ label: string; entries: HistoryEntry[] }> = [];
    for (const h of history.slice(0, limit)) {
      const label = dayLabel(h.playedAt);
      const last = out[out.length - 1];
      if (last?.label === label) last.entries.push(h);
      else out.push({ label, entries: [h] });
    }
    return out;
  }, [history, limit]);

  if (!history.length) {
    return (
      <div className="grid h-full place-items-center p-6">
        <EmptyState icon={<History size={22} />} title="Tu pasaporte está en blanco">
          Las canciones que escuches más de 30 segundos quedan aquí y sellan su país en el mapa. Empieza en <button type="button" className="text-sonar hover:underline" onClick={() => useUi.getState().setView('explore')}>Explorar</button>.
        </EmptyState>
      </div>
    );
  }

  const max = stats.topCountries[0]?.[1] ?? 1;
  const allTracks = history.map((h) => h.track);

  return (
    <div data-scroll className="h-full overflow-y-auto p-4 md:p-6">
      <div className="label-mono mb-2">Pasaporte e historial</div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat value={history.length} label="Escuchas" />
        <Stat value={stats.artists} label="Artistas distintos" />
        <Stat value={`${passport.size}`} label={`Países sellados (de ${TOTAL})`} accent />
        <Stat value={`${stats.continents}/6`} label="Continentes" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="mb-3 font-display text-[15px] font-medium">Sellos por país</h2>
          {stats.topCountries.length ? (
            <div className="flex flex-col gap-2">
              {stats.topCountries.map(([code, count]) => {
                const c = countryByCode(code);
                const color = CONTINENTS.find((x) => x.code === c?.continent)?.color ?? '#0ddff2';
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      useUi.getState().setMapCountry(code);
                      useUi.getState().setView('map');
                    }}
                    className="group grid grid-cols-[22px_120px_1fr_36px] items-center gap-3 text-left text-[12.5px]"
                  >
                    <span className="text-[16px] leading-none">{c?.flag}</span>
                    <span className="truncate text-mist group-hover:text-foam">{c?.name ?? code}</span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-kelp/40">
                      <span className="block h-full rounded-full" style={{ width: `${(count / max) * 100}%`, background: color, boxShadow: `0 0 10px ${color}` }} />
                    </span>
                    <span className="text-right font-mono text-[11px] text-foam">{count}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-[12.5px] text-mist">Todavía no sé de dónde son los artistas que escuchaste. Se completa solo al explorar.</p>
          )}
        </section>
        <section>
          <h2 className="mb-3 font-display text-[15px] font-medium">Artistas más escuchados</h2>
          <div className="flex flex-col gap-1">
            {stats.topArtists.map((a, i) => (
              <button key={a.name} type="button" onClick={() => usePlayer.getState().playTrack(a.track)} className="flex items-center gap-3 rounded-lg px-1 py-1 text-left hover:bg-reef/60">
                <span className="w-5 font-mono text-[11px] text-fog">{String(i + 1).padStart(2, '0')}</span>
                <span className="flex-1 truncate text-[13px]">{a.name}</span>
                <span className="text-[14px]">{countryByCode(countryOfTrack(a.track, cache))?.flag}</span>
                <span className="w-8 text-right font-mono text-[11px] text-mist">{a.count}</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-kelp/40 pt-5">
        <h2 className="font-display text-[15px] font-medium">Bitácora de escucha</h2>
        <div className="flex gap-1.5">
          <Button size="sm" variant="primary" icon={<Play size={13} className="fill-abyss" />} onClick={() => usePlayer.getState().playList(allTracks.slice(0, 200), 0, 'Historial')}>
            Volver a escuchar
          </Button>
          <Button size="sm" icon={<Download size={13} />} onClick={() => useUi.getState().openDialog('export', 'Historial de Atlas Sónico', allTracks)}>
            Exportar
          </Button>
          {confirmClear ? (
            <Button
              size="sm"
              variant="danger"
              icon={<Trash2 size={13} />}
              onClick={() => {
                useLibrary.getState().clearHistory();
                setConfirmClear(false);
              }}
              onBlur={() => setConfirmClear(false)}
            >
              ¿Seguro? Borrar todo
            </Button>
          ) : (
            <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => setConfirmClear(true)}>
              Borrar
            </Button>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-col gap-5">
        {groups.map((g) => (
          <section key={g.label + g.entries[0].playedAt}>
            <div className="label-mono mb-1 capitalize">{g.label}</div>
            <TrackList
              tracks={g.entries.map((e) => e.track)}
              label="Historial"
              meta={(_, i) => (
                <span className="font-mono text-[11px] text-fog">{new Date(g.entries[i].playedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</span>
              )}
            />
          </section>
        ))}
      </div>
      {history.length > limit && (
        <div className="mt-4 flex justify-center">
          <Button size="sm" onClick={() => setLimit((l) => l + 200)}>
            Mostrar más ({history.length - limit} restantes)
          </Button>
        </div>
      )}
    </div>
  );
}
