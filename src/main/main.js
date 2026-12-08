// Main process: windows, tabs' web contents, shortcuts, persistence and the bits
// of the browser that need Node (downloads, import, default browser, ad blocking).
const { app, BrowserWindow, ipcMain, session, shell, dialog, screen, Menu, nativeImage, clipboard, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const { APP_NAME } = require('./brand');
const log = require('./log');
const T0 = Date.now();
const perf = (what) => { if (process.env.MB_PERF) log('PERF-MAIN', what, (Date.now() - T0) + 'ms'); };
perf('main.js loaded');

const PAPER = '#FCFBF4';

// ---------- settings ----------
const DEFAULT_SETTINGS = {
  engine: 'duckduckgo',
  restore: true,
  adblock: true,
  sleep: true,
  zoomSite: true,
  smooth: true,
  spell: true,
  autofill: true,
  askSave: false,
  suggest: true,
  downloadDir: ''
};
if (process.env.MB_PROFILE) app.setPath('userData', process.env.MB_PROFILE);
function settings() { return { ...DEFAULT_SETTINGS, ...store.read('settings', {}) }; }

if (settings().smooth) app.commandLine.appendSwitch('enable-smooth-scrolling');
app.setName(APP_NAME);
// Look like plain Chrome to sites, so sign-in pages and web apps don't refuse us.
app.userAgentFallback = app.userAgentFallback.replace(/ Electron\/\S+/, '').replace(new RegExp(' ' + APP_NAME.replace(/[^a-z0-9-]/gi, '.') + '\\/\\S+', 'i'), '');
nativeTheme.themeSource = 'light';
Menu.setApplicationMenu(null);

// One instance: links opened from other apps land in the running browser.
if (!app.requestSingleInstanceLock()) { app.quit(); }

const windows = new Map(); // webContents id of the window UI -> { win, private, state }

function broadcast(channel, payload) {
  for (const { win } of windows.values()) if (!win.isDestroyed()) win.webContents.send(channel, payload);
}

function urlArgs(argv) {
  return argv.slice(1).filter((a) => /^(https?|file):/i.test(a) || /\.(html?|pdf|svg|png|jpe?g|gif|webp)$/i.test(a));
}

function createWindow({ tabs = null, active = 0, isPrivate = false, bounds = null, maximized = false } = {}) {
  const b = bounds || { width: 1280, height: 791 };
  const win = new BrowserWindow({
    ...b,
    minWidth: 610,
    minHeight: 377,
    frame: false,
    show: false,
    backgroundColor: PAPER,
    title: APP_NAME,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'chrome.js'),
      webviewTag: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  const id = win.webContents.id;
  const partition = isPrivate ? 'private-' + Date.now() : 'persist:main';
  windows.set(id, { win, isPrivate, partition, state: { tabs: tabs || [], active } });
  if (isPrivate) setupSession(session.fromPartition(partition), true);

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), {
    query: { private: isPrivate ? '1' : '0', partition, boot: JSON.stringify({ tabs, active }) }
  });
  win.once('ready-to-show', () => { perf('ready-to-show'); if (maximized) win.maximize(); win.show(); });
  if (process.env.MB_PERF) {
    win.webContents.once('did-finish-load', () => perf('ui did-finish-load'));
    ipcMain.removeAllListeners('perf-metrics');
    ipcMain.on('perf-metrics', () => {
      const m = app.getAppMetrics();
      const mb = m.reduce((s, p) => s + (p.memory ? p.memory.workingSetSize : 0), 0) / 1024;
      log('PERF-MAIN metrics', m.length + ' processes', Math.round(mb) + ' MB', m.map((p) => p.type + ':' + Math.round((p.memory ? p.memory.workingSetSize : 0) / 1024) + 'MB/' + p.cpu.percentCPUUsage.toFixed(1) + '%').join(' '));
    });
  }
  win.on('maximize', () => win.webContents.send('window-state', { maximized: true }));
  win.on('unmaximize', () => win.webContents.send('window-state', { maximized: false }));
  win.on('enter-full-screen', () => win.webContents.send('window-state', { fullscreen: true }));
  win.on('leave-full-screen', () => win.webContents.send('window-state', { fullscreen: false }));
  win.on('app-command', (e, cmd) => {
    if (cmd === 'browser-backward') win.webContents.send('command', 'back');
    if (cmd === 'browser-forward') win.webContents.send('command', 'forward');
  });
  win.on('close', () => { saveSession(); });
  win.on('closed', () => { windows.delete(id); if (windows.size) saveSession(); });
  win.webContents.on('before-input-event', (e, input) => handleShortcut(e, input, win));
  watchWindow(win);
  // Development aid: MB_SHOT=file.png captures the window (after running MB_SHOT_JS in the UI, if set).
  if (process.env.MB_SHOT && windows.size === 1) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      try {
        if (process.env.MB_SHOT_JS) await win.webContents.executeJavaScript(process.env.MB_SHOT_JS);
        await new Promise((r) => setTimeout(r, +(process.env.MB_SHOT_WAIT || 1500)));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.MB_SHOT, img.toPNG());
      } catch (e) { console.error('shot failed', e); }
      if (!process.env.MB_SHOT_KEEP) app.exit(0);
    }, +(process.env.MB_SHOT_DELAY || 2500)));
  }
  return win;
}

