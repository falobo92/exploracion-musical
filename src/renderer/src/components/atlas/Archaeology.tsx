import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, ExternalLink, Pause, Play, RotateCw, Search, X } from '@/components/icons';
import { archiveArt } from '@shared/archiveOrg';
import type { Track } from '@shared/types';
import { ARCHIVAL_LABELS, findArchivalLabel } from '@/data/archivalLabels';
import { ARCHIVE_ROOMS, roomById, roomOfDay } from '@/data/archiveRooms';
import { countryByCode } from '@/data/countries';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { digArchaeology, exploreLabel, openRoom, whyRare, type ArchaeologyItem } from '@/lib/archaeology';
import type { ArchiveTrackRef } from '@/lib/archiveAudio';
import { resolveOnYouTube } from '@/lib/discovery';
import { arrange, queryParts, readAs, readMuseumQuery, searchMuseum, withoutPart, type ItemGroup, type MuseumQuery, type MuseumSort } from '@/lib/museumSearch';
import { cx } from '@/lib/cx';
import { useDiscArt } from '@/lib/discCentre';
import { playFrom } from '@/lib/go';
import { nameWidth } from '@/lib/nameWidth';
import { phaseOf } from '@/lib/playback';
import { bridge } from '@/platform/bridge';
import { useArchiveAudio } from '@/stores/archiveAudio';
import { useHasPlayer } from '@/stores/channel';
import { useKept } from '@/stores/labMemory';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { PersonalNote } from '../PersonalNote';
import { Disc } from '../Record';
import { Button, Flag, IconButton, Spinner, Toggle } from '../ui';
import { LabHead, LabNote, LabRow, LabTitle, LabWait, Mark, RowArt, type Going } from './Lab';
import './room.css';

const NAME = 'Museo de vinilos';

const refOf = (item: ArchaeologyItem): ArchiveTrackRef | null => (item.playable?.kind === 'archive'
  ? { id: item.playable.archiveId, title: item.title, artist: item.artist, year: item.year, countryCode: item.editedThere ? undefined : item.countryCode, label: item.label, imageUrl: item.imageUrl, art: item.art, detailsUrl: item.detailsUrl, streamUrl: item.playable.streamUrl }
  : null);

/** Lo que está sonando del museo, venga del archivo o del reproductor. */
function useGoing(): (item: ArchaeologyItem) => Going {
  const archive = useArchiveAudio((s) => s.item?.id);
  const status = useArchiveAudio((s) => s.status);
  const current = usePlayer((s) => s.queue[s.index]?.id);
  const phase = usePlayer(phaseOf);
  return (item) => {
    if (item.playable?.kind === 'archive') return item.playable.archiveId !== archive ? undefined : status === 'loading' || status === 'playing' ? status : undefined;
    if (item.playable?.kind !== 'youtube' || item.playable.track.id !== current) return undefined;
    return phase === 'playing' ? 'playing' : phase === 'finding' || phase === 'loading' ? 'loading' : undefined;
  };
}

function play(item: ArchaeologyItem, room: ArchaeologyItem[]) {
  const ref = refOf(item);
  if (ref) {
    const archive = useArchiveAudio.getState();
    if (archive.item?.id === ref.id && archive.status !== 'error') void archive.toggle();
    else void archive.play(ref, room.flatMap((x) => refOf(x) ?? []));
  } else if (item.playable?.kind === 'youtube') {
    playFrom(item.playable.track, room.flatMap((x) => (x.playable?.kind === 'youtube' ? [x.playable.track] : [])), NAME);
  }
}

