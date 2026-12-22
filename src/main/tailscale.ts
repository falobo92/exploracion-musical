import { execFile } from 'node:child_process';
import type { TailscaleState } from '@shared/link';

/**
 * Tailscale es quien lleva el teléfono hasta aquí: una red privada solo con tus aparatos, cifrada de punta a
 * punta. `tailscale serve` pone delante un https con certificado de verdad, visible nada más que dentro de ella.
 */

/** Un puerto propio: el 443 puede tener ya otra cosa tuya publicada. */
export const SERVE_PORT = 8443;

export interface Tailnet {
  state: TailscaleState;
  host?: string;
  approveUrl?: string;
  error?: string;
}

export type Exec = (args: string[], timeoutMs: number) => Promise<{ code: number | string; stdout: string; stderr: string }>;

const exec: Exec = (args, timeoutMs) =>
  new Promise((resolve) => {
    execFile('tailscale', args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ code: error ? ((error as NodeJS.ErrnoException).code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });

/** ¿Está Tailscale, con sesión y encendido? El nombre es el de este equipo en tu red. */
export async function tailnet(run: Exec = exec): Promise<Tailnet> {
  const out = await run(['status', '--json'], 6000);
  if (out.code === 'ENOENT') return { state: 'missing' };
  let status: { BackendState?: string; Self?: { DNSName?: string } };
  try {
    status = JSON.parse(out.stdout) as typeof status;
  } catch {
    return { state: 'stopped' };
  }
  if (status.BackendState === 'NeedsLogin' || status.BackendState === 'NoState') return { state: 'signedOut' };
  if (status.BackendState !== 'Running') return { state: 'stopped' };
  const host = status.Self?.DNSName?.replace(/\.$/, '').toLowerCase();
  return host && /^[a-z0-9.-]+\.ts\.net$/.test(host) ? { state: 'ready', host } : { state: 'needsHttps' };
}

/** Lo que `tailscale serve` contesta cuando falta un permiso, y qué hay que hacer. */
export function serveProblem(text: string): Tailnet {
  const approveUrl = /https:\/\/login\.tailscale\.com\/\S+/.exec(text)?.[0];
  if (/access denied|permission denied|operator|must be root|sudo/i.test(text)) return { state: 'needsPermission' };
  if (approveUrl || /serve is not enabled|https.*(disabled|not enabled|enable)|enable https/i.test(text)) return { state: 'needsHttps', approveUrl };
  return { state: 'error', error: text.trim().split('\n').at(-1)?.slice(0, 200) || 'Tailscale no pudo publicar la app en tu red.' };
}

/** Publica el puerto local en tu red privada (nunca en internet: eso sería `funnel`). */
export async function serve(port: number, run: Exec = exec): Promise<Tailnet> {
  const net = await tailnet(run);
  if (net.state !== 'ready') return net;
  const out = await run(['serve', '--bg', `--https=${SERVE_PORT}`, `http://127.0.0.1:${port}`], 12_000);
  return out.code === 0 ? net : { ...serveProblem(`${out.stdout}\n${out.stderr}`), host: net.host };
}

export async function unserve(run: Exec = exec): Promise<void> {
  await run(['serve', `--https=${SERVE_PORT}`, 'off'], 8000);
}
