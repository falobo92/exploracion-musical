import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Dices, Earth, Play } from '@/components/icons';
import { REGIONS, regionById, type Region } from '@shared/regions';
import { shuffle } from '@shared/text';
import type { KnowledgeSummary } from '@shared/types';
import { CONTINENTS, COUNTRIES, continentInfo, countryByCode, type ContinentCode } from '@/data/countries';
import { bordersOfCountry } from '@/data/borders';
import { genealogyForCountry } from '@/data/genealogy';
import { REGION_SCENES, SCENES } from '@/data/scenes';
import { findAntipodeCountry } from '@/lib/antipodes';
import { askPlace } from '@/lib/askFirst';
import { PersonalNote } from '../PersonalNote';
import { cx } from '@/lib/cx';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { SheetHead, SheetTitle, useInSheet } from '@/components/MobileSheet';
import { plural } from '@/lib/format';
import { listenTo, openPlaceId } from '@/lib/go';
import { hoverIntent } from '@/lib/intent';
import { useEnter } from '@/lib/motion';
import { continentFilter, describeFilter, patchFrom, type PlaceFilter } from '@/lib/placeFilter';
import { bridge } from '@/platform/bridge';
import { usePassport } from '@/hooks/useAtlas';
import { useExplore } from '@/stores/explore';
import { isRoaming, useUi } from '@/stores/ui';
import { PlacePicker } from '@/components/PlacePicker';
import { CityPage } from './CityPage';
import { Home } from './Home';
import { Roam } from './Roam';
import { cityName } from '@shared/cities';
import { citiesOf } from '@/components/globe/cities';
import { useCities } from '@/hooks/useSpots';
import { Button, IconButton, Menu } from '@/components/ui';

const LANDS = COUNTRIES.filter((c) => c.continent !== 'AN');
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'es');
const regionContinent = (r: Region): ContinentCode => r.continent ?? countryByCode(r.country)!.continent;

/** Resalta el lugar en el globo mientras el puntero o el foco están en su fila. */
export const point = (id: string) => ({
  onPointerEnter: () => useUi.getState().setHoverPlace(id),
  onPointerLeave: () => useUi.getState().setHoverPlace(null),
  onFocus: () => useUi.getState().setHoverPlace(id),
  onBlur: () => useUi.getState().setHoverPlace(null),
});

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="mt-10">
      <div className="divider mb-3">
        <h2>{title}</h2>
        {aside && <span className="pb-0.5">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** Un estilo: se toca y suena. */
function StyleRow({ place, label, disabled }: { place: string; label: string; disabled: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void listenTo(place, label)}
      {...(regionById(place) ? {} : hoverIntent(() => useExplore.getState().prefetch({ text: '', countryCode: place, scene: label })))}
      className="group -mx-3 flex w-[calc(100%+1.5rem)] items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-sunken disabled:opacity-50"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-full border border-line-2 text-ink-2 transition-colors group-hover:border-cta group-hover:bg-cta group-hover:text-cta-ink">
        <Play size={14} className="ml-0.5 fill-current" aria-hidden />
      </span>
      <span className="truncate text-title font-medium tracking-[-0.02em] text-ink">{label}</span>
    </button>
  );
}

/** Mundo, Sudamérica, Chile: dónde estás y cómo se vuelve. */
function Trail() {
  const continent = useUi((s) => s.mapContinent);
  const country = countryByCode(useUi((s) => s.mapCountry));
  const region = regionById(useUi((s) => s.mapRegion) ?? undefined);
  const city = useUi((s) => s.mapCity);
  const ui = useUi.getState();
  const home = country?.continent ?? continent;
  const steps: Array<{ label: string; go: () => void }> = [{ label: 'Mundo', go: () => ui.setMapContinent(null) }];
  if (home && country) steps.push({ label: continentInfo(home)!.label, go: () => ui.setMapContinent(home) });
  if (country && (region || city)) steps.push({ label: country.name, go: () => ui.setMapCountry(country.code) });
  return (
    <nav aria-label="Dónde estás" className="mb-3 flex flex-wrap items-center gap-x-2 text-label text-ink-3">
      {steps.map((step, i) => (
        <span key={step.label} className="flex items-center gap-2">
          {i > 0 && <span aria-hidden>/</span>}
          <button type="button" className="py-1 hover:text-ink" onClick={step.go}>{step.label}</button>
        </span>
      ))}
    </nav>
  );
}

