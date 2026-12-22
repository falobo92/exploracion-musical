// Lo que en el iPhone pone WebKit: el canal hacia la capa nativa.
const { ipcRenderer } = require('electron');
const atlas = location.protocol === 'atlas:';
window.webkit = {
  messageHandlers: atlas
    ? { atlas: { postMessage: (call) => ipcRenderer.invoke('native', JSON.parse(JSON.stringify(call))).catch((e) => Promise.reject(new Error(String(e.message).replace(/^Error invoking remote method 'native': (Error: )?/, '')))) } }
    : { atlasPlayer: { postMessage: (message) => ipcRenderer.send('player', JSON.parse(JSON.stringify(message))) } },
};
