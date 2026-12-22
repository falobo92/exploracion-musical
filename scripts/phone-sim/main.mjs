// La app de iPhone, en este computador: la misma interfaz y el mismo agente de reproducción, con un doble de
// la capa nativa (ios/) hecho en Electron. Sirve para probar todo menos el propio iPhone.
//   npm run phone:sim
// La sesión de YouTube es anónima y las claves y el emparejamiento duran lo que dure la ventana.
import { app, BrowserWindow, clipboard, ipcMain, net, protocol, session } from 'electron';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../../ios/Atlas/Web');
const hidden = process.env.ATLAS_SIM_HIDDEN === '1';
const preload = join(import.meta.dirname, 'preload.cjs');
// Los mismos sitios que ios/Atlas/Hosts.swift.
const hosts = readFileSync(join(import.meta.dirname, '../../ios/Atlas/Hosts.swift'), 'utf8');
const quoted = (name) => [...(new RegExp(`${name}[^\\[]*\\[([\\s\\S]*?)\\]`).exec(hosts)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const exact = new Set(quoted('static let exact: '));
const suffixes = quoted('static let suffixes ');

app.setPath('userData', process.env.ATLAS_SIM_PROFILE ?? join(tmpdir(), 'atlas-phone-sim'));
protocol.registerSchemesAsPrivileged([{ scheme: 'atlas', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const secrets = new Map();
const flying = new Map();
let link = null;
let ui;
let player;
/** Para las pruebas: hace como si el teléfono durmiera la interfaz. */
let asleep = false;

const emit = (event) => {
  if (!asleep) ui?.webContents.executeJavaScript(`window.__atlasNative && window.__atlasNative(${JSON.stringify(event)})`).catch(() => undefined);
};

const allowed = (url) => url.protocol === 'https:' && (exact.has(url.hostname) || suffixes.some((s) => url.hostname.endsWith(s)));

async function fetchFor({ id, url, method, headers, body, auth }) {
  const target = new URL(url);
  const mine = link && target.origin === link.url;
  if (!allowed(target) && !mine) throw new Error('Dirección no permitida.');
  const controller = new AbortController();
  flying.set(id, controller);
  const send = { ...headers };
  if (auth === 'link' && mine) Object.assign(send, { authorization: `Bearer ${link.token}`, 'x-atlas': '1', 'x-atlas-app': '1' });
  try {
    const res = await net.fetch(url, { method, headers: send, body, signal: controller.signal, redirect: 'follow', credentials: 'omit' });
    void (async () => {
      try {
        for await (const chunk of res.body ?? []) emit({ type: 'chunk', id, data: Buffer.from(chunk).toString('base64') });
        emit({ type: 'end', id });
      } catch (error) {
        emit({ type: 'fail', id, message: String(error?.message ?? error) });
      } finally {
        flying.delete(id);
      }
    })();
    return { status: res.status, headers: Object.fromEntries([...res.headers].filter(([k]) => !['set-cookie', 'content-encoding', 'content-length'].includes(k))) };
  } catch (error) {
    flying.delete(id);
    throw error;
  }
}

async function pair({ url, code, name }) {
  const at = new URL(url);
  if (!at.hostname.endsWith('.ts.net')) return { ok: false, message: 'La dirección debe ser la de tu computador: https://….ts.net' };
  const res = await net.fetch(`${at.origin}/link/pair`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-atlas': '1', 'x-atlas-app': '1' }, body: JSON.stringify({ code, name }) }).catch(() => null);
  if (!res) return { ok: false, message: 'No encuentro tu computador.' };
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.token) return { ok: false, message: body.message ?? 'Tu computador no responde.' };
  link = { url: at.origin, token: body.token };
  return { ok: true };
}

async function agent(method, args) {
  for (let i = 0; i < 75; i++) {
    const ready = await player.webContents.executeJavaScript('!!window.__atlasAgent').catch(() => false);
    if (ready) return player.webContents.executeJavaScript(`Promise.resolve(window.__atlasAgent[${JSON.stringify(method)}](...${JSON.stringify(args)}))`);
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('YouTube Music no terminó de cargar.');
}

/** Las órdenes van en fila, como en el teléfono. */
let queue = Promise.resolve();
const inOrder = (job) => (queue = queue.then(job, job));

async function answer(call) {
  switch (call.op) {
    case 'fetch': return fetchFor(call);
    case 'abort': return void flying.get(call.id)?.abort();
    case 'secret.get': return secrets.get(call.key) ?? null;
    case 'secret.set': return void secrets.set(call.key, call.value);
    case 'secret.remove': return void secrets.delete(call.key);
    case 'link.pair': return pair(call);
    case 'link.info': return link?.url ?? null;
    case 'link.forget':
      if (link) await net.fetch(`${link.url}/link/leave`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${link.token}`, 'x-atlas': '1' }, body: '{}' }).catch(() => undefined);
      link = null;
      return;
    case 'scan': return process.env.ATLAS_SIM_QR ?? clipboard.readText() ?? null;
    case 'youtube.session': return false;
    case 'youtube.login': return false;
    case 'youtube.logout': return;
    case 'player': return inOrder(() => agent(call.method, call.args));
    case 'player.rect': return void (globalThis.sim.rect = call.rect);
    case 'open': return void console.log('[abrir]', call.url);
    case 'share': return void console.log('[compartir]', call.name, call.text.length);
    case 'copy': return void clipboard.writeText(call.text);
    case 'theme': return;
    case 'version': return 'simulador';
    default: throw new Error('Operación desconocida.');
  }
}

globalThis.sim = {
  rect: null,
  sleep: (on) => {
    asleep = on;
    if (!on) emit({ type: 'resume' });
  },
};

void app.whenReady().then(async () => {
  protocol.handle('atlas', (request) => {
    const url = new URL(request.url);
    const file = normalize(join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (url.host !== 'localhost' || !file.startsWith(root + sep)) return new Response('', { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
  ipcMain.handle('native', (event, call) => (event.sender === ui?.webContents ? answer(call) : undefined));
  ipcMain.on('player', (event, message) => event.sender === player?.webContents && emit({ type: 'player', message }));

  const common = { preload, contextIsolation: false, sandbox: true, nodeIntegration: false, backgroundThrottling: false, offscreen: hidden };
  const partition = session.fromPartition('youtube');
  const ua = partition.getUserAgent().replace(/ (Electron|atlas-sonico|Atlas[^ ]*)\/[\d.]+/gi, '');
  partition.setUserAgent(ua);
  player = new BrowserWindow({ show: false, width: 480, height: 270, webPreferences: { ...common, session: partition, autoplayPolicy: 'no-user-gesture-required' } });
  player.webContents.setAudioMuted(hidden || process.env.ATLAS_SIM_MUTED === '1');
  // El depurador no contesta hasta que hay una página, aunque sea vacía.
  await player.loadURL('about:blank');
  player.webContents.debugger.attach();
  await player.webContents.debugger.sendCommand('Page.enable');
  await player.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(root, 'agent.js'), 'utf8') });
  void player.loadURL('https://music.youtube.com/').catch(() => undefined);

  // El tamaño del iPhone 11, con su muesca y su barra de inicio.
  ui = new BrowserWindow({ show: !hidden, width: 414, height: 896, useContentSize: true, resizable: false, title: 'Atlas Sónico (iPhone)', backgroundColor: '#09090a', autoHideMenuBar: true, webPreferences: common });
  await ui.loadURL('about:blank');
  ui.webContents.debugger.attach();
  await ui.webContents.debugger.sendCommand('Emulation.setSafeAreaInsetsOverride', { insets: { top: 48, bottom: 34 } }).catch((e) => console.warn('[muesca]', e.message));
  await ui.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true }).catch(() => undefined);
  await ui.loadURL('atlas://localhost/');
  ui.on('closed', () => app.quit());
});
app.on('window-all-closed', () => app.quit());
