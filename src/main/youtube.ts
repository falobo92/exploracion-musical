import type { Session } from 'electron';
import { YouTubeService as Service } from '@shared/youtubeService';
import { cookieHeader, hasCookie } from './session';

const YT_URL = 'https://www.youtube.com';
const AUTH_COOKIES = ['SAPISID', '__Secure-3PAPISID'];

/** YouTube con tu sesión iniciada en la app: las cookies viven en Electron y se renuevan solas. */
export class YouTubeService extends Service {
  constructor(ses: Session) {
    super({
      isLoggedIn: () => hasCookie(ses, YT_URL, AUTH_COOKIES),
      cookie: () => cookieHeader(ses, YT_URL),
      userAgent: () => ses.getUserAgent(),
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : null;
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const headers = new Headers(init?.headers ?? request?.headers);
        headers.delete('cookie');
        const timeout = AbortSignal.timeout(10_000);
        const signal = init?.signal ?? request?.signal;
        return ses.fetch(url, {
          signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
          method: init?.method ?? request?.method ?? 'GET',
          headers,
          body: init?.body ?? undefined,
          redirect: init?.redirect ?? 'follow',
          credentials: 'include',
        });
      }) as typeof fetch,
      anonymousFetch: ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) })) as typeof fetch,
      onChange: (listener) => {
        ses.cookies.on('changed', (_event, cookie) => {
          if (cookie.domain?.includes('youtube.com') && AUTH_COOKIES.includes(cookie.name)) listener();
        });
      },
    });
  }
}
