import { join } from 'node:path';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { app, BrowserWindow, ipcMain, Menu, nativeTheme, net, shell, type Rectangle } from 'electron';
import { cleanYears } from '@shared/searchIntent';
import { cleanCrateQuery } from '@shared/crates';
import { IPC, decodeBridgeError, encodeBridgeError, type InvokeChannel, type CatalogInvokeResult, type MusicBrainzQuery, type YtmSearchOptions } from '@shared/bridge';
import type { AiProviderId, ArtistLookup, PlayerCommand, PlayerState, Rect, ServiceId, Track } from '@shared/types';
import { KEY_IDS } from '@shared/aiApi';
import { sanitizeJob, type AiChoice } from '@shared/aiTasks';
import { MusicBrainzClient, musicBrainzRetryAt } from '@shared/musicbrainz';
import { BandcampClient } from '@shared/bandcamp';
import { WikidataClient } from '@shared/wikidata';
import { ollamaRun, ollamaStatus } from '@shared/ollama';
import { wikipediaSummary, type WikiKind, type WikiOptions } from '@shared/wikipedia';
import { wikiScene, type WikiSceneOptions } from '@shared/wikiScene';
import { taggedSongs } from '@shared/listenbrainz';
import { wikiPages } from '@shared/wikiPages';
import { deezerTempos } from '@shared/deezer';
import { Crates } from './crates';
import { aiCancel, aiLimits, aiLogin, aiRun, aiStatus, stopAi, type OllamaRunner } from './ai';
import { forgetKeys, keyStatus, knownKey, removeKey, saveKey } from './aiKeys';
import { getServicesSession } from './session';
import { YouTubeService } from './youtube';
import { SpotifyService } from './spotify';
import { AccountsManager } from './accounts';
import { PlayerController } from './player';
import { Updater } from './updater';
import { LinkHost } from './linkHost';
import { isAppUrl, isSpotifyUri, isWebUrl } from './urls';

app.setName('Atlas Sónico');
// El reproductor debe poder sonar sin clic previo dentro de su vista.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

/** Las IA de este equipo que se le pueden pedir desde el teléfono. */
const AI_IDS = new Set<AiProviderId>(['claude', 'chatgpt', 'gemini', 'ollama', ...KEY_IDS]);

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

/** Alto de la barra de arriba (`h-16` en la interfaz): los botones de la ventana van a su altura. */
const TITLE_BAR = 63;

/** Colores de la ventana nativa: los mismos de la interfaz. De noche los botones flotan sobre el globo. */
function chromeColors(): { background: string; bar: string; symbols: string } {
  return nativeTheme.shouldUseDarkColors
    ? { background: '#09090a', bar: '#00000000', symbols: '#c9c5bd' }
    : { background: '#eeedea', bar: '#eeedea', symbols: '#4b4842' };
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
    titleBarOverlay: isMac ? undefined : { color: theme.bar, symbolColor: theme.symbols, height: TITLE_BAR },
    trafficLightPosition: isMac ? { x: 20, y: 24 } : undefined,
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
    if (!isMac) win.setTitleBarOverlay({ color: next.bar, symbolColor: next.symbols, height: TITLE_BAR });
  };
  nativeTheme.on('updated', onTheme);
  win.on('closed', () => nativeTheme.off('updated', onTheme));
  win.on('close', () => saveWindowState(win));

  // Si el proceso de renderizado o GPU cae (p. ej. tras cerrar una ventana emergente de OAuth en Wayland),
  // recargamos automáticamente para que la app nunca se quede en negro.
  let rendererRecoveries = 0;
  let lastRecoveryAt = 0;
  win.webContents.on('render-process-gone', (_event, details) => {
    console.warn('[atlas:main] render-process-gone:', details.reason, details.exitCode);
    if (win.isDestroyed() || details.reason === 'clean-exit') return;
    const now = Date.now();
    if (now - lastRecoveryAt > 60_000) rendererRecoveries = 0;
    if (rendererRecoveries >= 3) return;
    rendererRecoveries++;
    lastRecoveryAt = now;
    setTimeout(() => {
      if (win.isDestroyed()) return;
      if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
      else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
    }, 300);
  });

  // Enlaces externos: al navegador del sistema.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url) || isSpotifyUri(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url, process.env.ELECTRON_RENDERER_URL, join(import.meta.dirname, '../renderer/index.html'))) {
      event.preventDefault();
      if (isWebUrl(url)) void shell.openExternal(url);
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }
  return win;
}

