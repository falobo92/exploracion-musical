import { app, session, type Session } from 'electron';

/**
 * Una única sesión persistente para los servicios (YouTube/Google y Spotify).
 * Ahí viven las cookies de tus inicios de sesión: nunca se guardan contraseñas ni claves en la app.
 */
export const SERVICES_PARTITION = 'persist:atlas-services';

let servicesSession: Session | null = null;

/** Quita "Electron/x" y el nombre de la app del User-Agent para que Google acepte el inicio de sesión. */
export function cleanUserAgent(userAgent: string): string {
  const appToken = `${app.getName()}/${app.getVersion()}`;
  return userAgent
    .replace(appToken, '')
    .replace(/\s?Electron\/\S+/i, '')
    .replace(/\s?atlas-sonico\/\S+/i, '')
    // Como Chrome de verdad: versión reducida («Chrome/140.0.0.0»), no la exacta de Electron.
    .replace(/Chrome\/(\d+)\.[\d.]+/, 'Chrome/$1.0.0.0')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Idiomas preferidos, SIN pesos «;q=»: Electron los añade solo. Con pesos propios la cabecera salía
 * «es-CL,es;q=0.9;q=0.9,en;q=0.7;q=0.8» y el servidor de tokens de Spotify la rechazaba (400 vacío).
 */
export const ACCEPT_LANGUAGES = 'es-CL,es,en';

export function getServicesSession(): Session {
  if (servicesSession) return servicesSession;

  const ses = session.fromPartition(SERVICES_PARTITION);
  ses.setUserAgent(cleanUserAgent(ses.getUserAgent()), ACCEPT_LANGUAGES);
  ses.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(['media', 'fullscreen', 'clipboard-sanitized-write', 'notifications'].includes(permission));
  });
  servicesSession = ses;
  return ses;
}

/** Arma el header Cookie para un dominio a partir del almacén de la sesión. */
export async function cookieHeader(ses: Session, url: string): Promise<string> {
  const cookies = await ses.cookies.get({ url });
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

export async function hasCookie(ses: Session, url: string, names: string[]): Promise<boolean> {
  const cookies = await ses.cookies.get({ url });
  return cookies.some((c) => names.includes(c.name) && c.value);
}

/** Borra las cookies y datos de los dominios indicados (cerrar sesión). */
export async function clearDomains(ses: Session, domains: string[]): Promise<void> {
  const all = await ses.cookies.get({});
  await Promise.all(
    all
      .filter((c) => c.domain && domains.some((d) => c.domain!.replace(/^\./, '').endsWith(d)))
      .map((c) => {
        const host = c.domain!.replace(/^\./, '');
        const url = `${c.secure ? 'https' : 'http'}://${host}${c.path ?? '/'}`;
        return ses.cookies.remove(url, c.name).catch(() => undefined);
      }),
  );
  await Promise.all(
    domains.map((d) =>
      ses
        .clearStorageData({ origin: `https://${d}`, storages: ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage'] })
        .catch(() => undefined),
    ),
  );
}
