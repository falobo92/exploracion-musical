import { normalize } from './text';

export interface WikiSceneOptions {
  countryCode: string;
  genre: string;
  formedFrom?: number;
  formedTo?: number;
}

export interface WikiSceneArtist {
  name: string;
  title: string;
  url: string;
  lang: 'es' | 'en' | 'pt';
  formed?: number;
  city?: string;
  /** Entidad enlazada por la propia página de Wikipedia. */
  wikidataId?: string;
}

type Lang = WikiSceneArtist['lang'];
type TranslatedLang = Exclude<Lang, 'pt'>;
type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;

const COUNTRIES: Record<string, Record<TranslatedLang, string>> = {
  CL: { es: 'de Chile', en: 'Chilean' },
  AR: { es: 'de Argentina', en: 'Argentine' },
  MX: { es: 'de México', en: 'Mexican' },
  CO: { es: 'de Colombia', en: 'Colombian' },
  PE: { es: 'de Perú', en: 'Peruvian' },
  BR: { es: 'de Brasil', en: 'Brazilian' },
  ES: { es: 'de España', en: 'Spanish' },
  US: { es: 'de Estados Unidos', en: 'American' },
  GB: { es: 'del Reino Unido', en: 'British' },
};

const GENRES: Record<string, Record<TranslatedLang, string>> = {
  rock: { es: 'rock', en: 'rock music groups' },
  'indie rock': { es: 'indie rock', en: 'indie rock groups' },
  pop: { es: 'pop', en: 'pop music groups' },
  punk: { es: 'punk rock', en: 'punk rock groups' },
  metal: { es: 'heavy metal', en: 'heavy metal musical groups' },
  'rock alternativo': { es: 'rock alternativo', en: 'alternative rock groups' },
  electronica: { es: 'música electrónica', en: 'electronic music groups' },
  'hip hop': { es: 'hip hop', en: 'hip hop groups' },
};

const GENRE_KEYS: Record<string, string> = {
  indie: 'indie rock',
  'punk rock': 'punk',
  'heavy metal': 'metal',
  'alternative rock': 'rock alternativo',
  electronic: 'electronica',
  'electronic music': 'electronica',
  'musica electronica': 'electronica',
  rap: 'hip hop',
  'hip-hop': 'hip hop',
  tropicalismo: 'tropicalia',
};

interface CategoryRoot {
  lang: Lang;
  title: string;
  /** Si está definido, solo se recorren estas subcategorías de artistas. */
  children?: string[];
}

// La categoría general de Tropicália incluye libros, películas y discos. Estas categorías
// contienen músicos y grupos del movimiento, incluidos los proyectos brasileños más recientes.
const SCENE_ROOTS: Record<string, CategoryRoot[]> = {
  'BR:tropicalia': [
    { lang: 'pt', title: 'Categoria:Bandas de tropicalismo', children: [] },
    { lang: 'en', title: 'Category:Tropicalia musicians', children: ['Category:Tropicalia guitarists', 'Category:Tropicalia singers'] },
  ],
};

interface CategoryMember {
  ns: number;
  title: string;
}

interface CategoryPage {
  title: string;
  categories?: Array<{ title: string }>;
  pageprops?: { wikibase_item?: string };
}

interface WikiResponse {
  query?: { categorymembers?: CategoryMember[]; pages?: CategoryPage[] };
  continue?: Record<string, string>;
}

const REQUESTS_PER_LANG = 4;
const TIMEOUT_MS = 3000;
const BATCH_SIZE = 50;

function sceneCategory(country: Record<TranslatedLang, string>, genre: Record<TranslatedLang, string>, lang: TranslatedLang): string {
  return lang === 'es' ? `Categoría:Grupos de ${genre.es} ${country.es}` : `Category:${country.en} ${genre.en}`;
}

function formationCategory(lang: Lang, year: number): string {
  if (lang === 'pt') return `Categoria:Bandas formadas em ${year}`;
  return lang === 'es' ? `Categoría:Grupos de música formados en ${year}` : `Category:Musical groups established in ${year}`;
}

