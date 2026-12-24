import type { MusicBrainzQuery } from './bridge';
import type { ArtistIdentity, ArtistLookup } from './types';
import { artistLookupKey, artistQueryName } from './musicbrainz';
import { genreFamily, genreId, genreLabel } from './genreTree';
import { regionById } from './regions';
import { normalize } from './text';
import { COUNTRY_ITEMS, ITEM_COUNTRIES } from './wikidataCountries';

/** Busca en el índice de Wikidata y consulta únicamente las propiedades musicales de los QID hallados. */
type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  headers?: Pick<Headers, 'get'>;
  json(): Promise<unknown>;
}>;

const API = 'https://www.wikidata.org/w/api.php';
const QUERY = 'https://query.wikidata.org/sparql';
const QID = /^Q[1-9]\d*$/;
const CHANNEL = /^UC[\w-]{22}$/;
const MAX_ACTIVE = 2;
const MIN_INTERVAL_MS = 400;
const REQUEST_MS = 4500;
const LOOKUP_MS = 12_000;
const MAX_FACTS = 2000;
const ARTISTS = 'haswbstatement:P434|P1902|P1953|P2397|P31=Q215380|P106=Q177220|P106=Q639669|P106=Q36834';
const MUSIC_GENRES = 'haswbstatement:P31=Q188451|P279=Q188451';
/** Subgéneros por consulta: los más cercanos al género pedido. Más alargan la dirección sin aportar. */
const MAX_FAMILY = 60;
/** Fichas que se leen de más para poder elegir a quienes hacen sobre todo ese género. */
const MAX_CANDIDATES = 100;

interface Binding { value: string; 'xml:lang'?: string }
interface Fact {
  kind: string;
  value: string;
  lang?: string;
  label?: string;
  country?: string;
}

interface Profile {
  identity: ArtistIdentity;
  names: string[];
  genreIds: string[];
}

