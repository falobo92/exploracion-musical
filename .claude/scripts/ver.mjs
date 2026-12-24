// Mira la interfaz de verdad: compila la web en una carpeta temporal, la abre en el Chromium de Electron con
// datos de prueba y guarda capturas. También pasa axe-core (WCAG 2.2 AA) y busca desbordes y errores de consola.
// No usa la red, ni cuentas, ni la carpeta `out/`.
//
//   node .claude/scripts/ver.mjs                                todas las escenas
//   node .claude/scripts/ver.mjs --escena movil-inicio          una o varias, separadas por comas
//   node .claude/scripts/ver.mjs --clic "Ajustes" --escena escritorio-inicio   pulsa antes de capturar (se repite)
//   node .claude/scripts/ver.mjs --tema light --salida <carpeta>
//   node .claude/scripts/ver.mjs --teclas Tab,Tab,Enter        pulsa teclas y dice dónde queda el foco en cada una
//   node .claude/scripts/ver.mjs --guardar-referencia           guarda estas capturas como referencia (fuera de git)
//   node .claude/scripts/ver.mjs --comparar                     dice cuánto cambió cada pantalla respecto de ella
//   node .claude/scripts/ver.mjs --relieve                      el globo con relieve (más lento)
//   node .claude/scripts/ver.mjs --web <carpeta>                usa una web ya compilada
//   node .claude/scripts/ver.mjs --lista                        nombres de las escenas
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const REFERENCE = join(root, '.claude/referencia-visual.local');
const insideElectron = Boolean(process.versions.electron);

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844, phone: true };
/** `results`: abre la búsqueda guardada de prueba antes de capturar. `clicks`: lo que pulsa después. `wait`: cuánto espera a que termine de dibujarse. */
const SCENES = {
  'escritorio-inicio': { ...DESKTOP },
  'escritorio-resultados': { ...DESKTOP, results: true },
  'escritorio-claro': { ...DESKTOP, results: true, theme: 'light' },
  'tableta-inicio': { width: 1024, height: 768 },
  'movil-inicio': { ...PHONE },
  'movil-inicio-angosto': { width: 320, height: 640, phone: true, heard: true },
  'escritorio-inicio-seguir': { ...DESKTOP, heard: true },
  'escritorio-inicio-bajo': { width: 1280, height: 700, heard: true, clicks: ['Escuchar Yekermo Sew, de Mulatu Astatke'] },
  'tableta-angosta': { width: 800, height: 900 },
  'movil-resultados': { ...PHONE, results: true },
  'movil-angosto': { width: 320, height: 640, phone: true, results: true },
  'escritorio-disco': { ...DESKTOP, clicks: ['Abrir el disco de Yekermo Sew'] },
  'escritorio-reproductor': { ...DESKTOP, clicks: ['Escuchar Yekermo Sew, de Mulatu Astatke', 'Ver el disco y su historia'] },
  'movil-reproductor': { ...PHONE, results: true, clicks: ['Escuchar Khala My Friend, de Amanaz', 'Abrir reproductor, Khala My Friend de Amanaz'] },
  'movil-lista': { ...PHONE, results: true, clicks: ['Ver lista'] },
  'escritorio-biblioteca': { ...DESKTOP, clicks: ['Biblioteca'] },
  'escritorio-mapa': { ...DESKTOP, clicks: ['Mi mapa'] },
  // «Locura» reparte por todo el mundo: es la lista que más países, idiomas y largos de nombre junta.
  'escritorio-locura': { ...DESKTOP, results: true, madness: true },
  'escritorio-ancho': { width: 1920, height: 1080, results: true, madness: true, clicks: ['Escuchar'] },
  'movil-locura': { ...PHONE, results: true, madness: true, clicks: ['Ver lista'] },
  'escritorio-ajustes': { ...DESKTOP, clicks: ['Ajustes'] },
  'escritorio-modos': { ...DESKTOP, clicks: ['Modos'] },
  'movil-buscar': { ...PHONE, clicks: ['Sonido, país o época'] },
  // Los modos, con las respuestas de prueba de `respond`: sin red no hay canciones de Apple, y eso también se ve.
  'escritorio-museo': { ...DESKTOP, clicks: ['Modos', 'Museo de vinilos'] },
  'escritorio-dial': { ...DESKTOP, clicks: ['Modos', 'Dial de época'] },
  'escritorio-radio': { ...DESKTOP, clicks: ['Modos', 'Radio del mundo'] },
  'escritorio-seis': { ...DESKTOP, clicks: ['Modos', 'Seis grados musicales'] },
  'escritorio-ciego': { ...DESKTOP, clicks: ['Modos', 'Ciego al mapa'] },
  'escritorio-lados': { ...DESKTOP, clicks: ['Modos', 'Lado A, lado B'] },
  'escritorio-sobremesa': { ...DESKTOP, clicks: ['Escuchar Yekermo Sew, de Mulatu Astatke', 'Modo sobremesa'] },
  'escritorio-sobremesa-compartir': { ...DESKTOP, clicks: ['Escuchar Yekermo Sew, de Mulatu Astatke', 'Modo sobremesa', 'Compartir'], wait: 6000 },
  'escritorio-sobremesa-claro': { width: 1280, height: 700, theme: 'light', clicks: ['Escuchar Yekermo Sew, de Mulatu Astatke', 'Modo sobremesa'], wait: 2500 },
  'escritorio-sobremesa-cenital': { ...DESKTOP, clicks: ['Escuchar Yekermo Sew, de Mulatu Astatke', 'Modo sobremesa', 'Cenital'], wait: 2500 },
  'tableta-reproductor': { width: 768, height: 900, clicks: ['Escuchar Yekermo Sew, de Mulatu Astatke'] },
  'tableta-museo': { width: 1024, height: 768, clicks: ['Modos', 'Museo de vinilos'] },
  'movil-museo': { ...PHONE, clicks: ['Sonido, país o época', 'Museo de vinilos'] },
  'movil-dial': { ...PHONE, clicks: ['Sonido, país o época', 'Dial de época'] },
  'movil-radio': { ...PHONE, clicks: ['Sonido, país o época', 'Radio del mundo'] },
  'movil-seis': { width: 320, height: 640, phone: true, clicks: ['Sonido, país o época', 'Seis grados musicales'] },
  // Compartir: `heard: 24` es un historial de tantos países, para que el pasaporte tenga qué sellar.
  'escritorio-compartir': { ...DESKTOP, results: true, clicks: ['Más opciones', 'Compartir'], wait: 6000 },
  'escritorio-pasaporte': { ...DESKTOP, heard: 24, clicks: ['Mi mapa', 'Mi pasaporte'], wait: 7000 },
  'escritorio-pasaporte-claro': { width: 1280, height: 700, theme: 'light', heard: 2, clicks: ['Mi mapa', 'Mi pasaporte'], wait: 7000 },
  'movil-compartir': { ...PHONE, results: true, clicks: ['Escuchar Khala My Friend, de Amanaz', 'Abrir reproductor, Khala My Friend de Amanaz', 'Compartir'], wait: 6000 },
  'movil-pasaporte': { ...PHONE, heard: 24, clicks: ['Sonido, país o época', 'Mi mapa', 'Mi pasaporte'], wait: 7000 },
  'movil-pasaporte-angosto': { width: 320, height: 640, phone: true, theme: 'light', heard: 24, clicks: ['Sonido, país o época', 'Mi mapa', 'Mi pasaporte'], wait: 7000 },
  'movil-compartir-angosto': { width: 320, height: 640, phone: true, results: true, clicks: ['Escuchar Khala My Friend, de Amanaz', 'Abrir reproductor, Khala My Friend de Amanaz', 'Compartir'], wait: 6000 },
};