/** Sin sonido propio, se busca al artista y al título en YouTube Music. Si no aparece, se dice ahí mismo. */
function Hunt({ item }: { item: ArchaeologyItem }) {
  const [state, setState] = useState<'idle' | 'busy' | 'none'>('idle');
  const hunt = async () => {
    setState('busy');
    const found = await resolveOnYouTube(bridge, item.artist, item.title).catch(() => null);
    if (!found) return setState('none');
    setState('idle');
    const track: Track = { ...found, countryCode: item.countryCode, countryUnchecked: item.countryCode ? true : undefined };
    playFrom(track, [track], NAME);
  };
  if (state === 'none') return <p role="status" className="text-label text-ink-2">No aparece en YouTube Music.</p>;
  return <Button size="sm" disabled={state === 'busy'} icon={state === 'busy' ? <Spinner size={14} /> : <Search size={14} aria-hidden />} onClick={() => void hunt()}>Buscar si suena</Button>;
}

/** La etiqueta solo se reconoce en el archivo; lo demás es portada. */
const artOf = (item: ArchaeologyItem) => (item.playable?.kind === 'archive' ? item.art ?? archiveArt(item.playable.archiveId) : 'cover');

/** Lo que la cartela afirma de un disco, igual en el teléfono y en la sala. */
function factsOf(item: ArchaeologyItem, titled = false): Array<[string, React.ReactNode]> {
  const country = countryByCode(item.countryCode)?.name;
  const why = whyRare(item);
  const facts: Array<[string, React.ReactNode]> = [];
  if (item.label) facts.push(['Sello', [item.label, item.catalogNumber].filter(Boolean).join(', ')]);
  // Si el país ya encabeza la pieza, aquí solo vuelve con su prueba.
  if (country && !(titled && !item.proof)) facts.push([item.editedThere ? 'Editado en' : 'Origen', <span key="o" className="inline-flex flex-wrap items-center gap-x-2"><Flag code={item.countryCode} height={12} />{country}{item.proof && <span className="text-ink-3">({item.proof})</span>}</span>]);
  if (why.length) facts.push(['Rareza', why.join('. ') + '.']);
  const sources = item.evidence.filter((e) => e.url);
  if (sources.length) facts.push(['Fuentes', <span key="f" className="flex flex-wrap gap-x-4 gap-y-1">{sources.map((e) => <a key={e.label + e.url} className="link inline-flex items-center gap-1.5" href={e.url} target="_blank" rel="noreferrer">{e.label}<ExternalLink size={12} aria-hidden /></a>)}</span>]);
  return facts;
}

