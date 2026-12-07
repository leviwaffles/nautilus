// Runs inside every web page (isolated world). Kept small on purpose.
const { ipcRenderer } = require('electron');

// Mouse back/forward buttons.
window.addEventListener('mouseup', (e) => {
  if (e.button === 3) { e.preventDefault(); ipcRenderer.sendToHost('nav', 'back'); }
  if (e.button === 4) { e.preventDefault(); ipcRenderer.sendToHost('nav', 'forward'); }
}, true);