function options(argv) {
  const read = { scenes: [], clicks: [] };
  for (let i = 0; i < argv.length; i++) {
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Falta el valor de ${argv[i - 1]}.`);
      return value;
    };
    if (argv[i] === '--escena') read.scenes.push(...next().split(','));
    else if (argv[i] === '--clic') read.clicks.push(next());
    else if (argv[i] === '--teclas') read.keys = next().split(',');
    else if (argv[i] === '--tema') read.theme = next();
    else if (argv[i] === '--salida') read.out = resolve(next());
    else if (argv[i] === '--web') read.web = resolve(next());
    else if (argv[i] === '--relieve') read.relief = true;
    else if (argv[i] === '--guardar-referencia') read.keep = true;
    else if (argv[i] === '--comparar') read.compare = true;
    else if (argv[i] === '--lista') read.list = true;
    else throw new Error(`No conozco la opción ${argv[i]}.`);
  }
  const unknown = read.scenes.filter((name) => !SCENES[name]);
  if (unknown.length) throw new Error(`No existe la escena ${unknown.join(', ')}. Hay: ${Object.keys(SCENES).join(', ')}.`);
  if (!read.scenes.length) read.scenes = Object.keys(SCENES);
  return read;
}

// ── Fuera de Electron: compilar y lanzarlo ────────────────────────────────────────────────────────────────────

/** Vite no deja compilar dos veces a la vez el mismo proyecto: si hay otra compilación en curso, se espera su turno. */
function compile(web) {
  const deadline = Date.now() + 25_000;
  for (;;) {
    const build = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'vite.web.config.ts', '--outDir', web, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, encoding: 'utf8', timeout: 60_000 });
    if (build.status === 0 || !/another Vite build process/.test(build.stderr) || Date.now() > deadline) return build;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
  }
}

function launch() {
  const read = options(process.argv.slice(2));
  if (read.list) return console.log(Object.keys(SCENES).join('\n')), 0;
  const work = mkdtempSync(join(tmpdir(), 'atlas-ver-'));
  const web = read.web ?? join(work, 'web');
  const out = read.out ?? join(work, 'capturas');
  mkdirSync(out, { recursive: true });
  if (read.keep) mkdirSync(REFERENCE, { recursive: true });
  try {
    if (!read.web) {
      const build = compile(web);
      if (build.status !== 0) {
        console.error(`La web no compila:\n${build.stdout}${build.stderr}`);
        return 1;
      }
    }
    const electron = createRequire(join(root, 'package.json'))('electron');
    const job = JSON.stringify({ ...read, out, web, profile: join(work, 'perfil') });
    const env = { ...process.env, ATLAS_VER: job };
    delete env.ELECTRON_RUN_AS_NODE;
    const run = spawnSync(electron, [import.meta.filename], { cwd: root, env, encoding: 'utf8', timeout: 75_000, killSignal: 'SIGKILL' });
    const report = join(out, 'informe.json');
    if (!existsSync(report)) {
      console.error(`Electron no terminó (${run.error?.message ?? `código ${run.status}`}):\n${(run.stderr ?? '').slice(-2000)}`);
      return 1;
    }
    return print(JSON.parse(readFileSync(report, 'utf8')), out);
  } finally {
    // Las capturas se conservan; la compilación y el perfil no.
    rmSync(join(work, 'web'), { recursive: true, force: true });
    rmSync(join(work, 'perfil'), { recursive: true, force: true });
  }
}

function print(results, out) {
  let failed = false;
  for (const r of results) {
    console.log(`\n${r.name} · ${r.width}×${r.height}${r.error ? ' · NO SE PUDO MIRAR' : ''}`);
    if (r.file) console.log(`  captura: ${r.file}`);
    if (r.error) console.log(`  ${r.error}`);
    if (r.overflow?.length) console.log(`  se sale de la pantalla: ${r.overflow.join(' | ')}`);
    for (const line of r.focus ?? []) console.log(`  ${line}`);
    if (r.small?.length) console.log(`  zona de toque chica: ${r.small.slice(0, 8).join(' | ')}${r.small.length > 8 ? ` y ${r.small.length - 8} más` : ''}`);
    if (r.changed === null) console.log('  sin referencia: guárdala con --guardar-referencia');
    else if (r.changed !== undefined) console.log(`  cambió el ${(r.changed * 100).toFixed(2)} % de la pantalla`);
    for (const line of r.console ?? []) console.log(`  consola: ${line}`);
    if (r.axe === null) console.log('  accesibilidad: SIN COMPROBAR (falta axe-core: npm ci --prefix .claude/tools --ignore-scripts)');
    else if (r.axe) {
      console.log(`  accesibilidad: ${r.axe.length ? `${r.axe.length} reglas incumplidas` : 'sin incumplimientos automáticos'}`);
      for (const v of r.axe) console.log(`    [${v.impact}] ${v.id} ×${v.count}: ${v.help}\n      ${v.sample}`);
    }
    if (r.error || r.overflow?.length || r.small?.length || r.console?.length || r.axe?.length || r.axe === null) failed = true;
  }
  console.log(`\nInforme: ${join(out, 'informe.json')}`);
  console.log('axe detecta solo una parte de WCAG: falta mirar las capturas y recorrer la pantalla con teclado.');
  return failed ? 2 : 0;
}

// ── Dentro de Electron: abrir cada escena ─────────────────────────────────────────────────────────────────────

/** Carátulas de prueba, distintas entre sí para que se note si una lista repite o recorta alguna. */
function cover(n) {
  const [ground, ink, spot] = [['#d8452b', '#f5e6c8', '#1c1b1a'], ['#12343b', '#e8b04a', '#f2efe6'], ['#efe7d6', '#1d4e89', '#d1495b'], ['#1b1b1d', '#e9e4d8', '#c9a227'], ['#7a9e7e', '#20322b', '#f4f1de'], ['#f2c14e', '#23201c', '#c8553d']][n % 6];
  const art = [
    `<circle cx="200" cy="210" r="118" fill="${ink}"/><circle cx="200" cy="210" r="42" fill="${spot}"/>`,
    `<path d="M0 290 L130 120 L230 240 L300 150 L400 290 V400 H0Z" fill="${ink}"/><circle cx="300" cy="86" r="34" fill="${spot}"/>`,
    `<rect x="48" y="48" width="150" height="304" fill="${ink}"/><rect x="212" y="48" width="140" height="146" fill="${spot}"/>`,
    `<g stroke="${ink}" stroke-width="18">${[60, 110, 160, 210, 260, 310].map((y) => `<path d="M40 ${y} H${360 - (y % 90)}"/>`).join('')}</g><circle cx="310" cy="320" r="44" fill="${spot}"/>`,
  ][Math.floor(n / 6 + n) % 4];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 400 400"><rect width="400" height="400" fill="${ground}"/>${art}</svg>`;
}

/** Corre en la página antes que la app: una búsqueda guardada y un reproductor simulado. */
function fixture(theme, globeStyle, madness, heard) {
  // El relieve no arranca sin tarjeta gráfica, y aquí se dibuja por programa: se le quita esa exigencia solo para mirarlo.
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
    return getContext.call(this, kind, attributes?.failIfMajorPerformanceCaveat ? { ...attributes, failIfMajorPerformanceCaveat: false } : attributes);
  };
  localStorage.setItem('atlas.settings.v3', JSON.stringify({ version: 5, state: { theme, globeStyle } }));
  const art = (n) => `${location.origin}/caratulas/${n}.svg`;
  const day = new Date();
  localStorage.setItem('atlas.finds', JSON.stringify({ version: 0, state: {
    day: `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`, shown: [],
    finds: [
      ['Yekermo Sew', 'Mulatu Astatke', 'ET', 'Addis Ababa', 'Ethio-jazz', 1972], ['Lizard', 'Los Destellos', 'PE', 'Lima', 'Cumbia psicodélica', 1971],
      ['Bir Yaz Gecesi', 'Moğollar', 'TR', 'Istanbul', 'Anadolu rock', 1970], ['Panis et Circenses', 'Os Mutantes', 'BR', 'São Paulo', 'Tropicália', 1968],
      ['Zombie', 'Fela Kuti', 'NG', 'Lagos', 'Afrobeat', 1976], ['Kaze wo Atsumete', 'Happy End', 'JP', 'Tokyo', 'Folk rock', 1971],
      ['Soul Sok Sêga', 'Ti L’Afrique', 'MU', '', 'Séga', 1975], ['Hammond en Percussie', 'Tielman Brothers', 'ID', 'Jakarta', 'Indorock', 1964],
      ['Chant du soir de la vallée haute', 'Ensemble Tcha Limberger', 'RO', 'Cluj-Napoca', 'Música de cuerda', 1979], ['Gana la calle', 'Los Jaivas', 'CL', 'Viña del Mar', 'Folk progresivo', 1973],
      ['Dub Fire', 'The Aggrovators', 'JM', 'Kingston', 'Dub', 1976],
    ].map(([title, artist, countryCode, city, style, year], i) => ({
      why: `${style} de ${year}, y casi nadie lo ha escuchado.`,
      track: { id: `yt:1000000000${i}`, videoId: `1000000000${i}`, kind: 'song', title, artist, countryCode, city: city || undefined, style, year: String(year), durationSec: 236, thumbnail: art(i + 4), origin: 'ytm-search', source: 'youtube' },
    })),
  } }));
  const results = ['Khala My Friend', 'Chifundo', 'Kumanda Kwa Bambo', 'Mpondolo de la noche larga en Lusaka (grabación original)'].map((title, i) => ({
    id: `yt:0000000000${i}`, videoId: `0000000000${i}`, kind: 'song', title,
    artist: ['Amanaz', 'WITCH', 'Ngozi Family', 'The Peace'][i],
    countryCode: 'ZM', year: '1975', durationSec: 202, thumbnail: art(i), countrySource: 'wikidata', origin: 'ytm-search', source: 'youtube',
  }));
  const note = {
    title: 'Zamrock de los 70', countries: ['ZM'], strictCountries: ['ZM'], chips: [], interpretation: '',
    storyStatus: 'done', story: 'Una escena local de rock con guitarras eléctricas y ritmos de Zambia.\n\nSus grupos compartieron una época y estilos diversos.',
    source: { kind: 'ai', label: 'Escrito por la IA de prueba' }, method: 'Selección local de prueba.',
  };
  const criteria = { count: 4, text: '', countryCode: 'ZM', scene: 'Zamrock', decade: '1970', popularity: 'any' };
  if (madness) {
    results.splice(0, results.length, ...[
      ['Chifundo', 'WITCH', 'ZM', 'Zamrock', 1973], ['Zhizdra', 'Huun-Huur-Tu', 'RU', 'Canto difónico', 1993], ['Kothbiro', 'Ayub Ogada', 'KE', 'Nyatiti', 1993], ['Đêm đông mở đường', 'Thanh Thúy', 'VN', 'Bolero vietnamita', 1968],
      ['Sinnerman', 'Hailu Mergia', 'ET', 'Ethio-jazz', 1977], ['Ya Rayah', 'Dahmane El Harrachi', 'DZ', 'Chaabi', 1973], ['Lizard', 'Los Destellos', 'PE', 'Cumbia psicodélica', 1971], ['Þorraþræll', 'Íslandica', 'IS', 'Rímur', 1990],
      ['Tezeta de la noche larga en la montaña (grabación original)', 'Yemane Barya', 'ER', 'Guayla', 1975], ['Bir Yaz Gecesi', 'Moğollar', 'TR', 'Anadolu rock', 1970], ['Kaze wo Atsumete', 'Happy End', 'JP', 'Folk rock', 1971], ['Soul Sok Sêga', 'Ti L’Afrique', 'MU', 'Séga', 1975],
    ].map(([title, artist, countryCode, style, year], i) => ({
      id: `yt:2000000000${i}`, videoId: `2000000000${i}`, kind: 'song', title, artist, countryCode, style, note: style, year: String(year), durationSec: 202, thumbnail: art(i + 4), ...(i % 5 === 3 ? { countryUnchecked: true } : { countrySource: 'wikidata' }), origin: 'ytm-search', source: 'youtube',
    })));
    Object.assign(note, { title: 'Locura', countries: results.map((t) => t.countryCode), strictCountries: undefined, storyStatus: undefined, story: undefined, source: undefined, madness: 'balanced' });
  }
  localStorage.setItem('atlas.explore.v3', JSON.stringify({ version: 3, state: { results, note, criteria } }));
  // Algo escuchado antes, para que el inicio ofrezca seguir por ahí.
  if (heard === true) localStorage.setItem('atlas.library.v2', JSON.stringify({ version: 0, state: { history: [{ track: { id: 'yt:30000000000', videoId: '30000000000', kind: 'song', title: 'Khala My Friend', artist: 'Amanaz', countryCode: 'ZM', durationSec: 202, thumbnail: art(0), origin: 'ytm-search', source: 'youtube' }, playedAt: Date.now() - 3_600_000 }] } }));
  // Historial de varios países, repartido por el año: los primeros, más oídos.
  if (heard > 1) {
    const codes = ['BR', 'ET', 'JP', 'ML', 'CL', 'TR', 'GB', 'NG', 'CO', 'IN', 'CV', 'US', 'PT', 'PE', 'FR', 'ZM', 'CU', 'GR', 'AR', 'KR', 'SN', 'IS', 'VN', 'GE'].slice(0, heard);
    const history = codes.flatMap((countryCode, i) => Array.from({ length: Math.max(1, 26 - i) }, (_, n) => ({
      playedAt: Date.now() - ((i * 37 + n * 53) % 330 + 1) * 86_400_000,
      track: { id: `yt:4000000${i}`, videoId: `4000000${i}`, kind: 'song', title: `Canción ${i + 1}`, artist: `Artista ${i + 1}`, countryCode, durationSec: 202, thumbnail: art(i), origin: 'ytm-search', source: 'youtube' },
    }))).sort((a, b) => b.playedAt - a.playedAt);
    // Una sin país confirmado: no entra en el pasaporte, y el diálogo lo dice.
    if (heard === 2) history.push({ playedAt: Date.now() - 340 * 86_400_000, track: { ...history[0].track, id: 'yt:50000000000', countryCode: 'PE', countryUnchecked: true } });
    localStorage.setItem('atlas.library.v2', JSON.stringify({ version: 0, state: { history } }));
  }
  window.YT = { Player: class {
    constructor(_el, { events }) { this.events = events; setTimeout(() => events.onReady(), 1); }
    setVolume() {}
    mute() {}
    unMute() {}
    loadVideoById({ videoId }) { this.id = videoId; this.playVideo(); }
    cueVideoById({ videoId }) { this.id = videoId; this.pauseVideo(); }
    playVideo() { this.state = 1; this.events.onStateChange({ data: 1 }); }
    pauseVideo() { this.state = 2; this.events.onStateChange({ data: 2 }); }
    getVideoData() { return { video_id: this.id }; }
    getPlayerState() { return this.state; }
    getCurrentTime() { return 32; }
    getDuration() { return 202; }
    seekTo() {}
    stopVideo() {}
  } };
}

