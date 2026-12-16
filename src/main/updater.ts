/**
 * Actualizaciones automáticas: busca versiones nuevas en las «Releases» de GitHub del proyecto
 * (públicas, sin claves), las descarga en segundo plano y las instala al reiniciar o al cerrar.
 */
import { app } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateState } from '@shared/types';

const { autoUpdater } = electronUpdater;

const FIRST_CHECK_MS = 10_000;
const EVERY_MS = 4 * 60 * 60 * 1000;

function friendlyError(error: unknown): string | null {
  const text = error instanceof Error ? error.message : String(error);
  // Sin versiones publicadas todavía: no es un problema, solo no hay nada que instalar.
  if (/No published versions|Unable to find latest version|HttpError: 404/i.test(text)) return null;
  if (/ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|net::ERR_|socket hang up|ECONNREFUSED/i.test(text)) {
    return 'No pude conectar con GitHub para buscar actualizaciones. Lo intento de nuevo más tarde.';
  }
  if (/sha512 checksum mismatch|signature/i.test(text)) return 'La descarga de la versión nueva llegó dañada. La vuelvo a intentar más tarde.';
  return 'No pude buscar actualizaciones. Lo intento de nuevo más tarde.';
}

export function updatesSupported(): boolean {
  if (!app.isPackaged) return false;
  if (process.platform === 'win32') return true;
  // En Linux solo el AppImage puede reemplazarse a sí mismo.
  return process.platform === 'linux' && Boolean(process.env.APPIMAGE);
}

export class Updater {
  #state: UpdateState;
  #timer: NodeJS.Timeout | null = null;
  #checking: Promise<UpdateState> | null = null;

  constructor(private readonly notify: (state: UpdateState) => void) {
    this.#state = { status: updatesSupported() ? 'idle' : 'unsupported', version: app.getVersion() };
    if (this.#state.status === 'unsupported') return;

    autoUpdater.logger = null;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on('update-available', (info) => this.#set({ status: 'downloading', available: info.version, progress: 0, error: undefined }));
    autoUpdater.on('update-not-available', () => this.#set({ status: 'current', available: undefined, progress: undefined, error: undefined }));
    autoUpdater.on('download-progress', (p) => this.#set({ status: 'downloading', progress: Math.round(p.percent) }));
    autoUpdater.on('update-downloaded', (info) => this.#set({ status: 'ready', available: info.version, progress: 100, error: undefined }));
    autoUpdater.on('error', (error) => {
      // Una versión ya descargada sigue lista aunque falle una búsqueda posterior.
      if (this.#state.status === 'ready') return;
      const message = friendlyError(error);
      this.#set(message ? { status: 'error', error: message, progress: undefined } : { status: 'current', error: undefined });
    });
  }

  /** Primera búsqueda poco después de abrir y luego cada pocas horas. */
  start(): void {
    if (this.#state.status === 'unsupported' || this.#timer) return;
    setTimeout(() => void this.check(), FIRST_CHECK_MS);
    this.#timer = setInterval(() => void this.check(), EVERY_MS);
  }

  state(): UpdateState {
    return this.#state;
  }

  check(): Promise<UpdateState> {
    const { status } = this.#state;
    if (status === 'unsupported' || status === 'ready' || status === 'downloading') return Promise.resolve(this.#state);
    if (this.#checking) return this.#checking;
    this.#set({ status: 'checking', error: undefined, checkedAt: Date.now() });
    this.#checking = autoUpdater
      .checkForUpdates()
      .then(() => undefined)
      .catch(() => undefined) // el evento «error» ya actualizó el estado
      .then(() => {
        this.#checking = null;
        if (this.#state.status === 'checking') this.#set({ status: 'current' });
        return this.#state;
      });
    return this.#checking;
  }

  /** Cierra la app, instala la versión descargada y vuelve a abrirla. */
  install(): void {
    if (this.#state.status !== 'ready') return;
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  #set(patch: Partial<UpdateState>): void {
    this.#state = { ...this.#state, ...patch };
    this.notify(this.#state);
  }
}
