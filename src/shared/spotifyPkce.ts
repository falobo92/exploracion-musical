/**
 * Utilidades compartidas para el flujo opcional de Spotify OAuth 2.0 + PKCE con app propia del usuario.
 * Cumple la política de Spotify para clientes locales: dirección loopback explícita `127.0.0.1`.
 */

export const SPOTIFY_PKCE_REDIRECT_PORT = 43821;
export const SPOTIFY_PKCE_REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_PKCE_REDIRECT_PORT}/callback`;
export const SPOTIFY_PKCE_SCOPES = [
  'user-read-private',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-private',
  'playlist-modify-public',
  'user-library-read',
].join(' ');

export interface SpotifyPkceStatus {
  configured: boolean;
  connected: boolean;
  clientId: string;
  redirectUri: string;
}

/** Los Client ID de Spotify Developer son cadenas hexadecimales de 32 caracteres. */
export function normalizeSpotifyClientId(raw: string): string {
  return raw.trim().replace(/\s+/g, '');
}

export function isValidSpotifyClientId(raw: string): boolean {
  return /^[a-f0-9]{32}$/i.test(normalizeSpotifyClientId(raw));
}

export function buildSpotifyAuthorizeUrl(params: {
  clientId: string;
  codeChallenge: string;
  state: string;
  redirectUri?: string;
}): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: normalizeSpotifyClientId(params.clientId),
    scope: SPOTIFY_PKCE_SCOPES,
    redirect_uri: params.redirectUri ?? SPOTIFY_PKCE_REDIRECT_URI,
    state: params.state,
    code_challenge_method: 'S256',
    code_challenge: params.codeChallenge,
  });
  return `https://accounts.spotify.com/authorize?${query.toString()}`;
}
