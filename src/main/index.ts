import { join } from 'node:path';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { app, BrowserWindow, ipcMain, Menu, nativeTheme, net, shell, type Rectangle } from 'electron';
import { IPC, encodeBridgeError, type InvokeChannel, type MusicBrainzQuery, type YtmSearchOptions } from '@shared/bridge';
import type { AiProviderId, PlayerCommand, PlayerState, Rect, ServiceId, Track } from '@shared/types';
import { sanitizeJob, type AiChoice } from '@shared/aiTasks';
import { MusicBrainzClient } from '@shared/musicbrainz';
import { ollamaRun, ollamaStatus } from '@shared/ollama';
import { wikipediaSummary, type WikiKind, type WikiOptions } from '@shared/wikipedia';
import { aiCancel, aiLimits, aiLogin, aiRun, aiStatus, stopAi, type OllamaRunner } from './ai';
import { getServicesSession } from './session';
import { YouTubeService } from './youtube';
import { SpotifyService } from './spotify';
import { AccountsManager } from './accounts';
import { PlayerController } from './player';
import { Updater } from './updater';

app.setName('Atlas Sónico');
// El reproductor debe poder sonar sin clic previo dentro de su vista.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const STATE_FILE = () => join(app.getPath('userData'), 'window-state.json');

function loadWindowState(): Partial<Rectangle> & { maximized?: boolean } {
  try {
    return JSON.parse(readFileSync(STATE_FILE(), 'utf8'));
  } catch {
    return {};
  }
}

