import { pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { INITIAL_CREDENTIAL, normalizeUser, type Credential } from '@shared/access';

/** Usuario y contraseña de la página que este computador sirve al teléfono. Solo se guarda su huella. */

const pbkdf2Async = promisify(pbkdf2);
const derive = (user: string, password: string, { salt, iterations }: Pick<Credential, 'salt' | 'iterations'>) => pbkdf2Async(`${normalizeUser(user)}\n${password}`, salt, iterations, 32, 'sha256');

export async function checkLogin(credential: Credential | undefined, user: string, password: string): Promise<boolean> {
  const wanted = credential ?? INITIAL_CREDENTIAL;
  const [given, stored] = [await derive(user, password, wanted), Buffer.from(wanted.hash, 'base64url')];
  return given.length === stored.length && timingSafeEqual(given, stored);
}

export async function newLogin(user: string, password: string): Promise<Credential> {
  const base = { salt: randomBytes(16).toString('base64url'), iterations: 210_000 };
  return { user: normalizeUser(user), ...base, hash: (await derive(user, password, base)).toString('base64url'), changedAt: Date.now() };
}

/** Lo leído del disco: algo a medias vuelve a la inicial en vez de dejarte fuera. */
export function readLogin(raw: unknown): Credential | undefined {
  const c = raw as Partial<Credential> | undefined;
  return c && typeof c.user === 'string' && typeof c.salt === 'string' && typeof c.hash === 'string' && Number.isInteger(c.iterations) ? (c as Credential) : undefined;
}