/** Lo que se sale por los lados sin que un contenedor con desplazamiento lo recoja. */
function findOverflow() {
  const wide = document.documentElement.clientWidth;
  const scrolls = (el) => {
    for (let up = el.parentElement; up; up = up.parentElement) if (getComputedStyle(up).overflowX !== 'visible') return true;
    return false;
  };
  return [...document.body.querySelectorAll('button, a, input, h1, h2, h3, p, img')]
    .filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 1 && box.height > 1 && getComputedStyle(el).visibility !== 'hidden' && (box.right > wide + 1 || box.left < -1) && !scrolls(el);
    })
    .slice(0, 5)
    .map((el) => `${el.tagName.toLowerCase()} «${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)}»`);
}

/**
 * Lo que responde en menos espacio del que necesita quien lo toca: 44 px con el dedo y 24 con el ratón (WCAG 2.5.8).
 * Se tantea el punto, no la caja: muchos botones chicos agrandan su zona con un pseudo-elemento.
 */
function findSmallTargets(least) {
  const reach = least / 2 - 1;
  const hits = (el, x, y) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
    const at = document.elementFromPoint(x, y);
    return Boolean(at && (el.contains(at) || at.contains(el) && at.matches('label')));
  };
  return [...document.querySelectorAll('button, a[href], input:not([type=range]), select, summary, [role=tab]')].filter((el) => {
    const box = el.getBoundingClientRect();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    if (box.width < 2 || box.height < 2 || el.disabled || el.closest('p, [inert], [aria-hidden=true]') || (el.matches('a') && getComputedStyle(el).display === 'inline') || x < 0 || y < 0 || x > innerWidth || y > innerHeight || !hits(el, x, y)) return false;
    return [[box.width < least && reach, 0], [0, box.height < least && reach]].some(([dx, dy]) => (dx || dy) && !(hits(el, x - dx, y - dy) && hits(el, x + dx, y + dy)));
  }).map((el) => {
    const box = el.getBoundingClientRect();
    return `«${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 34)}» ${Math.round(box.width)}×${Math.round(box.height)}`;
  });
}