function saveWindowState(win: BrowserWindow): void {
  try {
    writeFileSync(STATE_FILE(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {
    // sin estado guardado, no pasa nada
  }
}

let mainWindow: BrowserWindow | null = null;

/** Colores de la ventana nativa: los mismos de la interfaz (papel claro u oscuro). */
function chromeColors(): { background: string; symbols: string } {
  return nativeTheme.shouldUseDarkColors ? { background: '#111214', symbols: '#b4b6bb' } : { background: '#f6f5f1', symbols: '#4b5058' };
}

function createWindow(): BrowserWindow {
  const saved = loadWindowState();
  const isMac = process.platform === 'darwin';
  const theme = chromeColors();
  const win = new BrowserWindow({
    width: saved.width ?? 1440,
    height: saved.height ?? 900,
    x: saved.x,
    y: saved.y,
    minWidth: 380,
    minHeight: 560,
    show: false,
    title: 'Atlas Sónico',
    backgroundColor: theme.background,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    titleBarOverlay: isMac ? undefined : { color: theme.background, symbolColor: theme.symbols, height: 48 },
    trafficLightPosition: isMac ? { x: 16, y: 16 } : undefined,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  if (saved.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  // Sigue el tema claro/oscuro del sistema en la barra de título nativa.
  const onTheme = () => {
    const next = chromeColors();
    win.setBackgroundColor(next.background);
    if (!isMac) win.setTitleBarOverlay({ color: next.background, symbolColor: next.symbols, height: 48 });
  };
  nativeTheme.on('updated', onTheme);
  win.on('closed', () => nativeTheme.off('updated', onTheme));
  win.on('close', () => saveWindowState(win));

  // Enlaces externos: al navegador del sistema.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^spotify:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('http://localhost') && !url.startsWith('file://')) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }
  return win;
}

function registerIpc(win: BrowserWindow): { player: PlayerController; updater: Updater } {
  const ses = getServicesSession();
  const youtube = new YouTubeService(ses);
  const spotify = new SpotifyService(ses);
  const send = (channel: string, payload: unknown) => {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  };
  const accounts = new AccountsManager(win, ses, youtube, spotify, (state) => send(IPC.accountsChanged, state));
  const player = new PlayerController(
    win,
    ses,
    (state: PlayerState) => send(IPC.playerState, state),
    (command: PlayerCommand) => send(IPC.playerCommand, command),
  );
  // YouTube Music se abre en segundo plano poco después de arrancar: la primera canción sale al instante.
  win.webContents.once('did-finish-load', () => setTimeout(() => !win.isDestroyed() && player.warmUp(), 1500));
  const updater = new Updater((state) => send(IPC.updateChanged, state));
  const userAgent = `AtlasSonico/${app.getVersion()} (aplicación personal de escritorio)`;
  const musicbrainz = new MusicBrainzClient((url, init) => net.fetch(url, init), userAgent);
  const nodeFetch = (url: string, init?: Parameters<typeof net.fetch>[1]) => net.fetch(url, init);
  const ollama = () => ollamaStatus(nodeFetch);
  const ollamaRunner: OllamaRunner = (system, prompt, choice, signal, onDelta, options) =>
    ollamaRun(nodeFetch, { system, prompt, choice, schema: options?.schema, temperature: options?.temperature, signal }, onDelta);

  /** El texto de la IA se manda a la interfaz agrupado (cada 40 ms), no token a token. */
  const pendingDeltas = new Map<string, string>();
  let deltaTimer: ReturnType<typeof setTimeout> | null = null;
  const flushDeltas = () => {
    deltaTimer = null;
    for (const [id, text] of pendingDeltas) send(IPC.aiDelta, { id, text });
    pendingDeltas.clear();
  };
  const queueDelta = (id: string, text: string) => {
    pendingDeltas.set(id, (pendingDeltas.get(id) ?? '') + text);
    deltaTimer ??= setTimeout(flushDeltas, 40);
  };
  const choiceOf = (raw: unknown): AiChoice | undefined => {
    if (!raw || typeof raw !== 'object') return undefined;
    const o = raw as Record<string, unknown>;
    const pick = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
    return { model: pick(o.model, 80), effort: pick(o.effort, 12) };
  };

  const handlers: Record<InvokeChannel, (...args: never[]) => unknown> = {
    'accounts.get': () => accounts.get(),
    'accounts.login': (service: ServiceId) => accounts.login(service),
    'accounts.logout': (service: ServiceId) => accounts.logout(service),
    'accounts.spotifyCookie': (value: string) => accounts.spotifyCookie(typeof value === 'string' ? value.slice(0, 2000) : ''),

    'ytm.search': (query: string, options?: YtmSearchOptions) => youtube.search(query, options),
    'ytm.searchPlaylists': (query: string, limit?: number) => youtube.searchPlaylists(query, limit),
    'ytm.playlistTracks': (id: string, limit?: number) => youtube.playlistTracks(id, limit),
    'ytm.radio': (videoId: string, limit?: number) => youtube.radio(videoId, limit),
    'ytm.suggestions': (input: string) => youtube.suggestions(input),
    'ytm.myPlaylists': () => youtube.myPlaylists(),
    'ytm.likedSongs': (limit?: number) => youtube.likedSongs(limit),
    'ytm.createPlaylist': (title: string, description: string, ids: string[]) =>
      youtube.createPlaylist(title, description, ids),
    // «Me gusta» desde la página de YouTube Music (con tu sesión); si no está lista, por la API interna.
    'ytm.rate': (videoId: string, rating: 'like' | 'dislike' | 'none') =>
      player.rate(videoId, rating).catch((error: unknown) => youtube.rate(videoId, rating).catch(() => Promise.reject(error))),

    'spotify.search': (query: string, limit?: number) => spotify.search(query, limit),
    'spotify.myPlaylists': () => spotify.myPlaylists(),
    'spotify.playlistTracks': (id: string, limit?: number) => spotify.playlistTracks(id, limit),
    'spotify.createPlaylist': (name: string, description: string, tracks: Track[]) =>
      spotify.createPlaylist(name, description, tracks),
    'spotify.open': (target: { uri?: string; query?: string }) => spotify.open(target),

    'musicbrainz.artists': (query: MusicBrainzQuery) => musicbrainz.artists(query),
    'musicbrainz.recordings': (ids: string[], years: Parameters<MusicBrainzClient['recordings']>[1]) => musicbrainz.recordings(ids, years),
    'musicbrainz.locate': (name: string) => musicbrainz.locate(name),
    'musicbrainz.identify': (names: string[], options?: { background?: boolean }) =>
      musicbrainz.identify(Array.isArray(names) ? names.slice(0, 200).map(String) : [], { background: options?.background === true }),
    'musicbrainz.areaCountries': (ids: string[]) => musicbrainz.areaCountries(Array.isArray(ids) ? ids.slice(0, 12).map(String) : []),

    'ai.status': () => aiStatus(ollama),
    'ai.login': (provider: AiProviderId) => aiLogin(provider, ollama),
    'ai.run': async (job: unknown, provider: AiProviderId, choice?: unknown, streamId?: string) => {
      const clean = sanitizeJob(job);
      if (!clean) throw new Error(encodeBridgeError('UNSUPPORTED', 'Tarea de IA inválida.'));
      const id = typeof streamId === 'string' ? streamId.slice(0, 64) : undefined;
      try {
        return await aiRun(provider, clean, choiceOf(choice), id, (text) => id && queueDelta(id, text), ollamaRunner);
      } finally {
        if (id && pendingDeltas.has(id)) flushDeltas();
      }
    },
    'ai.cancel': (streamId: string) => aiCancel(String(streamId)),
    'ai.limits': (provider: AiProviderId) => aiLimits(provider),

    'knowledge.summary': (topic: string, rawOptions?: string | WikiOptions) => {
      const cleanTopic = typeof topic === 'string' ? topic.slice(0, 160) : '';
      let opts: WikiOptions = {};
      if (typeof rawOptions === 'string') {
        if (/^[a-z]{2,3}$/.test(rawOptions)) opts = { lang: rawOptions };
      } else if (rawOptions && typeof rawOptions === 'object') {
        const kinds = new Set<WikiKind>(['artist', 'country', 'music', 'instrument']);
        opts = {
          lang: typeof rawOptions.lang === 'string' && /^[a-z]{2,3}$/.test(rawOptions.lang) ? rawOptions.lang : undefined,
          kind: kinds.has(rawOptions.kind as WikiKind) ? rawOptions.kind : undefined,
          hint: typeof rawOptions.hint === 'string' ? rawOptions.hint.slice(0, 80) : undefined,
        };
      }
      return wikipediaSummary((url, init) => net.fetch(url, init), cleanTopic, opts, userAgent).catch(() => null);
    },

    'player.load': (videoId: string, options?: { autoplay?: boolean; start?: number }) => player.load(videoId, options),
    'player.play': () => player.play(),
    'player.pause': () => player.pause(),
    'player.seek': (seconds: number) => player.seek(seconds),
    'player.setVolume': (volume: number) => player.setVolume(volume),
    'player.setMuted': (muted: boolean) => player.setMuted(muted),
    'player.setVideoRect': (rect: Rect | null) => player.setVideoRect(rect),
    'player.stop': () => player.stop(),
    'player.rate': (videoId: string, rating: 'like' | 'dislike' | 'none') => player.rate(videoId, rating),

    'system.openExternal': (url: string) => {
      if (/^(https?|spotify):/.test(url)) return shell.openExternal(url);
      return undefined;
    },
    'system.version': () => app.getVersion(),
    'system.reset': async (options?: { sessions?: boolean }) => {
      stopAi();
      await player.stop().catch(() => undefined);
      if (options?.sessions) {
        await accounts.logout('youtube').catch(() => undefined);
        await accounts.logout('spotify').catch(() => undefined);
        player.reloadPage();
      }
      try {
        rmSync(STATE_FILE(), { force: true });
      } catch {
        // sin estado guardado
      }
    },
    'system.updateState': () => updater.state(),
    'system.updateCheck': () => updater.check(),
    'system.updateInstall': () => updater.install(),
  };

  ipcMain.handle(IPC.invoke, async (event, channel: InvokeChannel, ...args: unknown[]) => {
    if (event.sender !== win.webContents) throw new Error(encodeBridgeError('UNSUPPORTED', 'Origen no permitido.'));
    const handler = handlers[channel] as ((...a: unknown[]) => unknown) | undefined;
    if (!handler) throw new Error(encodeBridgeError('UNSUPPORTED', `Canal desconocido: ${channel}`));
    return handler(...args);
  });

  ipcMain.on(IPC.playerViewEvent, (_event, payload: { type: string }) => player.handleViewEvent(payload));
  return { player, updater };
}

app.whenReady().then(() => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  mainWindow = createWindow();
  const { player, updater } = registerIpc(mainWindow);
  updater.start();
  mainWindow.on('close', () => {
    updater.stop();
    player.destroy();
    stopAi();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    // Las ventanas auxiliares (inicio de sesión, token de Spotify) no deben mantener viva la app.
    app.quit();
  });
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => {
  app.quit();
});
