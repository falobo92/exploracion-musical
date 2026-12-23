import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hostname } from 'node:os';
import { app, powerSaveBlocker } from 'electron';
import { LINK_CHANNELS, type LinkChannel, type LinkPairing, type LinkStatus, type LinkWindowRequest } from '@shared/link';
import { encodeBridgeError } from '@shared/bridge';
import { guardLink } from '@shared/linkArgs';
import type { Credential } from '@shared/access';
import { MIN_PASSWORD, normalizeUser } from '@shared/access';
import type { RelayStatus } from '@shared/relay';
import { keyring } from './aiKeys';
import { LinkCalls } from './linkCalls';
import { RelayAgent, relayLeave, relayLogin, relayUrl } from './relay';
import { checkLogin, newLogin, readLogin } from './linkLogin';
import { LinkServer, type LinkOptions } from './link';
import { SERVE_PORT, serve, tailnet, unserve, type Tailnet } from './tailscale';

/** Une el servidor del teléfono, Tailscale y lo que se guarda en este equipo. Apagado mientras no lo actives. */

type Devices = ReturnType<LinkOptions['store']['load']>;
interface Saved {
  enabled: boolean;
  keepAwake: boolean;
  devices: Devices;
  /** Sin él, valen el usuario y la contraseña iniciales. */
  login?: Credential;
  relay?: SavedRelay;
}

/** El token va cifrado con el llavero del sistema; sin llavero, en este archivo, que solo lee tu usuario. */
interface SavedRelay {
  url: string;
  user: string;
  token: string;
  encrypted: boolean;
}

const WINDOW_TIMEOUT = 15_000;
const isRelay = (raw: unknown): raw is SavedRelay => {
  const r = raw as Partial<SavedRelay> | undefined;
  return typeof r?.url === 'string' && typeof r.user === 'string' && typeof r.token === 'string';
};
const SERVER_CHANNELS = new Set<string>(LINK_CHANNELS);

export class LinkHost {
  readonly #file = () => join(app.getPath('userData'), 'phone-link.json');
  #saved: Saved;
  #server: LinkServer;
  #calls: LinkCalls;
  #relay: RelayAgent | null = null;
  #relayState: RelayStatus['state'] = 'connecting';
  #net: Tailnet = { state: 'stopped' };
  #error: string | undefined;
  #awake: number | null = null;
  #waiting = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  /** Encender y apagar van de a uno: dos clics seguidos no se cruzan. */
  #turn: Promise<unknown> = Promise.resolve();