async function inElectron() {
  // Un fallo se cuenta en la terminal. Electron, por su cuenta, le abriría un diálogo a la persona.
  const fail = (error) => {
    console.error(error);
    process.exit(1);
  };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);
  const { app, BrowserWindow, nativeImage, protocol, session } = await import('electron');
  const job = JSON.parse(process.env.ATLAS_VER);
  const scheme = 'atlas-ver';
  const origin = `${scheme}://local`;
  app.setPath('userData', job.profile);
  app.commandLine.appendSwitch('disable-background-networking');
  // El relieve pide WebGL; sin ventana a la vista no hay tarjeta gráfica y se dibuja por programa.
  if (job.relief) for (const [name, value] of [['use-gl', 'angle'], ['use-angle', 'swiftshader'], ['enable-unsafe-swiftshader', '']]) app.commandLine.appendSwitch(name, value);
  protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

  const axePath = join(root, '.claude/tools/node_modules/axe-core/axe.min.js');
  const axe = existsSync(axePath) ? readFileSync(axePath, 'utf8') : null;
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8' };

  /** Discos y emisoras de mentira, con la forma exacta de los de verdad. */
  const discs = () => ['Mano a mano', 'La cumparsita', 'Volver', 'El choclo', 'Caminito de la noche larga junto al río'].map((title, i) => ({
    id: `78_prueba-${i}_gbia000000${i}a`, title, artist: 'Carlos Gardel', year: 1924 + i, label: 'Victor', collection: '78rpm', imageUrl: `${origin}/caratulas/${i}.svg`, detailsUrl: 'https://archive.org/',
    // Uno por sala: la de hoy, sea cual sea, encuentra a quien busca.
    creators: ['Carlos Gardel', 'Jelly Roll Morton', 'Trio Matamoros', 'Paddy Killoran', 'Django Reinhardt', 'Memphis Minnie', 'Jorge Negrete', 'Vivanco', 'Golden Gate Quartet', 'Wilmoth Houdini', 'Abatzi'],
  }));
  const stations = (countryCode) => ['Radio del Puerto', 'Emisora de la Sierra', 'Onda Vieja'].map((name, i) => ({ id: `r${i}`, name, favicon: `${origin}/caratulas/${i + 2}.svg`, url: `https://ejemplo.test/${i}`, country: '', countryCode, state: 'Capital', tags: ['folklore', 'boleros'], codec: 'MP3', bitrate: 128, votes: 10 }));

  const respond = (theme, madness = false, heard = false) => (request) => {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    if (path === '/datos-de-prueba.js') return new Response(`(${fixture.toString()})(${JSON.stringify(theme)}, ${JSON.stringify(job.relief ? 'relief' : 'flat')}, ${madness}, ${heard});`, { headers: { 'Content-Type': 'text/javascript' } });
    const art = /^\/caratulas\/(\d+)\.svg$/.exec(path);
    if (art) return new Response(cover(Number(art[1])), { headers: { 'Content-Type': 'image/svg+xml' } });
    if (path === '/api/session') return Response.json({ user: 'Prueba', initialPassword: false, storage: false, ai: { available: false, models: [] }, minPassword: 8 });
    if (path === '/api/ai/status') return Response.json({ available: false });
    if (path === '/api/archive/search') return Response.json(discs());
    if (path === '/api/radio/stations') return Response.json(stations(url.searchParams.get('country') ?? 'CL'));
    if (path.startsWith('/api/')) return Response.json([]);
    if (path === '/') {
      const html = readFileSync(join(job.web, 'index.html'), 'utf8').replace('<script type="module"', '<script src="/datos-de-prueba.js"></script><script type="module"');
      return new Response(html, { headers: { 'Content-Type': 'text/html' } });
    }
    const file = resolve(job.web, `.${path}`);
    if (!file.startsWith(job.web) || !existsSync(file)) return new Response('', { status: 404 });
    return new Response(readFileSync(file), { headers: { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' } });
  };

  /** Parte de los píxeles que cambió a la vista. Por debajo de 24 niveles es ruido del suavizado. */
  function difference(before, after) {
    const [a, b] = [before, after].map((path) => nativeImage.createFromPath(path));
    const [one, two] = [a.getSize(), b.getSize()];
    if (one.width !== two.width || one.height !== two.height) return 1;
    const [x, y] = [a.toBitmap(), b.toBitmap()];
    let moved = 0;
    for (let i = 0; i < x.length; i += 4) if (Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])) > 24) moved++;
    return moved / (x.length / 4);
  }

  async function look(name) {
    const scene = SCENES[name];
    const theme = job.theme ?? scene.theme ?? 'dark';
    const result = { name, width: scene.width, height: scene.height, console: [] };
    const isolated = session.fromPartition(`ver-${name}`, { cache: false });
    isolated.protocol.handle(scheme, respond(theme, Boolean(scene.madness), scene.heard ?? false));
    isolated.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !/^(atlas-ver|data|blob|devtools):/.test(url) }));
    // Fuera de pantalla: una ventana oculta a veces no dibuja ningún cuadro y la captura se queda esperando.
    const window = new BrowserWindow({ show: false, width: scene.width, height: scene.height, useContentSize: true, webPreferences: { session: isolated, sandbox: true, contextIsolation: true, backgroundThrottling: false, offscreen: true } });
    const page = window.webContents;
    const evaluate = (source) => page.executeJavaScript(source);
    const pause = (ms) => new Promise((done) => setTimeout(done, ms));
    const until = async (source, label, limit = 15_000) => {
      const deadline = Date.now() + limit;
      while (Date.now() < deadline) {
        if (await evaluate(source)) return;
        await pause(60);
      }
      throw new Error(`No apareció ${label}. Botones a la vista: ${(await evaluate(`[...document.querySelectorAll('button, a')].filter((el) => el.getClientRects().length).map((el) => el.getAttribute('aria-label') || el.textContent.trim()).filter(Boolean).slice(0, 40)`)).join(' · ')}`);
    };
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.on('console-message', (event) => {
      // Las carátulas de prueba no existen: la red está cortada a propósito.
      if (event.level === 'error' && !/ERR_BLOCKED_BY_CLIENT|Failed to load resource/.test(event.message)) result.console.push(event.message.slice(0, 200));
    });
    try {
      if (scene.phone) page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1');
      // Sin una página cargada, las órdenes de emulación nunca contestan.
      await window.loadURL('about:blank');
      page.debugger.attach('1.3');
      const send = (method, params) => page.debugger.sendCommand(method, params);
      // A densidad 2 la captura pierde las capas del globo (sale negro aunque se esté dibujando).
      await send('Emulation.setDeviceMetricsOverride', { width: scene.width, height: scene.height, screenWidth: scene.width, screenHeight: scene.height, deviceScaleFactor: 1, mobile: Boolean(scene.phone) });
      if (scene.phone) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      // Menos movimiento: las capturas salen siempre iguales.
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: theme }] });
      await window.loadURL(`${origin}/`);
      await until('document.querySelectorAll("button").length > 2', 'la interfaz');
      if (scene.results) {
        await until('Boolean(document.querySelector("[data-back-results]"))', 'la búsqueda guardada');
        await evaluate('document.querySelector("[data-back-results]").click()');
        await until(`document.body.innerText.includes('Chifundo')`, 'la lista de resultados');
      }
      for (const label of [...(scene.clicks ?? []), ...job.clicks]) {
        const target = `[...document.querySelectorAll('button, a, [role=button], [role=tab], [role=menuitem]')].find((el) => el.getClientRects().length && [el.getAttribute('aria-label') || el.textContent.trim(), el.querySelector('span > .font-medium, b')?.textContent].includes(${JSON.stringify(label)}))`;
        await until(`Boolean(${target})`, `«${label}»`, 6000);
        await evaluate(`(${target}).click()`);
        await pause(500);
      }
      await evaluate('document.fonts.ready.then(() => true)');
      await pause(job.relief ? 7000 : scene.wait ?? 1500);
      for (const key of job.keys ?? []) {
        const code = { Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key];
        const text = key === 'Enter' ? { text: '\r' } : {};
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, ...text });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
        await pause(['Tab'].includes(key) ? 40 : 450);
        // El foco también tiene que verse: con contorno propio o el de quien lo envuelve.
        (result.focus ??= []).push(`${key} → ${await evaluate(`(() => { const el = document.activeElement; const ring = [el, el.parentElement].some((x) => x && getComputedStyle(x).outlineStyle !== 'none'); return (el.getAttribute('aria-label') || el.textContent.trim() || el.tagName).slice(0, 70) + (ring ? '' : ' (sin contorno: míralo en la captura)'); })()`)}`);
      }
      result.overflow = await evaluate(`(${findOverflow.toString()})()`);
      result.small = await evaluate(`(${findSmallTargets.toString()})(${scene.phone ? 44 : 24})`);
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      result.file = join(job.out, `${name}.png`);
      writeFileSync(result.file, Buffer.from(data, 'base64'));
      const reference = join(REFERENCE, `${name}-${theme}.png`);
      if (job.keep) writeFileSync(reference, Buffer.from(data, 'base64'));
      if (job.compare) result.changed = existsSync(reference) ? difference(reference, result.file) : null;
      result.axe = null;
      if (axe) {
        await evaluate(`${axe};0`);
        result.axe = await evaluate(`axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] }).then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length, sample: v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ' «' + (document.querySelector(n.target[0])?.getAttribute('aria-label') || document.querySelector(n.target[0])?.textContent || '').slice(0, 50) + '»').join(', ') + ' — ' + (v.nodes[0].any[0]?.message ?? v.nodes[0].failureSummary ?? '').slice(0, 160) })))`);
      }
    } catch (error) {
      result.error = error.message;
    } finally {
      if (!window.isDestroyed()) window.destroy();
    }
    return result;
  }

  // Sin `await` al nivel del módulo: Electron no avisa que está listo hasta terminar de cargarlo.
  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    const queue = [...job.scenes];
    const results = [];
    // De a tres: el globo se dibuja por software y más ventanas a la vez se estorban.
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        let timer;
        const late = new Promise((done) => { timer = setTimeout(() => done({ name, width: SCENES[name].width, height: SCENES[name].height, error: 'Tardó más de 30 s.' }), 30_000); });
        results.push(await Promise.race([look(name), late]));
        clearTimeout(timer);
      }
    }));
    results.sort((a, b) => job.scenes.indexOf(a.name) - job.scenes.indexOf(b.name));
    writeFileSync(join(job.out, 'informe.json'), JSON.stringify(results, null, 2));
    app.exit(0);
  }).catch(fail);
}

if (insideElectron) inElectron();
else {
  try {
    process.exitCode = launch();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