// ---------- watchdog: log hangs and crashes, and bring a stuck window back ----------
// If the browser UI stops answering for 13 seconds it is reloaded; the session is
// saved continuously, so its tabs come back. A crashed UI is reloaded at once.
function watchWindow(win) {
  const wc = win.webContents;
  let timer = null;
  const recover = (why) => {
    if (win.isDestroyed()) return;
    log('recover', why);
    try { wc.forcefullyCrashRenderer(); } catch (e) {}
    setTimeout(() => { if (!win.isDestroyed()) wc.reload(); }, 233);
  };
  wc.on('unresponsive', () => {
    log('ui unresponsive');
    clearTimeout(timer);
    timer = setTimeout(() => recover('ui unresponsive for 13s'), 13000);
  });
  wc.on('responsive', () => { log('ui responsive again'); clearTimeout(timer); timer = null; });
  wc.on('render-process-gone', (_e, d) => {
    log('ui renderer gone', d);
    clearTimeout(timer);
    if (d.reason !== 'clean-exit' && !win.isDestroyed()) setTimeout(() => { if (!win.isDestroyed()) wc.reload(); }, 233);
  });
  wc.on('preload-error', (_e, p, err) => log('preload error', p, String(err && err.stack || err)));
  wc.on('console-message', (e) => { if (e.level === 'error') log('ui console', e.message, String(e.sourceId).split('?')[0] + ':' + e.lineNumber); });
}
app.on('child-process-gone', (_e, d) => log('child process gone', d));
ipcMain.on('ui-log', (_e, ...parts) => log('ui', ...parts));