const Facts = ({ item, titled }: { item: ArchaeologyItem; titled?: boolean }) => <dl className="plaque">{factsOf(item, titled).map(([name, value]) => <div key={name} className="contents"><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;

/** La miniatura de un disco: redonda solo si la imagen es el disco. */
function ItemArt({ item, framed }: { item: ArchaeologyItem; framed?: boolean }) {
  const round = useDiscArt(artOf(item), item.imageUrl) === 'label';
  const art = <RowArt round={round} src={item.imageUrl} videoId={item.playable?.kind === 'youtube' ? item.playable.videoId : undefined} name={item.artist} />;
  return framed ? <span className={cx('shelf-art', round && 'rounded-full')}>{art}</span> : art;
}

/** La pieza montada: el disco, quién lo grabó y su cartela. */
function Exhibit({ item, room }: { item: ArchaeologyItem; room: ArchaeologyItem[] }) {
  const going = useGoing()(item);
  const art = useDiscArt(artOf(item), item.imageUrl);
  return (
    <article aria-label={`${item.title}, de ${item.artist}`}>
      <div className="exhibit" data-art={art ?? 'cover'} data-looking={!art || undefined}>
        <div className="exhibit-disc">
          <Disc art={art ?? 'cover'} src={item.imageUrl} videoId={item.playable?.kind === 'youtube' ? item.playable.videoId : undefined} name={item.artist} spinning={going === 'playing'} />
          {item.playable && <Mark large going={going} on={Boolean(going)} label={`${going ? 'Pausar' : 'Escuchar'} ${item.title}`} onClick={() => play(item, room)} />}
        </div>
        <div className="min-w-0">
          {item.year && <p className="num exhibit-year">{item.year}</p>}
          <h2 style={nameWidth(item.title)} className="headline mt-1 text-heading text-ink">{item.title}</h2>
          <p className="mt-2 text-body text-ink-2">{item.artist}</p>
          {!item.playable && <div className="mt-3"><Hunt key={item.id} item={item} /></div>}
        </div>
      </div>
      <Facts item={item} />
      <PersonalNote key={item.id} noteKey={`track:${item.id}`} label="Nota del hallazgo" />
    </article>
  );
}

/** En la sala, el disco grande a un lado y su cartela al otro. */
function Piece({ item, room }: { item: ArchaeologyItem; room: ArchaeologyItem[] }) {
  const going = useGoing()(item);
  // Un archivo que no respondió no deja nada sonando: hay que decirlo donde se pidió.
  const broken = useArchiveAudio((s) => s.status === 'error' && item.playable?.kind === 'archive' && s.item?.id === item.playable.archiveId);
  const country = countryByCode(item.countryCode)?.name;
  const art = useDiscArt(artOf(item), item.imageUrl);
  return (
    <article className="room-piece" data-art={art ?? 'cover'} data-looking={!art || undefined} aria-label={`${item.title}, de ${item.artist}`}>
      <div className="room-disc" onDoubleClick={() => { if (item.playable && !going) play(item, room); }}>
        <Disc art={art ?? 'cover'} src={item.imageUrl} videoId={item.playable?.kind === 'youtube' ? item.playable.videoId : undefined} name={item.artist} spinning={going === 'playing'} />
      </div>
      <div className="room-card">
        <p className="num flex flex-wrap items-center gap-x-2 text-label text-ink-2">
          <Flag code={item.countryCode} height={12} />
          {[country && (item.editedThere ? `Editado en ${country}` : country), item.year].filter(Boolean).join(' · ') || 'Sin país ni año comprobados'}
        </p>
        <h2 style={nameWidth(item.title)} className="headline room-title mt-2 text-ink">{item.title}</h2>
        <p className="mt-1.5 text-lead text-ink-2">{item.artist}</p>
        <Facts item={item} titled />
        <div className="room-actions">
          {item.playable ? (
            <Button variant="primary" icon={going === 'loading' ? <Spinner size={14} /> : going === 'playing' ? <Pause size={14} aria-hidden className="fill-current" /> : <Play size={14} aria-hidden className="fill-current" />} onClick={() => play(item, room)}>
              {going === 'loading' ? 'Cargando el disco' : going === 'playing' ? 'Pausar' : 'Escuchar disco'}
            </Button>
          ) : (
            <>
              <p className="w-full text-label text-ink-2">No suena: consta en los catálogos, pero no encontramos una grabación en línea.</p>
              <Hunt key={item.id} item={item} />
            </>
          )}
          {broken && <p role="alert" className="w-full text-label text-danger">El archivo no dejó escucharlo. Puedes volver a intentarlo.</p>}
        </div>
        <PersonalNote key={item.id} noteKey={`track:${item.id}`} label="Nota del hallazgo" className="mt-2" />
      </div>
    </article>
  );
}

/** La estantería: todo lo encontrado, de lado a lado. Tocar monta; doble clic, suena. */
function Shelf({ groups, mounted, onMount, onPlay }: {
  groups: Array<ItemGroup & { paper?: boolean }>;
  mounted?: string;
  onMount: (item: ArchaeologyItem) => void;
  onPlay: (item: ArchaeologyItem) => void;
}) {
  const going = useGoing();
  const list = useRef<HTMLDivElement>(null);
  const all = groups.flatMap((g) => g.items);
  const tile = (id?: string) => [...(list.current?.querySelectorAll<HTMLButtonElement>('[data-disc]') ?? [])].find((el) => el.dataset.disc === id);

  // La rueda del ratón solo baja: aquí recorre la estantería. React la escucha en pasivo, así que se pone a mano.
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const roll = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 40 : 1);
    };
    el.addEventListener('wheel', roll, { passive: false });
    return () => el.removeEventListener('wheel', roll);
  }, []);
  useEffect(() => {
    tile(mounted)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  const move = (e: React.KeyboardEvent) => {
    const from = all.findIndex((x) => x.id === (e.target as HTMLElement).dataset.disc);
    if (from < 0) return;
    const to = e.key === 'ArrowRight' ? from + 1 : e.key === 'ArrowLeft' ? from - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : undefined;
    if (to === undefined) return;
    e.preventDefault();
    // Sin esto, las flechas además adelantarían la canción.
    e.stopPropagation();
    const next = all[Math.max(0, Math.min(all.length - 1, to))];
    onMount(next);
    tile(next.id)?.focus();
  };

  return (
    <div ref={list} className="shelf" onKeyDown={move}>
      {groups.map((group) => (
        <div key={`${group.paper}${group.name}`} className="shelf-group">
          {(group.name || group.paper) && (
            <h3 className="shelf-mark">{group.code && <Flag code={group.code} height={12} />}{[group.paper && 'Solo en papel', group.name].filter(Boolean).join(' · ')}</h3>
          )}
          <ul>
            {group.items.map((item) => {
              const now = going(item);
              const on = item.id === mounted;
              const country = countryByCode(item.countryCode)?.name;
              // El nombre sale del contenido, así empieza por lo que se ve escrito; lo demás va solo para el lector.
              const name = [item.title, item.artist, country].filter(Boolean).join(', ');
              return (
                <li key={item.id} className="shelf-item" data-mounted={on || undefined} data-on={now || undefined} data-paper={!item.playable || undefined}>
                  <button type="button" data-disc={item.id} className="shelf-pick" tabIndex={on ? 0 : -1} aria-pressed={on} title={name}
                    onClick={() => onMount(item)} onDoubleClick={() => { if (item.playable && !now) onPlay(item); }}>
                    <ItemArt item={item} framed />
                    <span className="shelf-meta">
                      <Flag code={item.countryCode} height={12} />
                      <span className="num">{item.year ?? 's. f.'}</span>
                      {!item.playable && <span className="shelf-paper">En papel</span>}
                    </span>
                    <span className="sr-only">, {name}</span>
                  </button>
                  {item.playable && <Mark going={now} on={Boolean(now)} label={`${now ? 'Pausar' : 'Escuchar'} ${item.title}`} onClick={() => onPlay(item)} />}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Mientras llega, la forma de la sala: un disco, su cartela. */
function RoomWait() {
  return (
    <div role="status" className="room-piece lab-ghost" data-art="cover">
      <span className="sr-only">Sacando los discos</span>
      <span aria-hidden className="room-disc rounded-sm bg-sunken" />
      <span aria-hidden className="room-card flex flex-col gap-3">
        {['w-1/3', 'h-8 w-4/5', 'w-2/5', 'mt-4 w-3/5', 'w-1/2', 'mt-3 h-9 w-36'].map((size) => <span key={size} className={cx('block h-3.5 rounded-sm bg-sunken', size)} />)}
      </span>
    </div>
  );
}

/** Qué hay en las vitrinas: una sugerencia o lo que se buscó. */
type Asked =
  | { kind: 'room'; id: string; page: number }
  | { kind: 'rare'; page: number }
  | { kind: 'label'; name: string; page: number }
  | { kind: 'search'; query: MuseumQuery; page: number };

const PAGES = 3;
/** Lo último pedido, dentro o fuera del modo: una respuesta lenta de antes no lo pisa. */
let latest = '';

function load(asked: Asked): Promise<ArchaeologyItem[]> {
  if (asked.kind === 'room') {
    const room = roomById(asked.id)!;
    // Las salas pequeñas no llegan a la tercera página: entonces, la primera.
    return openRoom(room, bridge, asked.page).then((list) => (list.length || asked.page === 1 ? list : openRoom(room, bridge)));
  }
  if (asked.kind === 'label') return exploreLabel(asked.name, bridge, { limit: 30 });
  if (asked.kind === 'rare') return digArchaeology('single-edition', { yearFrom: 1950, yearTo: 1995, limit: 30 }, bridge);
  return searchMuseum(asked.query, bridge, asked.page).then((list) => (list.length || asked.page === 1 ? list : searchMuseum(asked.query, bridge)));
}

function SearchField({ text, onText, onSearch }: { text: string; onText: (text: string) => void; onSearch: (text: string) => void }) {
  return (
    <form role="search" className="room-search mt-5" onSubmit={(e) => { e.preventDefault(); if (text.trim()) onSearch(text.trim()); }}>
      <Search size={15} aria-hidden />
      <input type="search" value={text} placeholder="País, año, estilo, sello o artista" aria-label="Buscar en todo el museo" onChange={(e) => onText(e.target.value)} />
    </form>
  );
}

/** Los temas, las ediciones raras y los sellos, en una línea: el resto se despliega al pedirlo. */
function Suggestions({ asked, onAsk }: { asked: Asked; onAsk: (next: Asked) => void }) {
  const [all, setAll] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const chip = (key: string, name: string, on: boolean, next: Asked) => <button key={key} type="button" aria-pressed={on} onClick={() => onAsk(next)}>{name}</button>;
  return (
    <div className="suggestions" data-all={all || undefined}>
      {/* Al llegar con el teclado a lo recortado, se despliega: nada recibe el foco sin verse. */}
      <div role="group" aria-label="Sugerencias" ref={row} className="label-chips" onFocus={(e) => { if (e.target.matches(':focus-visible') && e.target.offsetTop > 8) setAll(true); }}>
        {ARCHIVE_ROOMS.map((r) => chip(r.id, r.name, asked.kind === 'room' && asked.id === r.id, { kind: 'room', id: r.id, page: 1 }))}
        {chip('raras', 'Ediciones raras', asked.kind === 'rare', { kind: 'rare', page: 1 })}
        {ARCHIVAL_LABELS.map((l) => chip(l.id, l.name, asked.kind === 'label' && findArchivalLabel(asked.name)?.id === l.id, { kind: 'label', name: l.name, page: 1 }))}
      </div>
      <button type="button" className="suggestions-more" aria-expanded={all} onClick={() => { setAll(!all); row.current?.scrollTo({ top: 0 }); }}>{all ? 'Menos' : 'Más'}</button>
    </div>
  );
}

/** Lo que se entendió de la frase, para quitar lo que no era. */
function Understood({ query, onChange }: { query: MuseumQuery; onChange: (next: MuseumQuery | null) => void }) {
  return (
    <ul className="understood" aria-label="Se busca">
      {queryParts(query).map((part) => (
        <li key={part.key}>
          <button type="button" aria-label={`${part.text}: quitar`} onClick={() => onChange(withoutPart(query, part.key))}>{part.text}<X size={13} aria-hidden /></button>
        </li>
      ))}
      <li><button type="button" className="understood-clear" onClick={() => onChange(null)}>Ver los temas</button></li>
    </ul>
  );
}

const SORTS: ReadonlyArray<{ id: MuseumSort; label: string }> = [{ id: 'relevance', label: 'Relevancia' }, { id: 'year-asc', label: 'Año' }, { id: 'country', label: 'País' }];

/** Un museo que se abre con un disco ya montado. Tocar otro lo pone en su lugar. */
export function Archaeology({ label: firstLabel, countryCode }: { label?: string; countryCode?: string }) {
  const [asked, setAsked] = useKept<Asked>('archaeology:asked', () => (firstLabel ? { kind: 'label', name: firstLabel, page: 1 }
    : countryCode ? { kind: 'search', query: { countries: [countryCode], words: '' }, page: 1 }
    : { kind: 'room', id: roomOfDay().id, page: 1 }));
  const [turn, setTurn] = useKept('archaeology:turn', 0);
  const key = `${JSON.stringify(asked)}${turn}`;
  const [result, setResult] = useKept<{ key: string; items: ArchaeologyItem[] } | null>('archaeology:result', null);
  const found = result?.key === key ? result.items : null;
  const [failed, setFailed] = useState<string | null>(null);
  const [picked, setPicked] = useKept<string | null>('archaeology:picked', null);
  const [text, setText] = useKept('archaeology:text', '');
  const [sort, setSort] = useKept<MuseumSort>('archaeology:sort', 'relevance');
  const [sounding, setSounding] = useKept('archaeology:sounding', false);
  const top = useRef<HTMLDivElement>(null);
  const going = useGoing();
  const mobile = useIsMobile();
  const hasPlayer = useHasPlayer();
  // Entrar con música ya sonando no mueve nada: solo sube si el reproductor aparece estando aquí.
  const [cameQuiet] = useState(!hasPlayer);
  const inPlace = useUi((s) => Boolean(s.mapCountry || s.mapContinent));

  const ask = (next: Asked) => {
    setPicked(null);
    setFailed(null);
    if (next.kind !== 'search') setText('');
    setAsked(next);
  };
  const search = (query: MuseumQuery) => ask({ kind: 'search', query, page: 1 });
  const again = () => {
    setFailed(null);
    setTurn((n) => n + 1);
  };

  useEffect(() => {
    // También si ya se tiene: lo que venga en camino de otro pedido no debe reemplazarlo.
    latest = key;
    // Volver al museo no repite la búsqueda.
    if (found) return;
    // Aunque se haya salido del modo, lo que llegue se guarda para la vuelta.
    load(asked).then((items) => latest === key && setResult({ key, items }), () => latest === key && setFailed(key));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` resume lo pedido.
  }, [key]);

  const tap = useUi((s) => s.labTap);
  const [tapped, setTapped] = useKept('archaeology:tap', '');
  useEffect(() => {
    if (!tap || tapped === `${tap.turn}:${tap.code}`) return;
    setTapped(`${tap.turn}:${tap.code}`);
    search({ countries: [tap.code], words: '' });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- solo contesta a un toque nuevo.
  }, [tap]);

  const failure = failed === key && !found;
  const [heard, silent] = useMemo(() => {
    const list = found ?? [];
    return [list.filter((i) => i.playable), list.filter((i) => !i.playable)];
  }, [found]);
  const shown = [...heard, ...silent];
  const piece = shown.find((i) => i.id === picked) ?? shown[0];

  const room = asked.kind === 'room' ? roomById(asked.id) : undefined;
  const label = asked.kind === 'label' ? findArchivalLabel(asked.name) : undefined;
  const places = asked.kind === 'search' ? asked.query.countries : [];
  // Un sello de rescate edita lejos de donde nació la música: ese país no mueve el globo.
  const look = (piece?.editedThere && asked.kind === 'label' ? undefined : piece?.countryCode) ?? room?.code ?? label?.countryCode ?? places[0] ?? '';
  useEffect(() => {
    const codes = [...new Set(shown.flatMap((i) => (i.editedThere && asked.kind === 'label' ? [] : i.countryCode ?? [])))];
    useUi.getState().setLabMap({ codes: codes.length ? codes : look ? [look] : undefined, look: look || undefined });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` sale de `found`.
  }, [found, look]);

  const about = room?.about ?? label?.focus;
  const name = room?.name ?? (asked.kind === 'label' ? asked.name : asked.kind === 'rare' ? 'Ediciones raras' : 'Lo encontrado');
  const more = asked.kind !== 'label' && found && <IconButton label="Sacar otros discos" className="-mt-2 shrink-0" onClick={() => (asked.kind === 'rare' ? again() : ask({ ...asked, page: (asked.page % PAGES) + 1 }))}><RotateCw size={16} /></IconButton>;

  const mount = (item: ArchaeologyItem) => {
    setPicked(item.id);
    top.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const row = (item: ArchaeologyItem) => (
    <LabRow key={item.id} open={item.id === piece?.id} onOpen={() => mount(item)} openLabel={`Montar ${item.title}`}
      art={<ItemArt item={item} />}
      name={item.title} detail={item.editedThere && sort === 'country' && item.countryCode ? `${item.artist}, editado allí` : item.artist} aside={item.year}>
      {item.playable && <Mark going={going(item)} on={Boolean(going(item))} label={`${going(item) ? 'Pausar' : 'Escuchar'} ${item.title}`} onClick={() => { setPicked(item.id); play(item, heard); }} />}
    </LabRow>
  );
  const list = (groups: ItemGroup[], most: number) => groups.map((group) => (
    <div key={group.name}>
      {group.name && <h3 className="group-head">{group.code && <Flag code={group.code} height={12} />}{group.name}</h3>}
      <ul>{group.items.slice(0, most).map(row)}</ul>
    </div>
  ));
  const byYear = sort === 'year-asc' || sort === 'year-desc';
  const paper = sounding ? [] : silent;

  const understood = asked.kind === 'search' && <Understood query={readAs(asked.query, found)} onChange={(next) => (next ? search(next) : ask({ kind: 'room', id: roomOfDay().id, page: 1 }))} />;
  const sorts = (
    <div role="group" aria-label="Ordenar" className="segments">
      {SORTS.map((s) => {
        const on = s.id === 'year-asc' ? byYear : sort === s.id;
        return (
          <button key={s.id} type="button" aria-pressed={on} onClick={() => setSort(s.id === 'year-asc' && sort === 'year-asc' ? 'year-desc' : s.id)}>
            {s.label}
            {s.id === 'year-asc' && byYear && (sort === 'year-asc' ? <ArrowUp size={13} aria-label="de antiguo a nuevo" className="ml-1 inline" /> : <ArrowDown size={13} aria-label="de nuevo a antiguo" className="ml-1 inline" />)}
          </button>
        );
      })}
    </div>
  );
  const onlyHeard = silent.length > 0 && <span className="flex items-center gap-3 text-label text-ink-2">Solo suenan<Toggle label="Solo suenan" checked={sounding} onChange={setSounding} /></span>;
  const emptyNote = found && !found.length && <LabNote>{asked.kind === 'search' ? 'No hay discos en los que conste eso. Quita una parte de la búsqueda o prueba con un artista.' : 'No hay discos con eso. Prueba con otro tema.'}</LabNote>;
  const failNote = failure && <LabNote alert action="Reintentar" onAction={again}>Los archivos no respondieron. Puede ser tu conexión o que estén saturados.</LabNote>;

  if (!mobile) {
    // Con «Solo suenan», lo montado no puede ser algo que ya no está en la estantería.
    const mountedPiece = sounding && piece && !piece.playable ? heard[0] ?? piece : piece;
    const groups = [...arrange(heard, sort), ...arrange(paper, sort).map((g) => ({ ...g, paper: true }))]
      // `arrange` devuelve un grupo aunque no haya nada.
      .filter((g) => g.items.length);
    const count = heard.length + paper.length;
    return (
      <div className="room" data-quiet={!hasPlayer || undefined} data-lift={(cameQuiet && hasPlayer) || undefined}>
        <header className="room-head">
          <div className="room-bar">
            <IconButton label={inPlace ? 'Volver al lugar' : 'Volver al atlas'} onClick={() => useUi.getState().closeLab()}><ArrowLeft size={18} aria-hidden /></IconButton>
            <h1 style={nameWidth(NAME)} className="headline text-title text-ink">{NAME}</h1>
            <SearchField text={text} onText={setText} onSearch={(value) => search(readMuseumQuery(value))} />
          </div>
          {understood || <Suggestions asked={asked} onAsk={ask} />}
          <p className="room-about">{about ?? 'Discos que casi nadie volvió a prensar, enteros y con su ruido.'}{label && <span className="num text-ink-3"> {label.yearsLabel.replace('–presente', ' hasta hoy')}</span>}</p>
        </header>

        <div className="room-stage">
          <div ref={top} data-scroll tabIndex={0} role="region" aria-label="Disco montado" className="room-scroll">
            {!found && !failure && <RoomWait />}
            {(failure || (found && !found.length)) && <div className="room-note">{failNote}{emptyNote}</div>}
            {mountedPiece && <Piece key={mountedPiece.id} item={mountedPiece} room={heard} />}
          </div>
        </div>

        {(!found || found.length > 0) && !failure && (
          <section aria-label="Estantería" className="room-shelf">
            <div className="room-shelf-head">
              <h2 role="status" className="mr-auto min-w-0 text-label text-ink-2">
                Estantería · {name}{found && <span className="num text-ink-3"> · {count} {count === 1 ? 'disco' : 'discos'}</span>}
              </h2>
              {found && found.length > 1 && sorts}
              {onlyHeard}
              {asked.kind !== 'label' && found && <IconButton label="Sacar otros discos" onClick={() => (asked.kind === 'rare' ? again() : ask({ ...asked, page: (asked.page % PAGES) + 1 }))}><RotateCw size={16} aria-hidden /></IconButton>}
            </div>
            {found ? (
              <Shelf groups={groups} mounted={mountedPiece?.id} onMount={(item) => { setPicked(item.id); top.current?.scrollTo({ top: 0 }); }} onPlay={(item) => { setPicked(item.id); play(item, heard); }} />
            ) : (
              <div aria-hidden className="shelf lab-ghost">{Array.from({ length: 8 }, (_, i) => <span key={i} className="shelf-ghost"><span className="shelf-art bg-sunken" /></span>)}</div>
            )}
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="pb-4">
      <LabHead title={NAME} lead="Discos que casi nadie volvió a prensar, enteros y con su ruido." />
      <SearchField text={text} onText={setText} onSearch={(value) => search(readMuseumQuery(value))} />
      {understood || <Suggestions asked={asked} onAsk={ask} />}

      <div ref={top} className="scroll-mt-6">
        {about ? (
          // La sala ya está marcada arriba: aquí se cuenta qué es, sin repetir su nombre a la vista.
          <div className="mt-4 flex items-start justify-between gap-3">
            <h2 className="sr-only">{name}</h2>
            <p className="max-w-[52ch] text-label text-ink-2">{about}{label && <span className="num text-ink-3"> {label.yearsLabel.replace('–presente', ' hasta hoy')}</span>}</p>
            {more}
          </div>
        ) : <div className="mt-4 flex min-h-9 items-center justify-between gap-3">
          <h2 role="status" className="text-label text-ink-2">{name}{found && <span className="num text-ink-3">, {found.length} {found.length === 1 ? 'disco' : 'discos'}</span>}</h2>
          {more}
        </div>}
        {piece && <Exhibit key={piece.id} item={piece} room={heard} />}
      </div>

      {!found && !failure && <LabWait label="Sacando los discos" />}
      {failNote}
      {emptyNote}
      {shown.length > 1 && (
        <div className="shelf-tools">
          {sorts}
          {onlyHeard}
        </div>
      )}
      {heard.length > 1 && <div className="mt-3">{list(arrange(heard, sort), 60)}</div>}
      {paper.length > 0 && (heard.length > 0 || paper.length > 1) && <>
        <LabTitle>Solo en papel</LabTitle>
        <p className="mb-2 max-w-[52ch] text-label text-ink-2">Constan en los catálogos, pero no encontramos una grabación en línea.</p>
        {list(arrange(paper, sort), 16)}
      </>}
    </div>
  );
}
