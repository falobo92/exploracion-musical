/**
 * Acceso con usuario y contraseña, igual en la web y en la página que sirve el computador.
 * El repositorio es público: aquí solo está la huella PBKDF2-SHA256 de «usuario\ncontraseña» iniciales, que
 * dejan de servir al cambiarlas. No lo importes desde la interfaz.
 */
export interface Credential {
  /** Usuario en minúsculas. Falta en la inicial: su huella ya lo incluye. */
  user?: string;
  salt: string;
  hash: string;
  iterations: number;
  changedAt?: number;
}

export const INITIAL_CREDENTIAL: Credential = {
  salt: '_Tb8pyZ52tCU20T50n6uTQ',
  hash: 'GK1bGLcFj4QbOrKu7cd9NNKbeusStMcVPNNMQTSDADw',
  iterations: 210_000,
};

/** Desde cuándo vale la inicial (22 de diciembre de 2026). Una contraseña guardada antes queda reemplazada por ella. */
export const INITIAL_SINCE = Date.UTC(2026, 11, 22, 20, 0);

export const MIN_PASSWORD = 8;
export const normalizeUser = (user: string) => user.trim().toLowerCase();