// ---------- shortcuts (work whether the page or the browser UI has focus) ----------
function shortcutFor(input) {
  if (input.type !== 'keyDown') return null;
  const k = (input.key || '').toLowerCase();
  const c = input.control, s = input.shift, a = input.alt;
  if (c && !a) {
    if (k === 't' && s) return 'reopen-tab';
    if (k === 't') return 'new-tab';
    if (k === 'w' || k === 'f4') return 'close-tab';
    if (k === 'n' && s) return 'private-window';
    if (k === 'n') return 'new-window';
    if (k === 'tab') return s ? 'prev-tab' : 'next-tab';
    if (k === 'pagedown') return 'next-tab';
    if (k === 'pageup') return 'prev-tab';
    if (/^[1-9]$/.test(k) && !s) return 'tab-' + k;
    if (k === 'l') return 'focus-address';
    if (k === 'f') return 'find';
    if (k === '=' || k === '+') return 'zoom-in';
    if (k === '-' || k === '_') return 'zoom-out';
    if (k === '0') return 'zoom-reset';
    if (k === 'p') return 'print';
    if (k === 'd') return 'bookmark';
    if (k === 'r') return s ? 'hard-reload' : 'reload';
    if (k === 'h') return 'panel-history';
    if (k === 'j') return 'panel-downloads';
    if (k === 'o' && s) return 'panel-bookmarks';
    if (k === ',') return 'panel-settings';
    if (k === '/') return 'panel-shortcuts';
    if (k === 'v' && s) return 'paste-go';
  }
  if (a && !c) {
    if (k === 'arrowleft') return 'back';
    if (k === 'arrowright') return 'forward';
    if (k === 'd') return 'focus-address';
    if (k === 'home') return 'home';
  }
  if (!c && !a) {
    if (k === 'f5') return s ? 'hard-reload' : 'reload';
    if (k === 'f6') return 'focus-address';
    if (k === 'f9') return 'reader';
    if (k === 'f11') return 'fullscreen';
    if (k === 'f12') return 'devtools';
    if (k === 'browserback') return 'back';
    if (k === 'browserforward') return 'forward';
  }
  return null;
}

function handleShortcut(e, input, win) {
  if (input.type === 'keyDown' && input.key === 'Escape') { win.webContents.send('command', 'escape'); return; }
  const cmd = shortcutFor(input);
  if (!cmd) return;
  // Paste-and-go only applies while the address bar is focused, so let the UI decide.
  e.preventDefault();
  win.webContents.send('command', cmd);
}

// ---------- pages inside <webview> ----------
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (_ev, webPreferences, params) => {
    webPreferences.preload = path.join(__dirname, '..', 'preload', 'page.js');
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.plugins = true; // built-in PDF viewer
    delete webPreferences.preloadURL;
    if (!/^(https?:|file:|about:|data:|chrome-extension:|blob:)/.test(params.src || 'about:blank')) params.src = 'about:blank';
  });

  contents.on('did-attach-webview', (_ev, guest) => {
    const host = contents;
    const win = BrowserWindow.fromWebContents(host);
    guest.on('unresponsive', () => log('page unresponsive', guest.getURL()));
    guest.on('responsive', () => log('page responsive again', guest.getURL()));
    guest.on('render-process-gone', (_e, d) => log('page renderer gone', guest.getURL(), d));
    guest.setWindowOpenHandler(({ url, disposition, features }) => {
      host.send('open-url', { url, disposition, features, from: guest.id });
      return { action: 'deny' };
    });
    guest.on('before-input-event', (e, input) => { if (win) handleShortcut(e, input, win); });
    guest.on('zoom-changed', (_x, dir) => host.send('command', dir === 'in' ? 'zoom-in' : 'zoom-out'));
  });
});