/** Cómo empieza la página de un lugar. En el teléfono dentro de una hoja, va en su cabecera. */
export function PlaceHead({ title, detail, play = 'Escuchar', disabled, onPlay, big, children }: { title: string; detail?: ReactNode; play?: string; disabled?: boolean; onPlay?: () => void; big: string; /** Lo demás que se puede hacer aquí. */ children?: ReactNode }) {
  const mobile = useIsMobile();
  const inSheet = useInSheet();
  if (mobile && inSheet) return (
    <>
      <SheetHead><SheetTitle title={title} detail={detail} disabled={disabled} onPlay={onPlay} /></SheetHead>
      {children && <div className="sheet-actions">{children}</div>}
    </>
  );
  return (
    <>
      <h1 className={cx('headline text-ink', big)}>{title}</h1>
      <p className="mt-4 text-body text-ink-2">{detail}</p>
      {onPlay && <div className="mt-6 flex flex-wrap items-center gap-2.5 max-[361px]:gap-1">
        <Button variant="primary" size="lg" disabled={disabled} icon={<Play size={16} className="fill-current" />} onClick={onPlay}>{play}</Button>
        {children}
      </div>}
    </>
  );
}

/* ─────────────── Inicio ─────────────── */

export function PlacesMenu({ onLeave }: { /** Antes de irse al lugar elegido. */ onLeave?: () => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  return (
    <>
      <button type="button" ref={anchor} aria-haspopup="menu" aria-expanded={open} className="flex min-h-10 items-center gap-2 text-label font-medium text-ink-2 transition-colors hover:text-ink" onClick={() => setOpen(!open)}>
        <Earth size={15} aria-hidden /> Por lugar<ChevronDown size={12} aria-hidden />
      </button>
      <Menu anchor={anchor.current} open={open} onClose={() => setOpen(false)} items={[
        ...CONTINENTS.filter((c) => c.code !== 'AN').map((c) => ({ label: c.label, onSelect: () => {
          onLeave?.();
          useUi.getState().setMapContinent(c.code);
        } })),
        { label: 'Varios países…', onSelect: () => setPicking(true), divider: true },
      ]} />
      <PlacePicker anchor={anchor.current} open={picking} onClose={() => setPicking(false)} align="end" action="Ver canciones" onDone={(filter) => {
        if (!filter) return;
        onLeave?.();
        seeArea(filter);
      }} />
    </>
  );
}

const seeArea = (filter: PlaceFilter) => askPlace(`Música de ${describeFilter(filter)}`, patchFrom(filter));

function World() {
  const roaming = useUi(isRoaming);
  return roaming ? <Roam /> : <Home />;
}

/* ─────────────── Continente ─────────────── */

function PlaceRow({ id, name, detail, heard }: { id: string; name: string; detail: string; heard?: number }) {
  return (
    <button type="button" onClick={() => openPlaceId(id)} {...point(id)} className="group -mx-3 flex w-[calc(100%+1.5rem)] items-baseline gap-3 rounded-xl px-3 py-2 text-left hover:bg-sunken">
      <span className="max-w-[80%] text-lead font-medium tracking-[-0.01em] text-ink">{name}</span>
      <span className="min-w-0 flex-1 truncate text-label text-ink-3">{detail}</span>
      {heard ? <span className="num shrink-0 text-note text-ink-2" title={plural(heard, 'escucha tuya', 'escuchas tuyas')}>{heard}</span> : null}
    </button>
  );
}

function Continent({ code }: { code: ContinentCode }) {
  const passport = usePassport();
  const rows = useMemo(() => {
    const lands = LANDS.filter((c) => c.continent === code).map((c) => ({ id: c.code, name: c.name, styles: (SCENES[c.code] ?? []).map((s) => s.label) }));
    const regions = REGIONS.filter((r) => regionContinent(r) === code).map((r) => ({ id: r.id, name: r.label, styles: REGION_SCENES[r.id] ?? [] }));
    return [...lands, ...regions].sort(byName);
  }, [code]);
  const heard = rows.filter((r) => passport.has(r.id)).length;
  const running = useExplore((s) => s.status === 'running');
  const filter = useMemo(() => continentFilter(code), [code]);
  const anchor = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  return (
    <>
      <PlaceHead title={continentInfo(code)!.label} big="text-[clamp(35px,4vw,60px)]" disabled={running} onPlay={() => void listenTo(filter)}
        detail={<>{rows.length} lugares{heard ? `. Has escuchado música de ${heard}.` : '. Todavía no has escuchado ninguno.'}</>}>
        <Button size="lg" disabled={running} onClick={() => seeArea(filter)}>Ver canciones</Button>
        <button ref={anchor} type="button" aria-haspopup="dialog" aria-expanded={picking} disabled={running} className="flex min-h-11 items-center gap-1.5 px-2 text-body font-medium text-ink-2 hover:text-ink disabled:opacity-50" onClick={() => setPicking(!picking)}>Elegir países <ChevronDown size={14} aria-hidden /></button>
        <PlacePicker anchor={anchor.current} open={picking} onClose={() => setPicking(false)} value={filter} action="Ver canciones" onDone={(next) => next && seeArea(next)} />
      </PlaceHead>
      <div className="mt-8 max-md:mt-3">{rows.map((r) => <PlaceRow key={r.id} id={r.id} name={r.name} detail={r.styles.join(', ')} heard={passport.get(r.id)} />)}</div>
    </>
  );
}

/* ─────────────── País y región ─────────────── */

/** Resúmenes de Wikipedia ya leídos (se guardan en memoria). */
const summaries = new Map<string, KnowledgeSummary | null>();

function useSummary(name: string) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (summaries.has(name)) {
      setFailed(false);
      return;
    }
    let alive = true;
    setFailed(false);
    void bridge.knowledge
      .summary(name, { kind: 'country' })
      .then((summary) => {
        summaries.set(name, summary);
        if (alive) setAttempt((n) => n + 1);
      })
      // Un fallo de red no se guarda: se permite reintentar desde la interfaz.
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [name, attempt]);
  return {
    summary: summaries.get(name),
    failed,
    retry: () => setAttempt((n) => n + 1),
  };
}

