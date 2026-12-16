/**
 * Preload de la vista oculta de YouTube Music (mundo aislado, con sandbox).
 * Solo informa eventos al proceso principal: fin de pista y teclas multimedia.
 */
import { ipcRenderer, webFrame } from 'electron';
import { IPC } from '@shared/bridge';

function send(type: string): void {
  ipcRenderer.send(IPC.playerViewEvent, { type });
}

function watchVideo(video: HTMLVideoElement): void {
  if ((video as HTMLVideoElement & { __atlas?: boolean }).__atlas) return;
  (video as HTMLVideoElement & { __atlas?: boolean }).__atlas = true;
  video.addEventListener('ended', () => {
    const player = document.getElementById('movie_player');
    const isAd = player?.classList.contains('ad-showing') || player?.classList.contains('ad-interrupting');
    if (!isAd) send('ended');
  });
}

const observer = new MutationObserver(() => {
  document.querySelectorAll('video').forEach((v) => watchVideo(v as HTMLVideoElement));
});

window.addEventListener('DOMContentLoaded', () => {
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.querySelectorAll('video').forEach((v) => watchVideo(v as HTMLVideoElement));
});

// Las teclas multimedia del sistema llegan al "media session" de la página.
// Redirigimos anterior/siguiente a la cola de Atlas Sónico en vez de la de YouTube Music.
window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.__atlas !== true) return;
  if (event.data.action === 'nexttrack' || event.data.action === 'previoustrack') send(event.data.action);
});

void webFrame.executeJavaScript(`(() => {
  if (!('mediaSession' in navigator) || window.__atlasMediaPatched) return;
  window.__atlasMediaPatched = true;
  const original = MediaSession.prototype.setActionHandler;
  const forward = (action) => () => window.postMessage({ __atlas: true, action }, '*');
  MediaSession.prototype.setActionHandler = function (action, handler) {
    if (action === 'nexttrack' || action === 'previoustrack') {
      return original.call(this, action, forward(action));
    }
    return original.call(this, action, handler);
  };
  try {
    navigator.mediaSession.setActionHandler('nexttrack', forward('nexttrack'));
    navigator.mediaSession.setActionHandler('previoustrack', forward('previoustrack'));
  } catch (e) {}
})()`);