// ---------- session, permissions, downloads ----------
const sessionsReady = new WeakSet();
function setupSession(ses, isPrivate) {
  if (sessionsReady.has(ses)) return;
  sessionsReady.add(ses);
  ses.setSpellCheckerEnabled(settings().spell);
  try { ses.setSpellCheckerLanguages(['en-US']); } catch (e) { /* not supported on some builds */ }

  // Per-site permissions: remembered choices win, otherwise ask the window.
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const safe = ['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'window-management'];
    if (safe.includes(permission)) return callback(true);
    let host = '';
    try { host = new URL(details.requestingUrl || wc.getURL()).host; } catch (e) { return callback(false); }
    const perms = store.read('permissions', {});
    const saved = perms[host] && perms[host][permission];
    if (saved === 'allow') return callback(true);
    if (saved === 'block') return callback(false);
    // Notifications and location are denied without asking. The site is listed in
    // Settings › Site permissions as blocked, where one click allows it.
    if (permission === 'notifications' || permission === 'geolocation') {
      if (!isPrivate) {
        const all = store.read('permissions', {});
        all[host] = { ...(all[host] || {}), [permission]: 'block' };
        store.write('permissions', all);
        broadcast('store-changed', { name: 'permissions', value: all });
      }
      return callback(false);
    }
    const hostWc = wc.hostWebContents;
    if (!hostWc) return callback(false);
    const reqId = 'perm' + Date.now() + Math.random();
    pendingPerms.set(reqId, { callback, host, permission, remember: !isPrivate });
    hostWc.send('permission-request', { id: reqId, host, permission, guestId: wc.id });
  });
  ses.setPermissionCheckHandler((wc, permission, origin) => {
    let host = '';
    try { host = new URL(origin).host; } catch (e) { return false; }
    const perms = store.read('permissions', {});
    const saved = perms[host] && perms[host][permission];
    if (saved === 'block') return false;
    if (permission === 'notifications' || permission === 'geolocation') return saved === 'allow';
    return true;
  });

  ses.on('will-download', (_e, item, wc) => onDownload(item, wc, isPrivate));
  require('./features').setupSession(ses, { settings, store, isPrivate });
}

const pendingPerms = new Map();
ipcMain.on('permission-answer', (_e, { id, allow, remember }) => {
  const p = pendingPerms.get(id);
  if (!p) return;
  pendingPerms.delete(id);
  if (remember && p.remember) {
    const perms = store.read('permissions', {});
    perms[p.host] = { ...(perms[p.host] || {}), [p.permission]: allow ? 'allow' : 'block' };
    store.write('permissions', perms);
  }
  p.callback(!!allow);
});

// Downloads
const liveDownloads = new Map();
function uniquePath(dir, name) {
  const ext = path.extname(name), base = path.basename(name, ext);
  let p = path.join(dir, name), n = 1;
  while (fs.existsSync(p)) p = path.join(dir, `${base} (${n++})${ext}`);
  return p;
}
function downloadsList() { return store.read('downloads', []); }
function onDownload(item, wc, isPrivate) {
  const s = settings();
  const dir = s.downloadDir || app.getPath('downloads');
  if (!s.askSave) item.setSavePath(uniquePath(dir, item.getFilename()));
  const id = 'd' + Date.now() + Math.floor(Math.random() * 1e4);
  const rec = { id, name: item.getFilename(), url: item.getURL(), path: '', received: 0, total: item.getTotalBytes(), state: 'progressing', at: Date.now(), isPrivate };
  liveDownloads.set(id, item);
  if (wc && wc.hostWebContents) wc.hostWebContents.send('download-started', wc.id);
  const push = () => { rec.path = item.getSavePath() || rec.path; rec.name = rec.path ? path.basename(rec.path) : rec.name; broadcast('download-update', rec); };
  push();
  item.on('updated', (_e, state) => {
    rec.received = item.getReceivedBytes();
    rec.total = item.getTotalBytes();
    rec.state = item.isPaused() ? 'paused' : state;
    push();
  });
  item.once('done', (_e, state) => {
    rec.state = state;
    rec.received = item.getReceivedBytes();
    liveDownloads.delete(id);
    push();
    if (!isPrivate && state !== 'cancelled') {
      const list = downloadsList().filter((d) => d.id !== id);
      list.unshift({ ...rec });
      store.write('downloads', list.slice(0, 233));
    }
  });
}
ipcMain.handle('downloads-list', () => downloadsList());
ipcMain.on('download-cancel', (_e, id) => { const it = liveDownloads.get(id); if (it) it.cancel(); });
ipcMain.on('download-pause', (_e, id) => { const it = liveDownloads.get(id); if (it) (it.isPaused() ? it.resume() : it.pause()); });
ipcMain.on('download-open', (_e, p) => { if (p && fs.existsSync(p)) shell.openPath(p); });
ipcMain.on('download-show', (_e, p) => { if (p && fs.existsSync(p)) shell.showItemInFolder(p); else shell.openPath(settings().downloadDir || app.getPath('downloads')); });
ipcMain.on('download-remove', (_e, id) => { store.write('downloads', downloadsList().filter((d) => d.id !== id)); });
ipcMain.on('downloads-clear', () => { store.write('downloads', []); });
ipcMain.on('download-drag', async (e, p) => {
  if (!p || !fs.existsSync(p)) return;
  let icon;
  try { icon = await app.getFileIcon(p, { size: 'normal' }); } catch (x) { icon = nativeImage.createEmpty(); }
  e.sender.startDrag({ file: p, icon });
});