function About({ name }: { name: string }) {
  const { summary, failed, retry } = useSummary(name);
  const [open, setOpen] = useState(false);
  if (failed && !summary) {
    return (
      <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-note text-ink-2">
        <span>No pude cargar el resumen de Wikipedia.</span>
        <Button size="sm" onClick={retry}>Reintentar</Button>
      </div>
    );
  }
  if (!summary) return null;
  return (
    <div className="mt-6 animate-fade">
      <p className={cx('prose-note', !open && 'line-clamp-4')}>{summary.extract}</p>
      <p className="mt-2 flex gap-4 text-note text-ink-3">
        <button type="button" className="link hover:text-ink" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Leer menos' : 'Seguir leyendo'}</button>
        <button type="button" className="link hover:text-ink" onClick={() => void bridge.system.openExternal(summary.url)}>{summary.title}, en Wikipedia</button>
      </p>
    </div>
  );
}

/** La página de un país o de una región: qué suena ahí, y por dónde seguir. */
function PlacePage({ id }: { id: string }) {
  const region = regionById(id);
  const code = region?.country ?? id;
  const country = countryByCode(code)!;
  const name = region?.label ?? country.name;
  const styles = region ? REGION_SCENES[region.id] ?? [] : (SCENES[code] ?? []).map((s) => s.label);
  const inside = region ? [] : REGIONS.filter((r) => r.country === code);
  const running = useExplore((s) => s.status === 'running');
  const ready = useCities(!region);
  const cities = useMemo(() => (ready && !region ? citiesOf(code, 10).filter((c) => c.count > 1) : []), [ready, region, code]);
  const heard = usePassport().get(code) ?? 0;
  const [neighbors, setNeighbors] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (region) return;
    let active = true;
    // El atlas también funciona en texto cuando la geometría aún no está disponible.
    void import('@/lib/worldGeometry').then(({ neighborsOf }) => {
      if (active) setNeighbors(neighborsOf(code).codes.map((id) => ({ id, name: countryByCode(id)!.name })));
    }, () => undefined);
    return () => { active = false; };
  }, [region, code]);
  const around = region
    ? REGIONS.filter((r) => r.id !== region.id && (r.country === region.country || (region.continent && r.continent === region.continent))).map((r) => ({ id: r.id, name: r.label }))
    : neighbors;
  const borders = useMemo(() => (region ? [] : bordersOfCountry(code)), [region, code]);
  const routes = useMemo(() => (region ? [] : genealogyForCountry(code).slice(0, 4)), [region, code]);
  const antipode = useMemo(() => (region ? null : findAntipodeCountry(code)), [region, code]);
  const another = () => {
    const pool = Object.keys(SCENES).filter((c) => c !== code && countryByCode(c)?.continent === country.continent);
    const next = shuffle(pool)[0];
    if (next) openPlaceId(next);
  };
  return (
    <>
      <PlaceHead title={name} big={name.length > 16 ? 'text-[clamp(32px,3.5vw,50px)]' : 'text-[clamp(40px,4.8vw,70px)]'} disabled={running}
        onPlay={() => void (region ? listenTo(region.id) : listenTo(code))}
        detail={region
          ? region.id === 'rapa-nui' ? 'Isla de Pascua. Pertenece a Chile y su música es polinesia.' : `${country.name}. Los artistas se comprueban por su ciudad, no solo por el país.`
          : heard ? `La has escuchado ${plural(heard, 'vez', 'veces')}.` : 'Todavía no has escuchado nada de aquí.'}>
        <Button size="lg" disabled={running} onClick={() => (region ? askPlace(name, { text: `música ${region.of}`, countryCode: '' }) : askPlace(name, { countryCode: code }))}>Ver canciones</Button>
        {!region && <IconButton size="lg" label={`Otro lugar de ${continentInfo(country.continent)!.label}`} onClick={another} className="border border-line-2"><Dices size={18} /></IconButton>}
      </PlaceHead>
      {styles.length > 0 && (
        <Section title="Estilos musicales">
          {styles.map((label) => <StyleRow key={label} place={id} label={label} disabled={running} />)}
        </Section>
      )}
      {cities.length > 0 && (
        <Section title="Ciudades con música">
          <p className="flex flex-wrap gap-x-5 gap-y-2 text-lead tracking-[-0.01em]">
            {cities.map((c) => (
              <button key={c.name} type="button" className="text-ink-2 hover:text-ink" title={plural(c.count, 'músico', 'músicos')} onClick={() => useUi.getState().openCity(c.code, c.name)}>
                {cityName(c.name)} <span className="num text-note text-ink-3">{c.count}</span>
              </button>
            ))}
          </p>
        </Section>
      )}
      <About name={name} />
      {inside.length > 0 && (
        <Section title={`Dentro de ${country.name}, con música propia`}>
          {inside.map((r) => <PlaceRow key={r.id} id={r.id} name={r.label} detail={(REGION_SCENES[r.id] ?? []).join(', ')} />)}
        </Section>
      )}
      {around.length > 0 && (
        <Section title={region ? 'También con música propia' : 'Cerca de aquí'}>
          <p className="flex flex-wrap gap-x-5 gap-y-2 text-lead tracking-[-0.01em]">
            {around.map((p) => <button key={p.id} type="button" className="text-ink-2 hover:text-ink" onClick={() => openPlaceId(p.id)} {...point(p.id)}>{p.name}</button>)}
          </p>
        </Section>
      )}
      {!region && borders.length > 0 && (
        <Section title="Fronteras sonoras">
          <div className="space-y-3">
            {borders.map((b) => (
              <div key={b.id} className="text-label text-ink-2">
                <p className="font-medium text-ink">{b.name}</p>
                <p className="mt-0.5 text-note leading-relaxed text-ink-3">{b.description}</p>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-note">
                  {b.countries.filter((c) => c !== code).map((c) => (
                    <button key={c} type="button" className="link min-h-6 text-ink-2 hover:text-ink" onClick={() => openPlaceId(c)} {...point(c)}>
                      {countryByCode(c)?.name ?? c}
                    </button>
                  ))}
                  <button type="button" className="link min-h-6 text-ink-3 hover:text-ink" onClick={() => void bridge.system.openExternal(b.sourceUrl)}>Fuente</button>
                </p>
              </div>
            ))}
          </div>
        </Section>
      )}
      {!region && routes.length > 0 && (
        <Section title="Rutas de influencia">
          <ul className="space-y-3">
            {routes.map((r) => {
              const target = r.from.countryCode === code ? r.to : r.from;
              const away = target.countryCode !== code;
              return (
                <li key={r.id}>
                  <p className="text-label font-medium text-ink">{r.from.label} → {r.to.label}</p>
                  <p className="mt-0.5 text-note leading-relaxed text-ink-3">{r.reason}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-note">
                    <span className="num text-ink-3">{r.era}</span>
                    {away && (
                      <button type="button" className="link min-h-6 text-ink-2 hover:text-ink" onClick={() => openPlaceId(target.countryCode)} {...point(target.countryCode)}>
                        {countryByCode(target.countryCode)?.name ?? target.countryCode}
                      </button>
                    )}
                    <button type="button" className="link min-h-6 text-ink-3 hover:text-ink" aria-label={`Fuente de ${r.from.label} a ${r.to.label}`} onClick={() => void bridge.system.openExternal(r.sourceUrl)}>Fuente</button>
                  </p>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
      {!region && (
        <Section title="Otras puertas">
          <p className="flex flex-wrap gap-x-5 gap-y-2 text-label">
            <button type="button" className="link min-h-6 text-ink-2 hover:text-ink" onClick={() => useUi.getState().openLab({ kind: 'archaeology', countryCode: code })}>
              Museo de vinilos
            </button>
            <button type="button" className="link min-h-6 text-ink-2 hover:text-ink" onClick={() => useUi.getState().openLab({ kind: 'radio', countryCode: code })}>
              Radio de {name}
            </button>
            {antipode && (
              <button type="button" className="link min-h-6 text-ink-2 hover:text-ink" onClick={() => openPlaceId(antipode.country.code)} {...point(antipode.country.code)}>
                Al otro lado del mundo: {antipode.country.name}
              </button>
            )}
          </p>
        </Section>
      )}
      <div className="mt-8">
        <PersonalNote noteKey={`place:${id}`} label={`Notas sobre ${name}`} />
      </div>
    </>
  );
}

/** Lo mismo que hay en el globo, en texto y con teclado. */
export function Places() {
  const continent = useUi((s) => s.mapContinent);
  const country = useUi((s) => s.mapCountry);
  const region = useUi((s) => s.mapRegion);
  const city = useUi((s) => s.mapCity);
  // Al cambiar de lugar no queda ninguno resaltado en el globo.
  useEffect(() => () => useUi.getState().setHoverPlace(null), [continent, country, region, city]);
  const id = region ?? (countryByCode(country) ? country : null);
  // Mundo, continente, país, región: bajar entra por un lado y subir por el otro.
  const enter = useEnter(region || city ? 3 : id ? 2 : continent ? 1 : 0);
  return (
    <div key={city ? `${id}|${city}` : id ?? continent ?? 'mundo'} className={enter}>
      {!id && !continent ? <World /> : (
        <>
          <Trail />
          {id && city ? <CityPage code={id} name={city} /> : id ? <PlacePage id={id} /> : <Continent code={continent!} />}
        </>
      )}
    </div>
  );
}
