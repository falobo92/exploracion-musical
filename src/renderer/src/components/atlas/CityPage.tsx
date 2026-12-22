import { useEffect, useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import { cityName } from '@shared/cities';
import type { ArtistIdentity } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { citiesAround, findCity } from '@/components/globe/cities';
import { useCities } from '@/hooks/useSpots';
import { loadCatalog, type LocalCatalog } from '@/lib/catalog';
import { listenToArtist, listenToCity } from '@/lib/cityMusic';
import { cx } from '@/lib/cx';
import { plural } from '@/lib/format';
import { genresOf } from '@/lib/identity';
import { bridge } from '@/platform/bridge';
import { useUi } from '@/stores/ui';
import { Button, Spinner } from '@/components/ui';
import { Section } from './Places';

const FIRST = 12;

const years = (a: ArtistIdentity) => (a.begin ? (a.end ? `${a.begin} a ${a.end}` : `desde ${a.begin}`) : a.end ? `hasta ${a.end}` : '');

const WHY = {
  none: 'No encontré canciones a su nombre',
  shared: 'Varios artistas se llaman igual y no sé cuál es',
  failed: 'YouTube Music no respondió',
};

/** Un músico: se toca y suena lo suyo. Si no hay nada, se dice en su fila. */
function ArtistRow({ artist }: { artist: ArtistIdentity }) {
  const [state, setState] = useState<'busy' | keyof typeof WHY>();
  const busy = state === 'busy';
  const why = state && state !== 'busy' ? WHY[state] : undefined;
  const listen = async () => {
    setState('busy');
    setState(await listenToArtist(artist));
  };
  // En un músico, su nacimiento no dice cuándo tocaba: solo se cuenta el de los grupos.
  const detail = [genresOf(artist).join(', '), artist.type === 'Group' ? years(artist) : ''].filter(Boolean).join(' · ');
  return (
    <div className="group relative -mx-3 flex items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-sunken">
      {/* Toda la fila es el botón; el enlace del aviso queda por encima. */}
      <button type="button" disabled={busy} onClick={() => void listen()} aria-label={`Escuchar a ${artist.name}`} className="absolute inset-0 rounded-xl" />
      <span className={cx('grid size-9 shrink-0 place-items-center rounded-full border border-line-2 transition-colors', why ? 'text-ink-3' : 'text-ink-2 group-hover:border-accent group-hover:bg-accent group-hover:text-accent-ink')}>
        {busy ? <Spinner size={14} /> : <Play size={14} className="ml-0.5 fill-current" aria-hidden />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cx('block truncate text-[17px] font-medium tracking-[-0.01em]', why ? 'text-ink-2' : 'text-ink')}>{artist.name}</span>
        <span role="status" className="block text-[14px] text-ink-3 empty:hidden">
          {why ? (
            <>{why}. <button type="button" className="link relative hover:text-ink" onClick={() => void bridge.system.openExternal(`https://music.youtube.com/search?q=${encodeURIComponent(artist.name)}`)}>Buscar en YouTube Music</button></>
          ) : detail && detail[0].toUpperCase() + detail.slice(1)}
        </span>
      </span>
    </div>
  );
}

/** Una ciudad: quiénes son de ahí, según el catálogo, y las ciudades de alrededor. */
export function CityPage({ code, name }: { code: string; name: string }) {
  const [found, setFound] = useState<ReturnType<LocalCatalog['from']> | 'failed'>();
  const [style, setStyle] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [more, setMore] = useState(false);
  const ready = useCities();
  useEffect(() => {
    let alive = true;
    void loadCatalog().then((c) => alive && setFound(c.from(code, name)), () => alive && setFound('failed'));
    return () => { alive = false; };
  }, [code, name]);
  const around = useMemo(() => {
    const city = ready ? findCity(name, code) : undefined;
    return city ? citiesAround(city) : [];
  }, [ready, name, code]);
  const artists = useMemo(() => (found && found !== 'failed' ? found.artists : []), [found]);
  const others = found && found !== 'failed' ? found.others : [];
  const genres = useMemo(() => new Map(artists.map((a) => [a, genresOf(a)])), [artists]);
  const styles = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tags of genres.values()) for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 7);
  }, [genres]);
  const shown = style ? artists.filter((a) => genres.get(a)!.includes(style)) : artists;
  const said = cityName(name)!;
  const country = countryByCode(code)?.name;
  return (
    <>
      <h1 className={cx('display text-ink', said.length > 14 ? 'text-[clamp(32px,3.5vw,50px)]' : 'text-[clamp(40px,4.8vw,70px)]')}>{said}</h1>
      <p className="mt-4 text-[15.5px] text-ink-2">
        {country}.{' '}
        {found === 'failed' ? 'No se pudo leer el catálogo de músicos.' : found && `${plural(found.total, 'músico', 'músicos')} de aquí en el catálogo.`}
      </p>
      {artists.length + others.length > 0 && (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <Button variant="primary" size="lg" icon={<Play size={16} className="fill-current" />} onClick={() => void listenToCity(code, name)}>Escuchar la ciudad</Button>
            <Button size="lg" onClick={() => void listenToCity(code, name, false)}>Ver canciones</Button>
          </div>
          {artists.length > 0 && <Section title="Músicos de aquí">
            {styles.length > 1 && (
              <div role="group" aria-label="Filtrar por estilo" className="mb-3 flex flex-wrap gap-1.5">
                {styles.map(([tag, count]) => (
                  <button key={tag} type="button" aria-pressed={style === tag} onClick={() => setStyle(style === tag ? null : tag)}
                    className={cx('flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13.5px] transition-colors', style === tag ? 'border-ink bg-ink font-medium text-paper' : 'border-line-2 text-ink-2 hover:border-ink-3 hover:text-ink')}>
                    {tag}<span className="num opacity-65">{count}</span>
                  </button>
                ))}
              </div>
            )}
            {shown.slice(0, all ? 200 : FIRST).map((a) => <ArtistRow key={a.wikidataId ?? a.name} artist={a} />)}
            {!all && shown.length > FIRST && <Button size="sm" className="mt-3" onClick={() => setAll(true)}>Ver {Math.min(200, shown.length) - FIRST} más</Button>}
          </Section>}
          {others.length > 0 && (
            <Section title="También son de aquí">
              <p className="mb-2 text-[14.5px] text-ink-3">Sin perfil conocido en YouTube ni en Spotify: puede que solo toquen con otros o que no haya nada a su nombre.</p>
              {others.slice(0, more ? 200 : 6).map((a) => <ArtistRow key={a.wikidataId ?? a.name} artist={a} />)}
              {!more && others.length > 6 && <Button size="sm" className="mt-3" onClick={() => setMore(true)}>Ver {Math.min(200, others.length) - 6} más</Button>}
            </Section>
          )}
        </>
      )}
      {around.length > 0 && (
        <Section title="Cerca de aquí">
          <p className="flex flex-wrap gap-x-5 gap-y-2 text-[17px] tracking-[-0.01em]">
            {around.map((c) => (
              <button key={`${c.code}|${c.name}`} type="button" className="text-ink-2 hover:text-accent-text" onClick={() => useUi.getState().openCity(c.code, c.name)}>
                {cityName(c.name)}{c.code !== code && <span className="text-[14px] text-ink-3"> {countryByCode(c.code)?.name}</span>}
              </button>
            ))}
          </p>
        </Section>
      )}
    </>
  );
}