function registerIpc(win: BrowserWindow): { player: PlayerController; updater: Updater; link: LinkHost } {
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
  // YouTube Music se abre en segundo plano al arrancar: la primera canción solo cambia de vídeo.
  win.webContents.once('did-finish-load', () => !win.isDestroyed() && player.warmUp());
  const updater = new Updater((state) => send(IPC.updateChanged, state));
  const userAgent = `AtlasSonico/${app.getVersion()} (https://github.com/falobo92/exploracion-musical)`;
  const musicbrainz = new MusicBrainzClient((url, init) => net.fetch(url, init), userAgent);
  const wikidata = new WikidataClient((url, init) => net.fetch(url, init), userAgent);
  const bandcamp = new BandcampClient((url, init) => net.fetch(url, init));
  const crates = new Crates(() => join(app.getPath('userData'), 'discogs.sqlite'), (url, init) => net.fetch(url, init));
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
    'accounts.spotifyPkce': (clientId: string) => accounts.spotifyPkce(typeof clientId === 'string' ? clientId.slice(0, 80) : ''),
    'accounts.spotifyPkceStatus': () => accounts.spotifyPkceStatus(),

    'ytm.search': (query: string, options?: YtmSearchOptions) => youtube.search(query, options),
    'ytm.searchPlaylists': (query: string, limit?: number) => youtube.searchPlaylists(query, limit),
    'ytm.playlistTracks': (id: string, limit?: number) => youtube.playlistTracks(id, limit),
    'ytm.radio': (videoId: string, limit?: number) => youtube.radio(videoId, limit),
    'ytm.artistSongs': (artistName: string, limit?: number, artistId?: string, years?: unknown) => youtube.artistSongs(artistName, limit, artistId, cleanYears(years)),
    'ytm.artists': (name: string) => youtube.artists(String(name ?? '').slice(0, 160)),
    'ytm.artistPage': (name: string, artistId?: string) => youtube.artistPage(String(name ?? '').slice(0, 160), typeof artistId === 'string' ? artistId : undefined),
    'ytm.album': (id: string) => youtube.album(String(id ?? '')),
    'ytm.suggestions': (input: string) => youtube.suggestions(input),
    'ytm.myPlaylists': () => youtube.myPlaylists(),
    'ytm.likedSongs': (limit?: number) => youtube.likedSongs(limit),
    'ytm.createPlaylist': (title: string, description: string, ids: string[]) =>
      youtube.createPlaylist(title, description, ids),
    // «Me gusta» desde la página de YouTube Music (con tu sesión); si no está lista, por la API interna.
    'ytm.rate': (videoId: string, rating: 'like' | 'dislike' | 'none') =>
      player.rate(videoId, rating).catch((error: unknown) => youtube.rate(videoId, rating).catch(() => Promise.reject(error))),

    'spotify.search': (query: string, limit?: number) => spotify.search(query, limit),
    'spotify.searchPlaylists': (query: string, limit?: number) => spotify.searchPlaylists(query, limit),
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
    'musicbrainz.status': () => musicbrainz.circuitState,
    'musicbrainz.credits': (artist: string, title: string) =>
      musicbrainz.recordingCredits(String(artist ?? '').slice(0, 120), String(title ?? '').slice(0, 160)),
    'wikidata.artists': (query: MusicBrainzQuery) => wikidata.artists(query),
    'wikidata.identify': (artists: ArtistLookup[]) => wikidata.identify(
      Array.isArray(artists) ? artists.filter((a) => typeof a?.name === 'string').slice(0, 20).map((a) => ({
        name: a.name.slice(0, 160),
        wikidataId: typeof a.wikidataId === 'string' ? a.wikidataId : undefined,
        youtubeId: typeof a.youtubeId === 'string' ? a.youtubeId : undefined,
      })) : [],
    ),
    'indie.releases': (query: unknown) => bandcamp.releases(query),
    'crates.info': () => crates.info(),
    'crates.dig': (query: unknown) => crates.dig(cleanCrateQuery(query)),
    'crates.alive': (videoId: string) => crates.alive(String(videoId ?? '')),
    'crates.discs': (name: unknown) => crates.discs(typeof name === 'string' ? name.slice(0, 200) : ''),
    'crates.past': (names: unknown) => crates.past(Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string').slice(0, 100).map((n) => n.slice(0, 200)) : []),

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
    'ai.keyStatus': (id: unknown) => keyStatus(knownKey(id)),
    'ai.saveKey': (id: unknown, key: unknown) => saveKey(knownKey(id), String(key ?? '').slice(0, 400)),
    'ai.removeKey': (id: unknown) => removeKey(knownKey(id)),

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
    'knowledge.scene': (options: WikiSceneOptions) => wikiScene(nodeFetch, options, userAgent),
    'knowledge.pages': (query: unknown) => wikiPages(nodeFetch, query, userAgent),
    'knowledge.tagged': (query: unknown) => taggedSongs(nodeFetch, query, userAgent),
    'knowledge.tempos': (songs: unknown) => deezerTempos(nodeFetch, songs),

    'player.load': (videoId: string, options?: { autoplay?: boolean; start?: number }) => player.load(videoId, options),
    'player.prepare': (videoId: string) => player.prepare(videoId),
    'player.play': () => player.play(),
    'player.pause': () => player.pause(),
    'player.seek': (seconds: number) => player.seek(seconds),
    'player.setVolume': (volume: number) => player.setVolume(volume),
    'player.setMuted': (muted: boolean) => player.setMuted(muted),
    'player.setVideoRect': (rect: Rect | null) => player.setVideoRect(rect),
    'player.stop': () => player.stop(),
    'player.rate': (videoId: string, rating: 'like' | 'dislike' | 'none') => player.rate(videoId, rating),

    'link.status': () => link.status(),
    'link.enable': () => link.enable(),
    'link.disable': () => link.disable(),
    'link.pair': () => link.pair(),
    'link.cancelPairing': () => link.cancelPairing(),
    'link.revoke': (id: unknown) => link.revoke(String(id ?? '')),
    'link.setKeepAwake': (on: unknown) => link.setKeepAwake(on === true),
    'link.setLogin': (user: unknown, password: unknown) => link.setLogin(String(user ?? ''), String(password ?? '')),
    'link.joinWeb': (url: unknown, user: unknown, password: unknown) => link.joinWeb(String(url ?? ''), String(user ?? ''), String(password ?? '')),
    'link.leaveWeb': () => link.leaveWeb(),
    'link.reply': (id: unknown, ok: unknown, value: unknown) => link.reply(String(id ?? ''), ok === true, value),

    'system.openExternal': (url: string) => {
      if (isWebUrl(url)) return shell.openExternal(url);
      return undefined;
    },
    'system.version': () => app.getVersion(),
    'system.setTheme': (theme: 'system' | 'light' | 'dark') => {
      if (theme === 'system' || theme === 'light' || theme === 'dark') {
        nativeTheme.themeSource = theme;
      }
    },
    'system.reset': async (options?: { sessions?: boolean }) => {
      stopAi();
      await player.stop().catch(() => undefined);
      if (options?.sessions) {
        await forgetKeys();
        await link.forget();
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

  // El teléfono usa esta misma tabla, pero solo lo que permite `LINK_CHANNELS`; el texto de la IA va a él, no a la ventana.
  const link = new LinkHost(
    async (channel, args, onDelta) => {
      if (channel !== 'ai.run') return (handlers[channel] as (...a: unknown[]) => unknown)(...args);
      const clean = sanitizeJob(args[0]);
      const provider = args[1] as AiProviderId;
      if (!clean || !AI_IDS.has(provider)) throw new Error(encodeBridgeError('UNSUPPORTED', 'Tarea de IA inválida.'));
      return aiRun(provider, clean, choiceOf(args[2]), String(args[3]), onDelta, ollamaRunner);
    },
    (request) => send(IPC.linkRequest, request),
    (status) => send(IPC.linkChanged, status),
  );

  let reportedMusicBrainzPause: number | undefined;
  let reportedWikidataPause: number | undefined;
  ipcMain.handle(IPC.invoke, async (event, channel: InvokeChannel, ...args: unknown[]) => {
    const frame = event.senderFrame;
    if (win.isDestroyed() || event.sender !== win.webContents || !frame || frame !== win.webContents.mainFrame ||
        !isAppUrl(frame.url, process.env.ELECTRON_RENDERER_URL, join(import.meta.dirname, '../renderer/index.html'))) {
      throw new Error(encodeBridgeError('UNSUPPORTED', 'Origen no permitido.'));
    }
    if (typeof channel !== 'string' || !Object.hasOwn(handlers, channel)) {
      throw new Error(encodeBridgeError('UNSUPPORTED', 'Canal desconocido.'));
    }
    const handler = handlers[channel] as (...a: unknown[]) => unknown;
    const isWikidata = channel.startsWith('wikidata.');
    // Una tarea de la IA cancelada (otra búsqueda, tiempo agotado) es normal: no es un error que registrar.
    const isAiRun = channel === 'ai.run';
    if (!isWikidata && !isAiRun && !channel.startsWith('musicbrainz.') && !channel.startsWith('indie.')) return handler(...args);
    try {
      return { ok: true, value: await handler(...args) } satisfies CatalogInvokeResult<unknown>;
    } catch (error) {
      // El cortacircuitos es un estado esperado. Electron registra cada excepción del
      // handler, incluso cuando la interfaz ya la captura para mostrar resultados parciales.
      const cancelled = isAiRun && decodeBridgeError(error).message === 'cancelado';
      if (isWikidata || cancelled || (!isAiRun && musicBrainzRetryAt(error) !== undefined)) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) } satisfies CatalogInvokeResult<unknown>;
      }
      throw error;
    } finally {
      const status = musicbrainz.circuitState;
      if (status.open && reportedMusicBrainzPause !== status.since) {
        reportedMusicBrainzPause = status.since;
        console.warn(`MusicBrainz: ${status.reason ?? 'servicio no disponible'}. Reintento desde ${new Date(status.retryAt!).toISOString()}.`);
      }
      if (isWikidata && wikidata.retryAt && reportedWikidataPause !== wikidata.retryAt) {
        reportedWikidataPause = wikidata.retryAt;
        console.warn(`Wikidata: pausa hasta ${new Date(wikidata.retryAt).toISOString()}.`);
      }
    }
  });

  ipcMain.on(IPC.playerViewEvent, (event, payload: { type: string }) => {
    if (player.isPlayerFrame(event.senderFrame) && typeof payload?.type === 'string') player.handleViewEvent(payload);
  });
  return { player, updater, link };
}

app.whenReady().then(() => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  mainWindow = createWindow();
  const { player, updater, link } = registerIpc(mainWindow);
  updater.start();
  link.resume();
  mainWindow.on('close', () => {
    updater.stop();
    link.stop();
    player.destroy();
    stopAi();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    // Las ventanas auxiliares (inicio de sesión, token de Spotify) no deben mantener viva la app.
    app.quit();
  });
});

app.on('child-process-gone', (_event, details) => {
  if (details.type === 'GPU' && mainWindow && !mainWindow.isDestroyed()) {
    console.warn('[atlas:main] GPU child-process-gone:', details.reason, details.exitCode);
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.invalidate();
    }, 250);
  }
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
