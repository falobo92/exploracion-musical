// Regresión de la web compilada en un teléfono, sin servidor ni cuentas reales.
import { app, BrowserWindow, protocol, session } from 'electron';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';

const root = resolve(import.meta.dirname, '..', process.env.ATLAS_WEB ?? 'out/web');
const scheme = 'atlas-qa';
const origin = `${scheme}://local`;
const profile = mkdtempSync(join(tmpdir(), 'atlas-mobile-qa-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('disable-background-networking');
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
process.on('exit', () => { try { rmSync(profile, { recursive: true, force: true }); } catch { /* archivos del motor aún abiertos */ } });

function fixture() {
  localStorage.setItem('atlas.settings.v3', JSON.stringify({ version: 5, state: { theme: 'dark', globeStyle: 'flat' } }));
  const results = ['Khala My Friend', 'Chifundo', 'Kumanda Kwa Bambo', 'Mpondolo'].map((title, i) => ({
    id: `yt:0000000000${i}`, videoId: `0000000000${i}`, kind: 'song', title,
    artist: ['Amanaz', 'WITCH', 'Ngozi Family', 'The Peace'][i],
    countryCode: 'ZM', year: '1975', durationSec: 202, countrySource: 'wikidata', origin: 'ytm-search', source: 'youtube',
  }));
  const note = {
    title: 'Zamrock de los 70', countries: ['ZM'], strictCountries: ['ZM'], chips: [], interpretation: '',
    storyStatus: 'done', story: 'Una escena local de rock con guitarras eléctricas y ritmos de Zambia.\n\nSus grupos compartieron una época y estilos diversos.',
    source: { kind: 'ai', label: 'Escrito por la IA de prueba' }, method: 'Selección local de prueba.',
  };
  const criteria = { count: 4, text: '', countryCode: 'ZM', scene: 'Zamrock', decade: '1970', popularity: 'any' };
  localStorage.setItem('atlas.explore.v3', JSON.stringify({ version: 3, state: { results, note, criteria } }));
  document.documentElement.style.setProperty('--safe-top', '44px');
  document.documentElement.style.setProperty('--safe-bottom', '34px');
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
    getCurrentTime() { return this.position ?? 32; }
    getDuration() { return 202; }
    seekTo(position) { this.position = position; }
    stopVideo() {}
  } };
}

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
function response(request) {
  const url = new URL(request.url);
  if (url.hostname !== 'local') return new Response('', { status: 404 });
  const path = url.pathname;
  if (path === '/fixture.js') return new Response(`(${fixture.toString()})();`, { headers: { 'Content-Type': 'text/javascript' } });
  if (path === '/api/session') return Response.json({ user: 'Prueba', initialPassword: false, storage: false, ai: { available: false, models: [] }, minPassword: 8 });
  if (path === '/api/ai/status') return Response.json({ available: false });
  if (path === '/api/yt/pass') return Response.json({ list: 'TLGGprueba123' });
  if (path.startsWith('/api/')) return Response.json([]);
  if (path === '/') {
    const html = readFileSync(join(root, 'index.html'), 'utf8').replace('<script type="module"', '<script src="/fixture.js"></script><script type="module"');
    return new Response(html, { headers: { 'Content-Type': 'text/html' } });
  }
  if (!/^\/assets\/[\w.-]+$/.test(path) && path !== '/apple-touch-icon.png') return new Response('', { status: 404 });
  try {
    return new Response(readFileSync(join(root, path)), { headers: { 'Content-Type': mime[extname(path)] ?? 'application/octet-stream' } });
  } catch {
    return new Response('', { status: 404 });
  }
}

let window;
const evaluate = (source) => window.webContents.executeJavaScript(source);
const wait = async (source, label) => {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    if (await evaluate(source)) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`No apareció ${label}.`);
};
const button = (...labels) => `[...document.querySelectorAll('button')].find(el => el.getClientRects().length && ${JSON.stringify(labels)}.includes(el.getAttribute('aria-label') || el.textContent.trim()))`;
async function clickButton(...labels) {
  const selector = button(...labels);
  await wait(`Boolean(${selector})`, labels.join(' o '));
  await evaluate(`(${selector}).click()`);
}

const noteCount = `document.querySelectorAll('button[aria-label="Sobre esta selección"]').length + [...document.querySelectorAll('summary')].filter(el => el.textContent.trim() === 'Sobre esta selección').length`;
async function expectNotes(count, stage) {
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(await evaluate(noteCount), count, stage);
}