// ---------- window controls and windows ----------
function senderWin(e) { return BrowserWindow.fromWebContents(e.sender); }
ipcMain.on('win', (e, action) => {
  const win = senderWin(e);
  if (!win) return;
  if (action === 'min') win.minimize();
  if (action === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
  if (action === 'close') win.close();
  if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen());
});
ipcMain.handle('win-info', (e) => {
  const w = windows.get(e.sender.id);
  const win = senderWin(e);
  return { isPrivate: !!(w && w.isPrivate), maximized: win ? win.isMaximized() : false, version: app.getVersion(), name: APP_NAME };
});
ipcMain.on('new-window', (e, opts) => { createWindow(opts || {}); });
ipcMain.on('tear-out', (e, { tab, x, y }) => {
  const src = windows.get(e.sender.id);
  const win = createWindow({ tabs: [tab], active: 0, isPrivate: src && src.isPrivate, bounds: { x: Math.round(x - 144), y: Math.round(y - 17), width: 1024, height: 633 } });
  return win;
});
ipcMain.handle('cursor-outside', (e) => {
  const win = senderWin(e);
  if (!win) return null;
  const pt = screen.getCursorScreenPoint();
  const b = win.getBounds();
  const inside = pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height;
  return inside ? null : pt;
});
ipcMain.on('devtools', (e, guestId) => {
  const { webContents } = require('electron');
  const wc = guestId ? webContents.fromId(guestId) : e.sender;
  if (wc) wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'detach' });
});
ipcMain.on('clipboard-write', (_e, text) => clipboard.writeText(String(text || '')));
ipcMain.handle('clipboard-read', () => clipboard.readText());

// ---------- persistence: settings, bookmarks, history, session, closed tabs, zoom ----------
ipcMain.handle('store-read', (_e, name, fallback) => store.read(name, fallback));
ipcMain.on('store-write', (e, name, value) => {
  const allowed = ['bookmarks', 'zoom', 'autofill', 'permissions', 'extensions', 'engines'];
  if (allowed.includes(name)) { store.write(name, value); broadcast('store-changed', { name, value, from: e.sender.id }); }
});
ipcMain.handle('settings-read', () => settings());
ipcMain.on('settings-write', (e, patch) => {
  const next = { ...settings(), ...patch };
  store.write('settings', next);
  if ('spell' in patch) for (const w of windows.values()) session.fromPartition(w.partition).setSpellCheckerEnabled(!!patch.spell);
  require('./features').onSettings(next, patch);
  broadcast('settings-changed', next);
});