const key = (name: string) => normalize(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const itemId = (value?: string): string => {
  const id = value?.split('/').at(-1) ?? '';
  return QID.test(id) ? id : '';
};
const distinct = <T>(items: T[]) => [...new Set(items)];
const quoted = (name: string) => '"' + name.replace(/["\\\r\n]/g, ' ').trim().slice(0, 120) + '"';

function labels(facts: Fact[], kind: string): Fact[] {
  const rank = (lang?: string) => lang === 'en' ? 0 : lang === 'mul' ? 1 : lang === 'es' ? 2 : lang === 'pt' ? 3 : 4;
  return facts.filter((f) => f.kind === kind).sort((a, b) => rank(a.lang) - rank(b.lang));
}

function renderProfile(id: string, facts: Fact[]): Profile | null {
  const names = distinct([...labels(facts, 'label'), ...labels(facts, 'alias')].map((f) => f.value));
  const name = names[0];
  if (!name) return null;
  const of = (kind: string) => facts.filter((f) => f.kind === kind);
  const values = (kind: string) => distinct(of(kind).map((f) => f.value));
  const one = (items: string[]) => items.length === 1 ? items[0] : undefined;
  const human = of('type').some((f) => itemId(f.value) === 'Q5');
  const group = of('type').some((f) =>
    itemId(f.value) === 'Q215380' || /\b(?:musical (?:group|ensemble|duo)|music group|(?:rock|pop|punk|jazz|metal|blues) band|orchestra|choir|vocal group|string quartet)\b/i.test(f.label ?? ''));
  // Discogs también cataloga créditos de ilustración y diseño de portadas.
  const artistId = values('musicbrainz').length || values('spotify').length;
  const occupation = of('occupation').some((f) =>
    ['Q177220', 'Q639669', 'Q36834'].includes(itemId(f.value)) ||
    /\b(?:musician|singer|composer|rapper|guitarist|pianist|vocalist|disc jockey|instrumentalist|songwriter|bass(?:ist| player)|drummer)\b/i.test(f.label ?? ''));
  // Ni un disco con el mismo título ni una entidad cultural con un identificador erróneo son artistas.
  if (!(human ? artistId || occupation : group)) return null;
  const type = human ? 'Person' : 'Group';
  const places = of(human ? 'born' : 'formed');
  const codes = distinct([
    ...of('origin').map((f) => ITEM_COUNTRIES.get(itemId(f.value))),
    ...places.map((f) => ITEM_COUNTRIES.get(itemId(f.country)) ?? ITEM_COUNTRIES.get(itemId(f.value))),
  ].filter((c): c is string => Boolean(c)));
  // La ciudadanía orienta una búsqueda, pero no acredita el nacimiento ni la formación.
  const citizenships = distinct(of('citizenship').map((f) => ITEM_COUNTRIES.get(itemId(f.value))).filter((c): c is string => Boolean(c)));
  const genreIds = distinct(of('genre').map((f) => itemId(f.value)).filter(Boolean));
  const tags = distinct(of('genre').map((f) => f.label || genreLabel(itemId(f.value)) || '').filter(Boolean));
  const year = (kind: string) => one(distinct(values(kind).map((v) => v.match(/^\+?(\d{4})-/)?.[1] ?? '').filter(Boolean)));
  const identity: ArtistIdentity = {
    name,
    source: 'wikidata',
    wikidataId: id,
    musicBrainzId: one(values('musicbrainz')),
    youtubeIds: values('youtube').filter((v) => CHANNEL.test(v)),
    countryCode: one(codes),
    countryHint: codes.length ? undefined : one(citizenships),
    area: one(distinct(places.filter((f) => !ITEM_COUNTRIES.has(itemId(f.value))).map((f) => f.label ?? '').filter(Boolean))),
    type,
    begin: year(human ? 'birthDate' : 'formationDate'),
    end: year(human ? 'deathDate' : 'endDate'),
    tags,
    score: 100,
  };
  return { identity, names, genreIds };
}

/** Las únicas consultas SPARQL son lecturas acotadas por QID, sin recorrer el grafo completo. */
export function artistFactsQuery(ids: string[]): string {
  return `SELECT ?artist ?kind ?value ?label ?country WHERE {
  VALUES ?artist { ${distinct(ids.filter((id) => QID.test(id))).sort().map((id) => 'wd:' + id).join(' ')} }
  { ?artist rdfs:label ?value . BIND("label" AS ?kind) }
  UNION { ?artist skos:altLabel ?value . BIND("alias" AS ?kind) }
  UNION {
    VALUES (?prop ?kind) {
      (wdt:P31 "type") (wdt:P106 "occupation") (wdt:P136 "genre") (wdt:P495 "origin")
      (wdt:P27 "citizenship") (wdt:P19 "born") (wdt:P740 "formed") (wdt:P569 "birthDate")
      (wdt:P571 "formationDate") (wdt:P570 "deathDate") (wdt:P576 "endDate")
      (wdt:P434 "musicbrainz") (wdt:P2397 "youtube") (wdt:P1902 "spotify") (wdt:P1953 "discogs")
    }
    ?artist ?prop ?value .
    OPTIONAL { ?value rdfs:label ?en . FILTER(LANG(?en)="en") }
    OPTIONAL { ?value rdfs:label ?mul . FILTER(LANG(?mul)="mul") }
    BIND(COALESCE(?en, ?mul) AS ?label)
    OPTIONAL { ?value wdt:P17 ?country . FILTER(?kind IN ("born", "formed")) }
  }
}`;
}

/** Las propiedades de cada ficha, para leerlas del servicio de consultas o de las entidades completas. */
const PROPERTIES: Record<string, string> = {
  P31: 'type', P106: 'occupation', P136: 'genre', P495: 'origin', P27: 'citizenship', P19: 'born', P740: 'formed', P569: 'birthDate',
  P571: 'formationDate', P570: 'deathDate', P576: 'endDate', P434: 'musicbrainz', P2397: 'youtube', P1902: 'spotify', P1953: 'discogs',
};

interface Entity {
  id?: string;
  labels?: Record<string, { value: string }>;
  aliases?: Record<string, Array<{ value: string }>>;
  claims?: Record<string, Array<{ rank?: string; mainsnak?: { datavalue?: { value?: unknown } } }>>;
}

/** Una entidad completa, en la misma forma que devuelve el servicio de consultas. */
function entityFacts(entity: Entity, nameOf: (id: string) => string | undefined, countryOf: (id: string) => string | undefined): Fact[] {
  const facts: Fact[] = [];
  for (const [lang, label] of Object.entries(entity.labels ?? {})) facts.push({ kind: 'label', value: label.value, lang });
  for (const [lang, list] of Object.entries(entity.aliases ?? {})) for (const alias of list) facts.push({ kind: 'alias', value: alias.value, lang });
  for (const [property, kind] of Object.entries(PROPERTIES)) {
    const claims = (entity.claims?.[property] ?? []).filter((c) => c.rank !== 'deprecated');
    // Como hace el servicio de consultas: si hay valores preferentes, solo esos.
    const best = claims.some((c) => c.rank === 'preferred') ? claims.filter((c) => c.rank === 'preferred') : claims;
    for (const claim of best) {
      const value = claim.mainsnak?.datavalue?.value;
      if (typeof value === 'string') facts.push({ kind, value });
      else if (value && typeof value === 'object') {
        const { id, time } = value as { id?: string; time?: string };
        if (id) facts.push({ kind, value: id, label: nameOf(id), ...(kind === 'born' || kind === 'formed' ? { country: countryOf(id) } : {}) });
        else if (time) facts.push({ kind, value: time });
      }
    }
  }
  return facts;
}

export class WikidataClient {
  #active = 0;
  #waiters: Array<() => void> = [];
  #next = 0;
  /** Cada servicio se cae por su cuenta: que falle el de consultas no detiene la búsqueda. */
  #pausedUntil = new Map<string, number>();
  #pending = new Map<string, Promise<unknown>>();
  #facts = new Map<string, Fact[]>();
  #genres = new Map<string, string | null>();

  constructor(private readonly fetchFn: FetchLike, private readonly userAgent?: string) {}

  get retryAt(): number | undefined {
    return this.#pauseOf(API);
  }

  #pauseOf(service: string): number | undefined {
    const until = this.#pausedUntil.get(service) ?? 0;
    return until > Date.now() ? until : undefined;
  }

  #pause(service: string, ms: number): void {
    this.#pausedUntil.set(service, Math.max(this.#pausedUntil.get(service) ?? 0, Date.now() + ms));
  }

  /** Cuando pide unos segundos de pausa se esperan, si caben en el plazo: rendirse dejaba la lista entera sin comprobar. */
  async #ready(service: string, deadline: number): Promise<void> {
    const until = this.#pauseOf(service);
    if (until) {
      // El servicio de consultas tiene respaldo: no vale la pena esperarlo.
      if (service === QUERY || until + 1000 >= deadline) throw new Error('Wikidata está temporalmente ocupado.');
      await new Promise((resolve) => setTimeout(resolve, until - Date.now() + 50));
    }
    if (Date.now() >= deadline) throw new Error('Wikidata no respondió a tiempo.');
  }

  async #request(url: string, accept: string, deadline: number): Promise<unknown> {
    const service = url.startsWith(QUERY) ? QUERY : API;
    const existing = this.#pending.get(url);
    if (existing) return existing;
    const job = (async () => {
      await this.#ready(service, deadline);
      if (this.#active >= MAX_ACTIVE) await new Promise<void>((resolve) => this.#waiters.push(resolve));
      else this.#active++;
      try {
        return await this.#send(url, accept, service, deadline).catch((error) => {
          // Un único reintento, y solo si pidió una espera que cabe en el plazo.
          const until = this.#pauseOf(API);
          if (service !== API || !until || until + 1000 >= deadline) throw error;
          return this.#send(url, accept, service, deadline);
        });
      } finally {
        const waiter = this.#waiters.shift();
        if (waiter) waiter();
        else this.#active--;
      }
    })();
    this.#pending.set(url, job);
    try {
      return await job;
    } finally {
      this.#pending.delete(url);
    }
  }

  async #send(url: string, accept: string, service: string, deadline: number): Promise<unknown> {
    await this.#ready(service, deadline);
    const start = Math.max(this.#next, Date.now());
    if (start >= deadline) throw new Error('Wikidata no respondió a tiempo.');
    this.#next = start + MIN_INTERVAL_MS;
    if (start > Date.now()) await new Promise((resolve) => setTimeout(resolve, start - Date.now()));
    await this.#ready(service, deadline);
    const controller = new AbortController();
    const headers: Record<string, string> = { Accept: accept };
    if (this.userAgent) headers['User-Agent'] = this.userAgent;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Wikidata no respondió a tiempo.'));
        controller.abort();
      }, Math.min(REQUEST_MS, deadline - Date.now()));
    });
    try {
      const response = await Promise.race([this.fetchFn(url, { headers, signal: controller.signal }), timeout]);
      if (response.status === 429 || response.status >= 500) {
        const header = response.headers?.get('retry-after');
        const delay = header && /^\d+$/.test(header) ? Number(header) * 1000 : header ? Date.parse(header) - Date.now() : 0;
        this.#pause(service, Math.max(5000, Number.isFinite(delay) ? delay : 0));
      }
      if (!response.ok) throw new Error('Wikidata respondió HTTP ' + response.status);
      return await Promise.race([response.json(), timeout]);
    } catch (error) {
      if (controller.signal.aborted || error instanceof TypeError) {
        this.#pause(service, 5000);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async #search(search: string, limit: number, deadline: number, sort?: 'incoming_links_desc' | 'random'): Promise<{ ids: string[]; truncated: boolean }> {
    const params = new URLSearchParams({
      action: 'query', list: 'search', srnamespace: '0', srsearch: search,
      srlimit: String(limit), srprop: '', format: 'json', formatversion: '2', origin: '*',
      ...(sort ? { srsort: sort } : {}),
    });
    const data = await this.#request(API + '?' + params, 'application/json', deadline) as {
      query?: { search?: Array<{ title?: string }>; searchinfo?: { totalhits?: number } };
    };
    if (!Array.isArray(data.query?.search)) throw new Error('Wikidata no devolvió una búsqueda válida.');
    const ids = data.query.search.map((row) => row.title ?? '').filter((id) => QID.test(id));
    return { ids, truncated: (data.query.searchinfo?.totalhits ?? ids.length) > ids.length };
  }

  async #read(ids: string[], deadline: number): Promise<Map<string, Fact[]>> {
    const wanted = distinct(ids.filter((id) => QID.test(id)));
    const missing = wanted.filter((id) => !this.#facts.has(id));
    for (let i = 0; i < missing.length; i += 40) {
      const batch = missing.slice(i, i + 40);
      const found = await this.#queryFacts(batch, deadline).catch(() => this.#entityFacts(batch, deadline));
      for (const [id, facts] of found) this.#facts.set(id, facts);
    }
    const result = new Map<string, Fact[]>();
    for (const id of wanted) {
      const facts = this.#facts.get(id);
      if (facts) {
        result.set(id, facts);
        this.#facts.delete(id);
        this.#facts.set(id, facts);
      }
    }
    while (this.#facts.size > MAX_FACTS) this.#facts.delete(this.#facts.keys().next().value!);
    return result;
  }

  /** Las fichas del servicio de consultas: rápido y ligero, pero se cae a menudo. */
  async #queryFacts(batch: string[], deadline: number): Promise<Map<string, Fact[]>> {
    const params = new URLSearchParams({ query: artistFactsQuery(batch), format: 'json' });
    const data = await this.#request(QUERY + '?' + params, 'application/sparql-results+json', deadline) as {
      results?: { bindings?: Array<Record<string, Binding>> };
    };
    if (!Array.isArray(data.results?.bindings)) throw new Error('Wikidata no devolvió las fichas solicitadas.');
    const found = new Map(batch.map((id) => [id, [] as Fact[]]));
    for (const row of data.results.bindings) {
      const facts = found.get(itemId(row.artist?.value));
      if (facts && row.kind?.value && row.value?.value) facts.push({
        kind: row.kind.value, value: row.value.value, lang: row.value['xml:lang'],
        label: row.label?.value, country: row.country?.value,
      });
    }
    return found;
  }

  async #entities(ids: string[], props: string, deadline: number): Promise<Entity[]> {
    const params = new URLSearchParams({ action: 'wbgetentities', ids: ids.join('|'), props, languages: 'en|mul|es|pt', format: 'json', formatversion: '2', origin: '*' });
    const data = await this.#request(API + '?' + params, 'application/json', deadline) as { entities?: Record<string, Entity> };
    if (!data.entities || typeof data.entities !== 'object') throw new Error('Wikidata no devolvió las fichas solicitadas.');
    return Object.values(data.entities);
  }

  /** El respaldo: las entidades completas de la API principal. Pesa más, pero no depende del servicio de consultas. */
  async #entityFacts(batch: string[], deadline: number): Promise<Map<string, Fact[]>> {
    const entities = (await this.#entities(batch, 'labels|aliases|claims', deadline)).filter((e) => e.id);
    const refIdsOf = (list: Entity[], props: string[]) => distinct(list.flatMap((e) => props.flatMap((p) => (e.claims?.[p] ?? []).filter((c) => c.rank !== 'deprecated').map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id ?? '')))).filter((id) => QID.test(id) && id !== 'Q5');
    const refs = refIdsOf(entities, ['P31', 'P19', 'P740']);
    const names = new Map<string, string>();
    // Sin los nombres de las ciudades la ficha vale igual: solo se ve menos.
    for (const e of refs.length ? await this.#entities(refs.slice(0, 50), 'labels', deadline).catch(() => []) : []) {
      const label = (e.labels?.en ?? e.labels?.mul ?? e.labels?.es)?.value;
      if (e.id && label) names.set(e.id, label);
    }
    // Si una entidad no trae país de origen (P495), resolvemos P17 de sus ciudades (P19/P740) para no perder countryCode.
    const withoutOrigin = entities.filter((e) => !(e.claims?.P495 ?? []).some((c) => c.rank !== 'deprecated'));
    const placeIds = refIdsOf(withoutOrigin, ['P19', 'P740']).filter((id) => !ITEM_COUNTRIES.has(id));
    const countries = new Map<string, string>();
    for (const e of placeIds.length ? await this.#entities(placeIds.slice(0, 50), 'claims', deadline).catch(() => []) : []) {
      if (!e.id) continue;
      const claims = (e.claims?.P17 ?? []).filter((c) => c.rank !== 'deprecated');
      const best = claims.some((c) => c.rank === 'preferred') ? claims.filter((c) => c.rank === 'preferred') : claims;
      const countryIds = distinct(best.map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id ?? '').filter((id) => QID.test(id)));
      if (countryIds.length === 1) countries.set(e.id, countryIds[0]);
    }
    return new Map(entities.map((e) => [e.id!, entityFacts(e, (id) => names.get(id) ?? genreLabel(id), (id) => countries.get(id))]));
  }

  async #genre(tag: string, deadline: number): Promise<string | null> {
    const name = key(tag);
    if (!name) return null;
    const local = genreId(tag);
    if (local) return local;
    if (this.#genres.has(name)) return this.#genres.get(name)!;
    const { ids } = await this.#search('inlabel:' + quoted(tag) + ' ' + MUSIC_GENRES, 12, deadline);
    const facts = await this.#read(ids, deadline);
    const match = ids.find((id) => (facts.get(id) ?? []).some((f) => (f.kind === 'label' || f.kind === 'alias') && key(f.value) === name));
    this.#genres.set(name, match ?? null);
    return match ?? null;
  }

  async artists(query: MusicBrainzQuery): Promise<ArtistIdentity[]> {
    const deadline = Date.now() + LOOKUP_MS;
    const country = query.countryCode?.toUpperCase();
    const countries = country ? COUNTRY_ITEMS[country] ?? [] : [];
    if (country && !countries.length) return [];
    const terms = distinct((query.tags ?? []).filter((tag) => key(tag))).slice(0, 3);
    const resolved = await Promise.all(terms.map((tag) => this.#genre(tag, deadline)));
    const roots = distinct(resolved.filter((id): id is string => Boolean(id)));
    if ((terms.length && !roots.length) || (!country && !roots.length)) return [];
    const families = roots.map((id) => new Set(genreFamily(id)));
    const inGenre = (id: string) => families.some((family) => family.has(id));
    const wanted = distinct(roots.flatMap((id) => genreFamily(id, Math.ceil(MAX_FAMILY / roots.length))));
    const limit = Math.max(1, Math.min(query.limit ?? 50, 60));
    const region = regionById(query.region);
    const places = region ? region.items.flatMap((id) => ['P740=' + id, 'P19=' + id]) : countries.flatMap((id) => ['P495=' + id, 'P27=' + id]);
    const filters = [
      ARTISTS,
      places.length ? 'haswbstatement:' + places.join('|') : '',
      wanted.length ? 'haswbstatement:' + wanted.map((id) => 'P136=' + id).join('|') : '',
      query.groupsOnly ? '-haswbstatement:P31=Q5' : '',
    ].filter(Boolean);
    // Los más citados primero; si se buscan rarezas, al azar: entre cientos, casi todos lo son.
    const { ids } = await this.#search(filters.join(' '), Math.min(MAX_CANDIDATES, Math.ceil(limit * 1.6)), deadline, query.fame === 'low' ? 'random' : 'incoming_links_desc');
    const facts = await this.#read(ids, deadline);
    const found = ids.flatMap((id) => {
      const profile = renderProfile(id, facts.get(id) ?? []);
      if (!profile) return [];
      const a = profile.identity;
      if (query.groupsOnly && a.type !== 'Group') return [];
      if (country && (a.countryCode ?? a.countryHint) !== country) return [];
      const own = profile.genreIds.filter(inGenre).length;
      if (roots.length && !own) return [];
      const begin = Number(a.begin);
      if (query.beginFrom && (a.type !== 'Group' || !begin || begin < query.beginFrom)) return [];
      if (query.beginTo && begin && begin > query.beginTo) return [];
      // El árbol sabe que «Oi!» o «ethio-jazz» son subgéneros de lo pedido, aunque su nombre no lo diga.
      const root = terms[0]?.toLowerCase();
      const tags = root && !a.tags.some((tag) => key(tag).includes(key(root))) ? [...a.tags, root] : a.tags;
      return [{ artist: { ...a, tags }, focus: roots.length ? own / profile.genreIds.length : 1 }];
    });
    // Una cantante pop con un disco de rap no va delante de quien solo hace rap, por famosa que sea.
    const tier = (focus: number) => (focus >= 0.6 ? 0 : focus >= 0.34 ? 1 : 2);
    return found.sort((x, y) => tier(x.focus) - tier(y.focus)).slice(0, limit).map((row) => row.artist);
  }

  /** Una búsqueda de varios nombres y una lectura por lote; los QID conocidos saltan la búsqueda. */
  async identify(requests: ArtistLookup[]): Promise<Record<string, ArtistIdentity[]>> {
    const deadline = Date.now() + LOOKUP_MS;
    const wanted = requests.filter((r) => typeof r.name === 'string' && artistLookupKey(r.name)).slice(0, 20);
    const direct = wanted.filter((r) => r.wikidataId && QID.test(r.wikidataId));
    const byName = wanted.filter((r) => !direct.includes(r));
    const names = distinct(byName.flatMap((r) => [r.name.replace(/\s*-\s*topic$/i, '').trim(), artistQueryName(r.name)]).filter(Boolean));
    const search = names.length
      ? await this.#search('(' + names.map(quoted).join(' OR ') + ') ' + ARTISTS, 50, deadline)
      : { ids: [], truncated: false };
    let facts = await this.#read([...direct.map((r) => r.wikidataId!), ...search.ids], deadline);
    const profiles = () => [...facts].flatMap(([id, rows]) => {
      const profile = renderProfile(id, rows);
      return profile ? [profile] : [];
    });
    let available = profiles();
    const matches = (r: ArtistLookup): Profile[] => {
      const expected = key(r.name);
      const primary = key(artistQueryName(r.name));
      const all = available;
      if (r.wikidataId && QID.test(r.wikidataId)) return all.filter((p) => p.identity.wikidataId === r.wikidataId);
      if (r.youtubeId && CHANNEL.test(r.youtubeId)) {
        const linked = all.filter((p) => p.identity.youtubeIds?.includes(r.youtubeId!));
        if (linked.length) return linked;
      }
      const exact = all.filter((p) => p.names.some((n) => key(n) === expected));
      return exact.length ? exact : all.filter((p) => p.names.some((n) => key(n) === primary));
    };
    // Si el nombre no resuelve el homónimo, buscar el ID del canal es más preciso que elegirse un país.
    const channels = distinct(byName.filter((r) => r.youtubeId && CHANNEL.test(r.youtubeId) && matches(r).length !== 1).map((r) => r.youtubeId!));
    if (channels.length) {
      const linked = await this.#search('haswbstatement:' + channels.map((id) => 'P2397=' + id).join('|'), 40, deadline).catch(() => null);
      if (linked) {
        const rows = await this.#read(linked.ids, deadline).catch(() => new Map<string, Fact[]>());
        facts = new Map([...facts, ...rows]);
        available = profiles();
      }
    }
    const unresolved = byName.filter((r) => !matches(r).length);
    const checked = new Set<string>();
    // Los nombres muy comunes pueden quedar fuera de un lote lleno. Unas pocas búsquedas exactas
    // recuperan esos casos sin convertir la identificación en una petición por canción.
    for (const r of unresolved.slice(0, 3)) {
      try {
        const result = await this.#search('inlabel:' + quoted(artistQueryName(r.name)) + ' ' + ARTISTS, 12, deadline);
        const rows = await this.#read(result.ids, deadline);
        facts = new Map([...facts, ...rows]);
        available = profiles();
        if (!result.truncated) checked.add(artistLookupKey(r.name));
      } catch {
        break;
      }
    }
    const out: Record<string, ArtistIdentity[]> = {};
    for (const r of wanted) {
      const name = artistLookupKey(r.name);
      const list = matches(r);
      if (list.length || checked.has(name) || direct.includes(r)) out[name] = list.map((p) => p.identity);
      // Ausente quiere decir que no se pudo completar la comprobación, no que no exista el artista.
    }
    return out;
  }
}
