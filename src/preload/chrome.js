// Bridge between the browser UI (renderer) and the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (fn) => {
  const h = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('api', {
  pagePreload: 'file:///' + require('path').join(__dirname, 'page.js').replace(/\\/g, '/'),
  win: (action) => ipcRenderer.send('win', action),
  winInfo: () => ipcRenderer.invoke('win-info'),
  newWindow: (opts) => ipcRenderer.send('new-window', opts),
  tearOut: (tab, x, y) => ipcRenderer.send('tear-out', { tab, x, y }),
  cursorOutside: () => ipcRenderer.invoke('cursor-outside'),
  devtools: (guestId) => ipcRenderer.send('devtools', guestId),
  clipboardWrite: (t) => ipcRenderer.send('clipboard-write', t),
  clipboardRead: () => ipcRenderer.invoke('clipboard-read'),

  storeRead: (name, fallback) => ipcRenderer.invoke('store-read', name, fallback),
  storeWrite: (name, value) => ipcRenderer.send('store-write', name, value),
  settingsRead: () => ipcRenderer.invoke('settings-read'),
  settingsWrite: (patch) => ipcRenderer.send('settings-write', patch),

  historyAdd: (entry) => ipcRenderer.send('history-add', entry),
  historyTitle: (entry) => ipcRenderer.send('history-title', entry),
  historyRead: (opts) => ipcRenderer.invoke('history-read', opts),
  historyRemove: (at) => ipcRenderer.send('history-remove', at),
  historyClear: (opts) => ipcRenderer.send('history-clear', opts),

  sessionUpdate: (state) => ipcRenderer.send('session-update', state),
  closedPush: (tab) => ipcRenderer.send('closed-push', tab),
  closedPop: () => ipcRenderer.invoke('closed-pop'),

  downloadsList: () => ipcRenderer.invoke('downloads-list'),
  downloadCancel: (id) => ipcRenderer.send('download-cancel', id),
  downloadPause: (id) => ipcRenderer.send('download-pause', id),
  downloadOpen: (p) => ipcRenderer.send('download-open', p),
  downloadShow: (p) => ipcRenderer.send('download-show', p),
  downloadRemove: (id) => ipcRenderer.send('download-remove', id),
  downloadsClear: () => ipcRenderer.send('downloads-clear'),
  downloadDrag: (p) => ipcRenderer.send('download-drag', p),

  permissionAnswer: (a) => ipcRenderer.send('permission-answer', a),
  invoke: (channel, ...args) => ipcRenderer.invoke('feature:' + channel, ...args),
  send: (channel, ...args) => ipcRenderer.send('feature:' + channel, ...args),
  filePath: (file) => webUtils.getPathForFile(file),
  perfMetrics: () => ipcRenderer.send('perf-metrics'),
  log: (...parts) => ipcRenderer.send('ui-log', ...parts.map(String)),

  onCommand: on('command'),
  onOpenUrl: on('open-url'),
  onWindowState: on('window-state'),
  onDownload: on('download-update'),
  onDownloadStarted: on('download-started'),
  onSettings: on('settings-changed'),
  onStoreChanged: on('store-changed'),
  onPermission: on('permission-request'),
  onFeature: on('feature-event')
});