// History: capped list, newest first; private windows never write.
ipcMain.on('history-add', (e, entry) => {
  const w = windows.get(e.sender.id);
  if (w && w.isPrivate) return;
  if (!entry || !/^https?:|^file:/.test(entry.url || '')) return;
  const list = store.read('history', []);
  const now = Date.now();
  const last = list[0];
  if (last && last.url === entry.url && now - last.at < 60000) { last.title = entry.title || last.title; last.at = now; }
  else list.unshift({ url: entry.url, title: entry.title || entry.url, at: now });
  if (list.length > 10946) list.length = 10946;
  store.write('history', list);
});
ipcMain.on('history-title', (e, { url, title }) => {
  const w = windows.get(e.sender.id);
  if (w && w.isPrivate) return;
  const list = store.read('history', []);
  const hit = list.find((h) => h.url === url);
  if (hit && title) { hit.title = title; store.write('history', list); }
});
ipcMain.handle('history-read', (_e, { query = '', limit = 89 } = {}) => {
  const list = store.read('history', []);
  if (!query) return list.slice(0, limit);
  const q = query.toLowerCase();
  return list.filter((h) => (h.title + ' ' + h.url).toLowerCase().includes(q)).slice(0, limit);
});
ipcMain.on('history-remove', (_e, at) => store.write('history', store.read('history', []).filter((h) => h.at !== at)));
ipcMain.on('history-clear', async (_e, { range = 'all' } = {}) => {
  const cutoff = range === 'hour' ? Date.now() - 3600e3 : range === 'day' ? Date.now() - 86400e3 : 0;
  store.write('history', cutoff ? store.read('history', []).filter((h) => h.at < cutoff) : []);
  if (range === 'all') {
    const ses = session.fromPartition('persist:main');
    await ses.clearCache();
    await ses.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'cachestorage', 'serviceworkers'] });
  }
});

// Session restore: each window reports its tabs; saved on change and on quit.
function saveSession() {
  const list = [];
  for (const w of windows.values()) {
    if (w.isPrivate || w.win.isDestroyed()) continue;
    const tabs = (w.state.tabs || []).filter((t) => t && t.url);
    if (!tabs.length) continue;
    list.push({ tabs, active: w.state.active || 0, bounds: w.win.isMaximized() ? null : w.win.getBounds(), maximized: w.win.isMaximized() });
  }
  if (list.length) store.write('session', list);
}
ipcMain.on('session-update', (e, state) => {
  const w = windows.get(e.sender.id);
  if (!w) return;
  w.state = state;
  saveSession();
});

// Closed tabs survive restarts.
ipcMain.on('closed-push', (e, tab) => {
  const w = windows.get(e.sender.id);
  if (w && w.isPrivate) { w.closed = [...(w.closed || []), tab]; return; }
  const list = store.read('closed', []);
  list.push(tab);
  store.write('closed', list.slice(-34));
});
ipcMain.handle('closed-pop', (e) => {
  const w = windows.get(e.sender.id);
  if (w && w.isPrivate) return (w.closed || []).pop() || null;
  const list = store.read('closed', []);
  const t = list.pop() || null;
  store.write('closed', list);
  return t;
});

// ---------- lifecycle ----------
app.on('second-instance', (_e, argv) => {
  const urls = urlArgs(argv);
  const first = [...windows.values()].find((w) => !w.isPrivate);
  if (first) {
    if (first.win.isMinimized()) first.win.restore();
    first.win.focus();
    urls.forEach((u) => first.win.webContents.send('open-url', { url: u, disposition: 'foreground-tab' }));
    if (!urls.length) first.win.webContents.send('command', 'new-tab');
  } else createWindow({ tabs: urls.map((u) => ({ url: u })) });
});

app.whenReady().then(() => {
  perf('app ready');
  setupSession(session.fromPartition('persist:main'), false);
  require('./features').init({ ipcMain, settings, store, broadcast, createWindow, windows });
  const urls = urlArgs(process.argv);
  const saved = store.read('session', []);
  if (settings().restore && saved.length) {
    saved.forEach((s, i) => createWindow({ tabs: i === 0 ? [...s.tabs, ...urls.map((u) => ({ url: u }))] : s.tabs, active: i === 0 && urls.length ? s.tabs.length : s.active, bounds: s.bounds, maximized: s.maximized }));
  } else {
    createWindow({ tabs: urls.length ? urls.map((u) => ({ url: u })) : null });
  }
});

app.on('before-quit', () => { saveSession(); store.flushAll(); });
app.on('window-all-closed', () => { store.flushAll(); app.quit(); });

module.exports = { createWindow };
