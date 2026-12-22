/**
 * Preload de la vista oculta de YouTube Music (mundo aislado, con sandbox).
 * Solo informa eventos al proceso principal: cambios del vídeo, fin de pista y teclas multimedia.
 */
import { ipcRenderer, webFrame } from 'electron';
import { IPC } from '@shared/bridge';

function send(type: string): void {
  ipcRenderer.send(IPC.playerViewEvent, { type });
}

function isAd(): boolean {
  const player = document.getElementById('movie_player');
  return Boolean(player?.classList.contains('ad-showing') || player?.classList.contains('ad-interrupting'));
}

// Un clic en el vídeo pausa o sigue. La página responde dos veces y se anula sola: se resuelve aquí.
document.addEventListener('click', (event) => {
  const video = event.target;
  if (!(video instanceof HTMLVideoElement) || isAd()) return;
  event.stopImmediatePropagation();
  if (video.paused) void video.play().catch(() => undefined);
  else video.pause();
}, true);

// Se avisa al momento en vez de esperar la consulta periódica. Los eventos de vídeo no burbujean: se capturan.
// YouTube no se da por «sonando» con `playing`, sino cuando el tiempo avanza: ese primer avance también se avisa.
let starting = false;
for (const type of ['playing', 'pause', 'waiting', 'seeked', 'loadeddata', 'timeupdate', 'ended']) {
  document.addEventListener(type, (event) => {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement)) return;
    if (type === 'playing') starting = true;
    if (type === 'timeupdate') {
      if (!starting || !video.currentTime) return;
      starting = false;
    }
    if (type === 'ended' && !isAd()) send('ended');
    // La pausa que precede al final no es una pausa.
    else if (type !== 'pause' || !video.ended) send('state');
  }, true);
}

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