function formationYear(page: CategoryPage, lang: Lang): number | undefined {
  const pattern = lang === 'pt'
    ? /^Categoria:Bandas formadas em (\d{4})$/
    : lang === 'es' ? /^Categoría:Grupos de música formados en (\d{4})$/ : /^Category:Musical groups established in (\d{4})$/;
  const years = (page.categories ?? [])
    .map((category) => Number(pattern.exec(category.title)?.[1]))
    .filter(Number.isFinite);
  return years.length ? Math.min(...years) : undefined;
}

/**
 * Artistas de las categorías musicales de Wikipedia. Se conserva lo encontrado
 * aunque falte tiempo para consultar todas las fechas o falle uno de los idiomas.
 */
export async function wikiScene(fetchFn: FetchLike, options: WikiSceneOptions, userAgent?: string): Promise<WikiSceneArtist[]> {
  if (typeof options?.countryCode !== 'string' || typeof options.genre !== 'string') return [];
  const countryCode = options.countryCode.trim().toUpperCase();
  const genreKey = normalize(options.genre);
  const key = Object.hasOwn(GENRE_KEYS, genreKey) ? GENRE_KEYS[genreKey] : genreKey;
  const country = Object.hasOwn(COUNTRIES, countryCode) ? COUNTRIES[countryCode] : undefined;
  const genre = Object.hasOwn(GENRES, key) ? GENRES[key] : undefined;
  const roots = SCENE_ROOTS[`${countryCode}:${key}`] ?? (country && genre
    ? (['es', 'en'] as const).map((lang): CategoryRoot => ({ lang, title: sceneCategory(country, genre, lang) }))
    : []);
  if (!roots.length) return [];
  const { formedFrom, formedTo } = options;
  if ((formedFrom !== undefined && !Number.isInteger(formedFrom))
    || (formedTo !== undefined && !Number.isInteger(formedTo))
    || (formedFrom !== undefined && formedTo !== undefined && formedFrom > formedTo)) return [];
  const headers: Record<string, string> = userAgent ? { 'User-Agent': userAgent, 'Api-User-Agent': userAgent } : {};
  const controller = new AbortController();
  const artists: Record<Lang, Map<string, WikiSceneArtist>> = { es: new Map(), en: new Map(), pt: new Map() };

  const collect = async ({ lang, title: root, children: allowedChildren }: CategoryRoot) => {
    const base = `https://${lang}.wikipedia.org`;
    let remaining = REQUESTS_PER_LANG;
    const request = async (extra: Record<string, string>): Promise<WikiResponse> => {
      if (!remaining || controller.signal.aborted) return {};
      remaining--;
      const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...extra });
      try {
        const response = await fetchFn(`${base}/w/api.php?${params}`, { headers, signal: controller.signal });
        if (!response.ok) return {};
        const data = (await response.json()) as WikiResponse;
        return controller.signal.aborted ? {} : data ?? {};
      } catch {
        return {};
      }
    };

    const subcategories = new Set<string>();
    const titles = new Set<string>();
    const addMembers = (members: CategoryMember[], children: boolean) => {
      for (const { ns, title } of members) {
        if (typeof title !== 'string') continue;
        if (ns === 14 && children && title !== root && (!allowedChildren || allowedChildren.includes(title))) subcategories.add(title);
        if (ns !== 0) continue;
        const name = title.replace(/\s*\([^)]*\)$/, '').trim();
        if (!name || artists[lang].has(title)) continue;
        artists[lang].set(title, { name, title, url: `${base}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`, lang });
        titles.add(title);
      }
    };
    const membersOf = (category: string, children: boolean, continuation?: Record<string, string>) =>
      request({
        list: 'categorymembers',
        cmtitle: category,
        cmtype: children ? 'page|subcat' : 'page',
        cmlimit: 'max',
        cmsort: 'timestamp',
        cmdir: 'desc',
        ...continuation,
      });

    const first = await membersOf(root, true);
    addMembers(first.query?.categorymembers ?? [], true);
    // El indie rock es parte de la escena de rock, incluso si su categoría no está enlazada directamente.
    const indie = country && genre === GENRES.rock && lang !== 'pt' ? sceneCategory(country, GENRES['indie rock'], lang) : undefined;
    if (indie) subcategories.add(indie);
    const childTitles = [...subcategories].sort((a, b) => Number(b === indie) - Number(a === indie));
    const rootTitles = new Set(titles);
    for (const child of childTitles) {
      // Se reserva al menos una petición para fechar los artículos.
      if (remaining <= (titles.size > BATCH_SIZE ? 2 : 1) || controller.signal.aborted) break;
      const response = await membersOf(child, false);
      addMembers(response.query?.categorymembers ?? [], false);
    }
    if (first.continue && remaining > 1 && !controller.signal.aborted) {
      const response = await membersOf(root, true, first.continue);
      addMembers(response.query?.categorymembers ?? [], false);
    }

    // Primero las subcategorías (p. ej. indie rock) y después la categoría general.
    const pending = [...titles].sort((a, b) => Number(rootTitles.has(a)) - Number(rootTitles.has(b)));
    const unknown: string[] = [];
    const currentYear = new Date().getFullYear();
    const earliest = currentYear - 49;
    // clcategories admite 50 valores. Para períodos más antiguos, se leen todas las categorías.
    const focused = (formedFrom !== undefined || formedTo !== undefined)
      && (formedFrom ?? formedTo ?? earliest) >= earliest;
    const filter = focused
      ? Array.from({ length: 50 }, (_, i) => formationCategory(lang, earliest + i)).join('|')
      : undefined;
    const dates = async (batch: string[], clcategories?: string) => {
      const data = await request({
        prop: 'categories|pageprops',
        ppprop: 'wikibase_item',
        titles: batch.join('|'),
        cllimit: 'max',
        ...(clcategories ? { clcategories } : {}),
      });
      for (const page of data.query?.pages ?? []) {
        const entry = artists[lang].get(page.title);
        const year = formationYear(page, lang);
        if (entry) {
          if (year !== undefined) entry.formed = year;
          const id = page.pageprops?.wikibase_item;
          if (id && /^Q[1-9]\d*$/.test(id)) entry.wikidataId = id;
        }
      }
    };
    while (pending.length && remaining && !controller.signal.aborted) {
      const batch = pending.splice(0, BATCH_SIZE);
      await dates(batch, filter);
      if (filter) unknown.push(...batch.filter((title) => artists[lang].get(title)?.formed === undefined));
    }
    // Si queda margen, comprueba también fechas anteriores a la ventana del filtro.
    while (unknown.length && remaining && !controller.signal.aborted) {
      await dates(unknown.splice(0, BATCH_SIZE));
    }
  };

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(roots.map(collect)),
      new Promise<void>((resolve) => {
        timeout = setTimeout(() => {
          controller.abort();
          resolve();
        }, TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }

  // Una ficha con año aporta más evidencia que otra ficha del mismo grupo sin fecha.
  const unique = new Map<string, WikiSceneArtist>();
  for (const artist of roots.flatMap(({ lang }) => [...artists[lang].values()])) {
    const key = normalize(artist.name);
    const previous = unique.get(key);
    if (!previous) unique.set(key, artist);
    else {
      const preferred = previous.formed === undefined && artist.formed !== undefined ? artist : previous;
      const id = previous.wikidataId && artist.wikidataId && previous.wikidataId !== artist.wikidataId
        ? undefined : previous.wikidataId ?? artist.wikidataId;
      unique.set(key, { ...preferred, ...(id ? { wikidataId: id } : { wikidataId: undefined }) });
    }
  }
  return [...unique.values()]
    .filter(({ formed }) => formed === undefined || ((formedFrom === undefined || formed >= formedFrom) && (formedTo === undefined || formed <= formedTo)))
    .sort((a, b) => Number(a.formed === undefined) - Number(b.formed === undefined));
}