  constructor(
    call: (channel: (typeof LINK_CHANNELS)[number], args: unknown[], onDelta: (text: string) => void) => Promise<unknown>,
    private readonly askWindow: (request: LinkWindowRequest) => void,
    private readonly onChange: (status: LinkStatus) => void,
  ) {
    this.#saved = this.#read();
    const options = {
      // Por aquí pasa todo lo que pide un teléfono, por la red privada o por la web, también lo que contesta la ventana.
      call: guardLink((channel, args, onDelta: (text: string) => void) => (SERVER_CHANNELS.has(channel) ? call(channel as (typeof LINK_CHANNELS)[number], args, onDelta) : this.#window(channel, args))),
      onBusy: () => this.#keepAwake(),
    };
    this.#calls = new LinkCalls(options);
    this.#server = new LinkServer({
      ...options,
      store: {
        load: () => this.#saved.devices,
        save: (devices) => {
          this.#saved.devices = devices;
          this.#write();
        },
      },
      uiDir: join(import.meta.dirname, '../renderer'),
      hosts: () => (this.#net.host ? [this.#net.host] : []),
      login: (user, password) => checkLogin(this.#saved.login, user, password),
      onDevices: () => this.#tell(),
    });
  }

  #read(): Saved {
    const empty: Saved = { enabled: false, keepAwake: false, devices: [] };
    try {
      if (!existsSync(this.#file())) return empty;
      const raw = JSON.parse(readFileSync(this.#file(), 'utf8')) as Partial<Saved>;
      const devices = (Array.isArray(raw.devices) ? raw.devices : []).filter((d) => typeof d?.id === 'string' && typeof d.hash === 'string' && typeof d.lastSeen === 'number');
      return { enabled: raw.enabled === true, keepAwake: raw.keepAwake === true, devices, login: readLogin(raw.login), relay: isRelay(raw.relay) ? raw.relay : undefined };
    } catch {
      return empty;
    }
  }

  #write(): void {
    try {
      const temporary = `${this.#file()}.tmp`;
      mkdirSync(dirname(temporary), { recursive: true });
      writeFileSync(temporary, JSON.stringify(this.#saved), { mode: 0o600 });
      chmodSync(temporary, 0o600);
      renameSync(temporary, this.#file());
    } catch (error) {
      console.warn('[enlace] no se pudo guardar:', error instanceof Error ? error.message : error);
    }
  }

  get #url(): string | undefined {
    return this.#net.state === 'ready' && this.#net.host && this.#server.port ? `https://${this.#net.host}:${SERVE_PORT}` : undefined;
  }

  #now(): LinkStatus {
    return {
      enabled: this.#saved.enabled,
      url: this.#url,
      tailscale: this.#net.state,
      approveUrl: this.#net.approveUrl,
      error: this.#error ?? this.#net.error,
      keepAwake: this.#saved.keepAwake,
      devices: this.#server.devices,
      user: this.#saved.login?.user,
      relay: this.#saved.relay && { url: this.#saved.relay.url, user: this.#saved.relay.user, state: this.#relayState },
    };
  }

  #tell(): LinkStatus {
    const status = this.#now();
    this.onChange(status);
    return status;
  }

  #inTurn<T>(job: () => Promise<T>): Promise<T> {
    const next = this.#turn.then(job);
    this.#turn = next.catch(() => undefined);
    return next;
  }

  /** Al abrir la app, si lo dejaste encendido. */
  resume(): void {
    if (this.#saved.enabled) void this.enable();
    void this.#openRelay();
  }

  /* ───────────── La web ───────────── */

  /** Entra en la web con tu usuario. La contraseña no se guarda: solo el token que da a cambio. */
  joinWeb(address: string, user: string, password: string): Promise<LinkStatus> {
    return this.#inTurn(async () => {
      let entered: SavedRelay;
      try {
        const url = relayUrl(address);
        const { token, user: name } = await relayLogin(url, user, password, hostname());
        const lock = await keyring();
        entered = { url, user: name, token: lock ? await lock.encrypt(token) : token, encrypted: Boolean(lock) };
      } catch (error) {
        throw new Error(encodeBridgeError('UNKNOWN', error instanceof Error ? error.message : 'No pude entrar en la web.'));
      }
      this.#closeRelay();
      this.#saved.relay = entered;
      this.#write();
      await this.#openRelay();
      return this.#tell();
    });
  }

  leaveWeb(): Promise<LinkStatus> {
    return this.#inTurn(async () => {
      const saved = this.#saved.relay;
      const token = saved && (await this.#relayToken(saved).catch(() => null));
      this.#closeRelay();
      this.#saved.relay = undefined;
      this.#write();
      // Sin conexión, el token queda olvidado aquí y muere al unir otro computador o cambiar la contraseña.
      if (saved && token) await relayLeave(saved.url, token).catch(() => undefined);
      return this.#tell();
    });
  }

  async #relayToken({ token, encrypted }: SavedRelay): Promise<string> {
    if (!encrypted) return token;
    const lock = await keyring();
    if (!lock) throw new Error('El llavero del sistema está bloqueado.');
    return lock.decrypt(token);
  }