async function run() {
  const isolated = session.fromPartition('mobile-qa', { cache: false });
  isolated.protocol.handle(scheme, response);
  isolated.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !url.startsWith(`${scheme}:`) && !url.startsWith('data:') && !url.startsWith('blob:') }));
  window = new BrowserWindow({ show: false, width: 414, height: 896, useContentSize: true, webPreferences: { session: isolated, backgroundThrottling: false } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1');
  // Sin una página cargada, las órdenes de emulación nunca contestan.
  await window.loadURL('about:blank');
  const debuggerApi = window.webContents.debugger;
  debuggerApi.attach('1.3');
  await debuggerApi.sendCommand('Emulation.setDeviceMetricsOverride', { width: 414, height: 896, screenWidth: 414, screenHeight: 896, deviceScaleFactor: 2, mobile: true });
  await debuggerApi.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await window.loadURL(origin + '/');
  await wait('Boolean(document.querySelector("[data-back-results]"))', 'volver a la búsqueda guardada');
  await evaluate('document.querySelector("[data-back-results]").click()');
  // Los resultados abren en tarjetas sobre el globo; la nota y el menú están en la lista.
  await clickButton('Ver lista');
  await wait(`Boolean(${button('Escuchar')})`, 'los resultados');
  await expectNotes(1, 'Nota inicial');
  await clickButton('Escuchar');
  await wait(`Boolean(${button('Pausar')})`, 'la reproducción simulada');
  await expectNotes(1, 'Con reproducción');

  for (let i = 1; i <= 3; i++) {
    await clickButton('Más opciones de la lista');
    await wait('Boolean(document.querySelector("[role=menu]"))', 'el menú');
    await expectNotes(1, `Menú abierto ${i}`);
    await evaluate('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
    await wait('!document.querySelector("[role=menu]")', 'cerrar el menú');
    await expectNotes(1, `Menú cerrado ${i}`);
  }
  // De la lista se vuelve a las tarjetas, y de ahí al inicio.
  await clickButton('Volver');
  await clickButton('Ver lista');
  await clickButton('Volver');
  await wait(`Boolean(${button('Ver lista')})`, 'las tarjetas');
  await clickButton('Volver');
  await wait('Boolean(document.querySelector("[data-back-results]"))', 'el atlas');
  await expectNotes(0, 'Fuera de los resultados');
  await evaluate('document.querySelector("[data-back-results]").click()');
  await clickButton('Ver lista');
  // La misma lista ya suena: su botón es ahora el de pausa.
  await wait(`Boolean(document.querySelector('.phone-sheet')) && Boolean(${button('Escuchar', 'Pausar')})`, 'los resultados restaurados');
  await expectNotes(1, 'Al regresar a la selección');

  // La hoja: abre entera sin pintar el mundo detrás, baja a media pantalla para verlo y vuelve a subir.
  const detent = 'document.querySelector(".phone-sheet").dataset.detent';
  const world = `getComputedStyle(document.querySelector('[data-globe]')).visibility`;
  await wait(`${detent} === 'full' && ${world} === 'hidden'`, 'la lista a pantalla completa');
  await clickButton('Bajar la lista y ver el mundo');
  await wait(`${detent} === 'half' && ${world} === 'visible'`, 'el mundo otra vez');
  await clickButton('Subir la lista');
  await wait(`${detent} === 'full' && ${world} === 'hidden'`, 'la lista arriba de nuevo');
  assert.equal(await evaluate('document.querySelector(".stage-area").scrollTop'), 0, 'La pantalla no se corre');
  // La cola pasa a la app que sigue sonando con la pantalla apagada, por la canción actual.
  // La hoja ofrece dos salidas; la de canciones enteras sigue siendo un enlace normal, que iOS abre con un toque.
  await evaluate(`document.querySelector('[aria-label^="Abrir reproductor"]').click()`);
  await wait(`Boolean(${button('Cerrar reproductor')})`, 'el reproductor');
  await clickButton('Sin pantalla: seguir con ella apagada');
  await wait(`/^https:.*[?&]v=00000000000&list=TLGGprueba123/.test([...document.querySelectorAll('a')].find((el) => el.textContent.includes('YouTube Music') && el.getClientRects().length)?.href)`, 'el enlace con la cola');
  console.log('Regresión móvil correcta: una sola nota al abrir y cerrar el menú y volver al atlas.');
}

// Sin `await` al nivel del módulo: Electron no avisa que está listo hasta terminar de cargarlo, y se quedaba esperando.
app.whenReady().then(run).then(() => 0, (error) => {
  console.error(error);
  return 1;
}).then((code) => {
  window?.destroy();
  app.exit(code);
});