  async #openRelay(): Promise<void> {
    const saved = this.#saved.relay;
    if (!saved) return;
    this.#relayState = 'connecting';
    let token: string;
    try {
      token = await this.#relayToken(saved);
    } catch {
      this.#relayState = 'rejected';
      this.#tell();
      return;
    }
    if (this.#saved.relay !== saved) return;
    this.#relay = new RelayAgent({
      url: saved.url,
      token,
      calls: this.#calls,
      onState: (state) => {
        if (this.#saved.relay !== saved || state === this.#relayState) return;
        this.#relayState = state;
        this.#keepAwake();
        this.#tell();
      },
    });
    this.#relay.start();
    this.#keepAwake();
  }

  #closeRelay(): void {
    this.#relay?.stop();
    this.#relay = null;
    this.#keepAwake();
  }

  status(): Promise<LinkStatus> {
    return this.#inTurn(async () => {
      // Quizá acabas de instalar o encender Tailscale: se vuelve a mirar.
      if (this.#saved.enabled && !this.#url) await this.#open();
      else if (!this.#saved.enabled) this.#net = await tailnet();
      return this.#now();
    });
  }

  enable(): Promise<LinkStatus> {
    return this.#inTurn(async () => {
      this.#saved.enabled = true;
      this.#write();
      await this.#open();
      return this.#tell();
    });
  }

  async #open(): Promise<void> {
    this.#error = undefined;
    try {
      this.#net = await serve(await this.#server.start());
    } catch (error) {
      this.#net = { state: 'error' };
      this.#error = (error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'Otra copia de Atlas Sónico ya está atendiendo a tu teléfono.' : 'No pude abrir la conexión para el teléfono.';
    }
    this.#keepAwake();
  }

  disable(): Promise<LinkStatus> {
    return this.#inTurn(async () => {
      this.#saved.enabled = false;
      this.#write();
      await this.#server.stop();
      await unserve();
      this.#keepAwake();
      return this.#tell();
    });
  }

  pair(): LinkPairing {
    if (!this.#url) throw new Error(encodeBridgeError('UNSUPPORTED', 'Primero termina de conectar Tailscale.'));
    return this.#server.pair(this.#url);
  }

  cancelPairing(): void {
    this.#server.cancelPairing();
  }

  revoke(id: string): LinkStatus {
    this.#server.revoke(id);
    return this.#now();
  }

  /** Solo desde este computador: el teléfono no puede pedirlo. */
  async setLogin(user: string, password: string): Promise<LinkStatus> {
    if (!normalizeUser(user) || user.length > 80) throw new Error(encodeBridgeError('UNKNOWN', 'Escribe un usuario.'));
    if (password.length < MIN_PASSWORD || password.length > 200) throw new Error(encodeBridgeError('UNKNOWN', `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`));
    this.#saved.login = await newLogin(user, password);
    this.#write();
    this.#server.revokeAll();
    return this.#tell();
  }

  setKeepAwake(on: boolean): LinkStatus {
    this.#saved.keepAwake = on;
    this.#write();
    this.#keepAwake();
    return this.#tell();
  }

  #keepAwake(): void {
    const want = (this.#server.port !== null || (this.#relay !== null && this.#relayState !== 'rejected')) && (this.#saved.keepAwake || this.#server.busy || this.#calls.busy);
    if (want && this.#awake === null) this.#awake = powerSaveBlocker.start('prevent-app-suspension');
    if (!want && this.#awake !== null) {
      powerSaveBlocker.stop(this.#awake);
      this.#awake = null;
    }
  }

  /** La biblioteca y la cola viven en la ventana: se le pregunta a ella. */
  #window(channel: LinkChannel, args: unknown[]): Promise<unknown> {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new Error(encodeBridgeError('UPSTREAM', 'El computador no contestó.')));
      }, WINDOW_TIMEOUT);
      const done = (run: () => void) => {
        clearTimeout(timer);
        this.#waiting.delete(id);
        run();
      };
      this.#waiting.set(id, { resolve: (value) => done(() => resolve(value)), reject: (error) => done(() => reject(error)) });
      this.askWindow({ id, channel: channel as LinkWindowRequest['channel'], args });
    });
  }

  reply(id: string, ok: boolean, value: unknown): void {
    const waiting = this.#waiting.get(id);
    if (ok) waiting?.resolve(value);
    else waiting?.reject(new Error(String(value ?? 'No se pudo.')));
  }

  /** «Restablecer la app»: ningún teléfono queda emparejado. */
  async forget(): Promise<void> {
    this.#saved.login = undefined;
    this.#write();
    this.#server.revokeAll();
    if (this.#saved.relay) await this.leaveWeb();
    if (this.#saved.enabled) await this.disable();
  }

  stop(): void {
    this.#closeRelay();
    void this.#server.stop();
    if (this.#awake !== null) powerSaveBlocker.stop(this.#awake);
    this.#awake = null;
  }
}
