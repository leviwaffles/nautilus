// Main-process side of the everyday features: search suggestions, ad blocking,
// extensions, import from Chrome/Edge, default browser, reader mode, PDF, updates.
const { app, dialog, net, session, shell, BrowserWindow, webContents } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { APP_NAME, REPO } = require('./brand');

let ctx = null;
let blocker = null;
const blockedSessions = new Set();
const allSessions = new Set();

function init(c) {
  ctx = c;
  const { ipcMain, store, settings } = c;
  const handle = (name, fn) => ipcMain.handle('feature:' + name, (e, ...a) => fn(e, ...a));

  // Search suggestions from the chosen engine (OpenSearch JSON: [query, [suggestions]]).
  handle('suggest', async (_e, q) => {
    const eng = settings().engine;
    const enc = encodeURIComponent(q);
    const urls = {
      google: `https://suggestqueries.google.com/complete/search?client=firefox&q=${enc}`,
      bing: `https://api.bing.com/osjson.aspx?query=${enc}`,
      brave: `https://search.brave.com/api/suggest?q=${enc}`
    };
    const url = urls[eng] || `https://duckduckgo.com/ac/?q=${enc}&type=list`;
    const r = await net.fetch(url, { headers: { Accept: 'application/json' } });
    const j = await r.json();
    return Array.isArray(j) && Array.isArray(j[1]) ? j[1].map(String) : [];
  });

  // Per-site switch for the blocker. Returns the new allow list.
  handle('adblock-site', (_e, host, allow) => {
    host = String(host || '').toLowerCase().replace(/^www\./, '');
    if (!host) return allowList();
    const list = allowList().filter((h) => h !== host);
    if (allow) list.push(host);
    store.write('adblock-allow', list);
    c.broadcast('store-changed', { name: 'adblock-allow', value: list });
    return list;
  });
  handle('adblock-counts', () => Object.fromEntries(blockCounts));

  handle('choose-folder', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });

  handle('readability', () => {
    const p = require.resolve('@mozilla/readability/Readability.js');
    return fs.readFileSync(p, 'utf8');
  });
  handle('add-word', (_e, word) => mainSession().addWordToSpellCheckerDictionary(String(word)));

  handle('save-pdf', async (e, guestId, title) => {
    const wc = webContents.fromId(guestId);
    if (!wc) return null;
    const win = BrowserWindow.fromWebContents(e.sender);
    const safe = String(title || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 89) || 'page';
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), safe + '.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePath) return null;
    const data = await wc.printToPDF({ printBackground: true });
    fs.writeFileSync(r.filePath, data);
    return r.filePath;
  });

  // ---------- extensions ----------
  handle('ext-list', () => listExtensions());
  handle('ext-open', (e, id, at) => openExtension(e, id, at));
  // The window tells the extension system which tab is in front.
  ipcMain.on('feature:ext-select', (_e, wcId) => { const wc = wcId && webContents.fromId(wcId); if (chromeExts && wc && !wc.isDestroyed()) { try { chromeExts.selectTab(wc); } catch (err) {} } });
  handle('ext-load', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win, { title: 'Choose an unpacked extension folder', properties: ['openDirectory'] });
    if (r.canceled) return null;
    try {
      const ext = await mainSession().extensions.loadExtension(r.filePaths[0], { allowFileAccess: true });
      const list = store.read('extensions', []).filter((x) => x.path !== r.filePaths[0]);
      list.push({ path: r.filePaths[0], id: ext.id, enabled: true });
      store.write('extensions', list);
      return { id: ext.id };
    } catch (err) { return { error: 'That folder is not a Chrome extension.' }; }
  });
  handle('ext-toggle', async (_e, id, on) => {
    const list = store.read('extensions', []);
    const rec = list.find((x) => x.id === id);
    const ses = mainSession();
    if (on) {
      if (rec) { try { await ses.extensions.loadExtension(rec.path, { allowFileAccess: true }); } catch (e) {} rec.enabled = true; }
    } else {
      const ext = ses.extensions.getExtension(id);
      if (ext) {
        const known = list.find((x) => x.id === id);
        if (!known) list.push({ path: ext.path, id, enabled: false, store: true });
        else known.enabled = false;
        ses.extensions.removeExtension(id);
      }
    }
    store.write('extensions', list);
    return true;
  });
  handle('ext-remove', async (_e, id) => {
    const ses = mainSession();
    if (ses.extensions.getExtension(id)) ses.extensions.removeExtension(id);
    const list = store.read('extensions', []);
    const rec = list.find((x) => x.id === id);
    store.write('extensions', list.filter((x) => x.id !== id));
    // Web Store installs live in our own folder; remove their files too.
    if (rec && rec.path && rec.path.startsWith(app.getPath('userData'))) fs.rm(rec.path, { recursive: true, force: true }, () => {});
    return true;
  });

  // ---------- import from Chrome / Edge (bookmarks and history only, never passwords) ----------
  handle('import', async (_e, from) => {
    const base = from === 'edge'
      ? path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'User Data', 'Default')
      : path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data', 'Default');
    if (!fs.existsSync(base)) return { error: (from === 'edge' ? 'Edge' : 'Chrome') + ' is not installed for this Windows user.' };
    let bookmarks = [], bookmarkCount = 0, historyCount = 0;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(base, 'Bookmarks'), 'utf8'));
      let n = 0;
      const conv = (node) => {
        if (node.type === 'url') { n++; return { id: 'b' + Date.now().toString(36) + n, title: node.name, url: node.url, at: Date.now() }; }
        return { id: 'b' + Date.now().toString(36) + 'f' + (n++), title: node.name, children: (node.children || []).map(conv).filter(Boolean) };
      };
      const roots = raw.roots || {};
      ['bookmark_bar', 'other', 'synced'].forEach((k) => {
        const r = roots[k];
        if (!r || !(r.children || []).length) return;
        const folder = conv(r);
        if (k === 'bookmark_bar') bookmarks.push(...folder.children);
        else bookmarks.push(folder);
      });
      bookmarkCount = n - bookmarks.filter((b) => b.children).length;
      const count = (list) => list.reduce((a, x) => a + (x.children ? count(x.children) : 1), 0);
      bookmarkCount = count(bookmarks);
    } catch (e) { /* no bookmarks file */ }
    try {
      const { DatabaseSync } = require('node:sqlite');
      const tmp = path.join(os.tmpdir(), 'mb-import-history-' + Date.now());
      fs.copyFileSync(path.join(base, 'History'), tmp);
      const db = new DatabaseSync(tmp, { readOnly: true });
      const rows = db.prepare('SELECT url, title, last_visit_time AS t FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT 4181').all();
      db.close();
      fs.rm(tmp, { force: true }, () => {});
      // Chrome counts microseconds from 1601-01-01.
      const entries = rows.filter((r) => /^https?:/.test(r.url)).map((r) => ({ url: r.url, title: r.title || r.url, at: Math.round(Number(r.t) / 1000 - 11644473600000) }));
      const list = store.read('history', []);
      const have = new Set(list.map((h) => h.url + '|' + h.at));
      const merged = list.concat(entries.filter((h) => !have.has(h.url + '|' + h.at))).sort((a, b) => b.at - a.at).slice(0, 10946);
      store.write('history', merged);
      historyCount = entries.length;
    } catch (e) {
      if (!bookmarkCount) return { error: 'Could not read ' + (from === 'edge' ? 'Edge' : 'Chrome') + "'s data. Close it and try again." };
    }
    return { bookmarks, bookmarkCount, historyCount };
  });

  // ---------- default browser ----------
  handle('make-default', async () => {
    try {
      await registerAsBrowser();
      await shell.openExternal('ms-settings:defaultapps?registeredAppUser=' + encodeURIComponent(APP_NAME));
      return 'Pick ' + APP_NAME + ' under Web browser in Windows Settings';
    } catch (e) { return 'Could not open Windows Settings'; }
  });
  handle('default-state', async () => (await isDefault()) ? 'This is your default browser' : 'Open links from other apps here');

  // ---------- updates ----------
  // Installed copies update themselves from the GitHub releases feed: a new version
  // downloads quietly in the background and is installed the next time Nautilus closes
  // (or straight away from Settings > About > Restart to update).
  const updater = require('./updater');
  updater.start((state) => ctx.broadcast('feature-event', { type: 'update', state }));
  handle('check-update', () => updater.check());
  handle('install-update', () => updater.install());
  handle('update-state', () => updater.state());
  loadSavedExtensions();
  // Installed copies list themselves under Windows' default browser choices.
  if (app.isPackaged) registerAsBrowser().catch(() => {});
}

function newer(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

function mainSession() { return session.fromPartition('persist:main'); }

// The extension's folder and manifest, whether it is loaded or switched off.
function extInfo(id) {
  const loaded = mainSession().extensions.getExtension(id);
  if (loaded) return { dir: loaded.path, m: loaded.manifest || {} };
  const rec = ctx.store.read('extensions', []).find((x) => x.id === id);
  if (!rec) return null;
  try { return { dir: rec.path, m: JSON.parse(fs.readFileSync(path.join(rec.path, 'manifest.json'), 'utf8')) }; } catch (e) { return { dir: rec.path, m: {} }; }
}
// Names like __MSG_extName__ come from the extension's _locales folder.
function localMsg(info, str) {
  if (!str || !/^__MSG_/.test(str)) return str;
  if (!info) return '';
  const key = str.replace(/^__MSG_|__$/g, '');
  for (const loc of [String(app.getLocale() || 'en').replace('-', '_'), 'en_US', 'en', info.m.default_locale].filter(Boolean)) {
    try {
      const msgs = JSON.parse(fs.readFileSync(path.join(info.dir, '_locales', loc, 'messages.json'), 'utf8'));
      const hit = Object.entries(msgs).find(([k]) => k.toLowerCase() === key.toLowerCase());
      if (hit) return hit[1].message;
    } catch (e) {}
  }
  return '';
}
// Its largest logo as a data URL, so the panel can draw it without a chrome-extension:// fetch.
const iconCache = new Map();
function extIcon(id) {
  if (iconCache.has(id)) return iconCache.get(id);
  let url = '';
  const info = extInfo(id);
  if (info) {
    const act = info.m.action || info.m.browser_action || {};
    const sets = [info.m.icons, typeof act.default_icon === 'string' ? { 16: act.default_icon } : act.default_icon].filter(Boolean);
    let best = null, size = -1;
    for (const s of sets) for (const [k, v] of Object.entries(s)) if (+k > size && typeof v === 'string') { size = +k; best = v; }
    if (best) {
      try {
        const file = path.join(info.dir, best.replace(/^\//, ''));
        const ext = path.extname(file).toLowerCase();
        const type = ext === '.svg' ? 'image/svg+xml' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
        url = 'data:' + type + ';base64,' + fs.readFileSync(file).toString('base64');
      } catch (e) {}
    }
  }
  iconCache.set(id, url);
  return url;
}

// ---------- Chrome extension APIs (chrome.tabs, chrome.windows, action popups) ----------
// Electron leaves these out; electron-chrome-extensions fills them in so popups like
// Bitwarden's work. Nautilus tells it about every tab (each webview in the main session)
// and which one is in front; it asks Nautilus to open, select or close tabs.
let chromeExts = null;
const pendingTabs = new Map();           // window UI webContents id -> resolvers waiting for a new tab
function hostOf2(wc) { try { return wc.hostWebContents || null; } catch (e) { return null; } }
function winOfTab(wc) { const h = hostOf2(wc); return h ? BrowserWindow.fromWebContents(h) : null; }
function setupChromeExtensions() {
  if (chromeExts) return chromeExts;
  const { ElectronChromeExtensions } = require('electron-chrome-extensions');
  const ses = mainSession();
  chromeExts = new ElectronChromeExtensions({
    session: ses,
    createTab: (details) => new Promise((resolve, reject) => {
      const win = (details.windowId && BrowserWindow.fromId(details.windowId)) || BrowserWindow.getFocusedWindow() || [...ctx.windows.values()].map((w) => w.win).find((w) => !w.isDestroyed());
      if (!win) return reject(new Error('No window'));
      const list = pendingTabs.get(win.webContents.id) || [];
      list.push((wc) => resolve([wc, win]));
      pendingTabs.set(win.webContents.id, list);
      win.webContents.send('open-url', { url: details.url || 'about:blank', disposition: details.active === false ? 'background-tab' : 'foreground-tab' });
      setTimeout(() => reject(new Error('Tab did not open')), 13000);
    }),
    selectTab: (wc, win) => { if (win && !win.isDestroyed()) win.webContents.send('feature-event', { type: 'ext-tab', act: 'select', id: wc.id }); },
    removeTab: (wc, win) => { if (win && !win.isDestroyed()) win.webContents.send('feature-event', { type: 'ext-tab', act: 'close', id: wc.id }); },
    createWindow: async (details) => {
      const urls = [].concat(details.url || []);
      return ctx.createWindow({ tabs: urls.map((url) => ({ url })) });
    },
    removeWindow: (win) => { if (win && !win.isDestroyed()) win.close(); }
  });
  // Popup errors go to the log, so a broken extension window can be traced.
  chromeExts.on('browser-action-popup-created', (popup) => {
    const wc = popup && popup.browserWindow && popup.browserWindow.webContents;
    require('./log')('ext popup opened', popup && popup.extensionId);
    if (wc) wc.once('did-finish-load', () => require('./log')('ext popup loaded', popup.extensionId));
    if (wc) wc.on('console-message', (ev) => { if (ev.level === 'error') require('./log')('ext popup', popup.extensionId, String(ev.message).split('\n')[0]); });
  });
  // Tabs that already exist.
  for (const wc of webContents.getAllWebContents()) addChromeTab(wc);
  return chromeExts;
}
function addChromeTab(wc) {
  if (!chromeExts || wc.getType() !== 'webview' || wc.session !== mainSession()) return;
  const win = winOfTab(wc);
  if (!win) return;
  try { chromeExts.addTab(wc, win); } catch (e) { return; }
  const list = pendingTabs.get(win.webContents.id);
  if (list && list.length) list.shift()(wc);
}
app.on('web-contents-created', (_e, wc) => {
  if (wc.getType() !== 'webview') return;
  wc.once('did-attach', () => addChromeTab(wc));
});
// Clicking a logo opens the extension's popup under it, or fires its click event.
function openExtension(e, id, at) {
  const ses = mainSession();
  const ext = ses.extensions.getExtension(id);
  if (!ext) return { error: 'Turn the extension on first.' };
  const m = ext.manifest || {};
  const act = m.action || m.browser_action;
  if (!act) {
    const opt = (m.options_ui && m.options_ui.page) || m.options_page;
    return opt ? { url: `chrome-extension://${id}/${opt.replace(/^\//, '')}` } : { error: 'This extension has no window of its own.' };
  }
  const x = setupChromeExtensions();
  const tab = at && at.tabId ? webContents.fromId(at.tabId) : null;
  if (!tab || tab.isDestroyed()) return { error: 'Open a page first, then try again.' };
  try { x.selectTab(tab); } catch (err) {}
  const r = at.rect || { x: 0, y: 0, width: 34, height: 34 };
  try {
    x.api.browserAction.activateClick({ extensionId: id, tabId: tab.id, anchorRect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }, alignment: 'bottom left' });
  } catch (err) { require('./log')('ext open', id, err.message); return { error: 'That extension could not open.' }; }
  return { ok: true };
}

function listExtensions() {
  const ses = mainSession();
  const saved = ctx.store.read('extensions', []);
  const loaded = ses.extensions.getAllExtensions().filter((x) => !/^(electron|chrome)-/.test(x.name));
  const out = loaded.map((x) => ({ id: x.id, name: x.name, version: x.version, description: (x.manifest && x.manifest.description) || '', enabled: true }));
  saved.filter((s) => !s.enabled && !out.some((o) => o.id === s.id)).forEach((s) => {
    let name = s.id, version = '', description = '';
    try { const m = JSON.parse(fs.readFileSync(path.join(s.path, 'manifest.json'), 'utf8')); name = m.name; version = m.version; description = m.description || ''; } catch (e) {}
    if (/^__MSG_/.test(name)) name = path.basename(s.path);
    out.push({ id: s.id, name, version, description, enabled: false });
  });
  return out.map((x) => {
    const info = extInfo(x.id);
    const name = localMsg(info, x.name) || (info && info.m.short_name) || x.id;
    return { ...x, icon: extIcon(x.id), name, description: localMsg(info, x.description) || '' };
  });
}

async function loadSavedExtensions() {
  const ses = mainSession();
  try { setupChromeExtensions(); } catch (e) { require('./log')('chrome extensions', e.message); }
  try {
    const { installChromeWebStore } = require('electron-chrome-web-store');
    await installChromeWebStore({ session: ses, extensionsPath: path.join(app.getPath('userData'), 'Extensions'), autoUpdate: true });
  } catch (e) { console.error('web store', e.message); }
  for (const x of ctx.store.read('extensions', [])) {
    if (!x.enabled) {
      // Web Store installs load themselves; keep disabled ones unloaded.
      if (ses.extensions.getExtension(x.id)) ses.extensions.removeExtension(x.id);
      continue;
    }
    if (ses.extensions.getExtension(x.id)) continue;
    try { await ses.extensions.loadExtension(x.path, { allowFileAccess: true }); } catch (e) { /* folder gone */ }
  }
}

// ---------- ad and tracker blocking ----------
// EasyList, EasyPrivacy and uBlock's privacy lists through Ghostery's engine: network requests,
// cosmetic hiding and scriptlets. Sites on the allow list are left alone. Blocked requests are
// counted per page and sent to the window so the address bar can show the number.
const blockCounts = new Map();           // webContents id -> requests blocked on the current page
const dirtyCounts = new Set();
let countTimer = null;
const COSMETIC = ['@ghostery/adblocker/inject-cosmetic-filters', '@ghostery/adblocker/is-mutation-observer-enabled'];

function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
function allowList() { return ctx ? ctx.store.read('adblock-allow', []) : []; }
function isAllowedHost(h) {
  if (!h) return false;
  return allowList().some((a) => h === a || h.endsWith('.' + a));
}
// The page a request belongs to is the top document of its webContents.
function pageHost(id) {
  if (!id) return '';
  const wc = webContents.fromId(id);
  return wc && !wc.isDestroyed() ? hostOf(wc.getURL()) : '';
}
function flushCounts() {
  countTimer = null;
  const counts = {};
  for (const id of dirtyCounts) counts[id] = blockCounts.get(id) || 0;
  dirtyCounts.clear();
  if (ctx) ctx.broadcast('feature-event', { type: 'blocked', counts });
}
function markCount(id) {
  dirtyCounts.add(id);
  if (!countTimer) countTimer = setTimeout(flushCounts, 233);
}
// Count each blocked address once per page: some pages retry a blocked request in a loop.
const blockSeen = new Map();             // webContents id -> addresses already counted
// Some pages retry a blocked request at once, thousands of times a second (CNN asked for one
// blocked file 2,700 times a second), which burns CPU in every process. After a few quick
// repeats, the answer to that address is held back, longer each time, so the loop slows to a crawl.
const retries = new Map();               // webContents id + address -> { n, at }
function retryDelay(id, url) {
  const key = id + ' ' + url, now = Date.now();
  let r = retries.get(key);
  if (!r || now - r.at > 10000) r = { n: 0, at: now };
  r.n++; r.at = now;
  retries.set(key, r);
  if (retries.size > 2584) retries.clear();
  return r.n <= 3 ? 0 : Math.min(13000, 89 * 2 ** Math.min(r.n - 4, 8));
}
function bump(id, url) {
  if (!id) return;
  let seen = blockSeen.get(id);
  if (!seen) blockSeen.set(id, (seen = new Set()));
  if (seen.has(url) || seen.size > 4181) return;
  seen.add(url);
  blockCounts.set(id, seen.size);
  markCount(id);
}
// A new page starts a new count.
app.on('web-contents-created', (_e, wc) => {
  if (wc.getType() !== 'webview') return;
  const id = wc.id;
  wc.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) { blockCounts.set(id, 0); blockSeen.delete(id); markCount(id); }
  });
  wc.once('destroyed', () => { blockCounts.delete(id); blockSeen.delete(id); dirtyCounts.delete(id); });
});

async function getBlocker() {
  if (blocker) return blocker;
  const { ElectronBlocker } = require('@ghostery/adblocker-electron');
  const cache = path.join(app.getPath('userData'), 'adblock-engine.bin');
  const b = await ElectronBlocker.fromPrebuiltAdsAndTracking(net.fetch.bind(net), {
    path: cache,
    read: fs.promises.readFile,
    write: fs.promises.writeFile
  });
  // Wrap the engine's handlers: skip allowed sites, and count what gets blocked.
  const onReq = b.onBeforeRequest, onHead = b.onHeadersReceived, onCos = b.onInjectCosmeticFilters;
  b.onBeforeRequest = (details, cb) => {
    const id = details.webContentsId;
    if (details.resourceType !== 'mainFrame' && isAllowedHost(pageHost(id))) return cb({});
    onReq(details, (r) => {
      if (!(r && (r.cancel || r.redirectURL))) return cb(r);
      bump(id, details.url);
      const wait = retryDelay(id, details.url);
      if (wait) setTimeout(() => cb(r), wait); else cb(r);
    });
  };
  b.onHeadersReceived = (details, cb) => {
    if (isAllowedHost(hostOf(details.url)) || isAllowedHost(pageHost(details.webContentsId))) return cb({});
    onHead(details, cb);
  };
  b.onInjectCosmeticFilters = async (event, url, msg) => {
    let top = '';
    try { top = hostOf(event.sender.getURL()); } catch (e) {}
    if (isAllowedHost(top) || isAllowedHost(hostOf(url))) return;
    return onCos(event, url, msg);
  };
  blocker = b;
  return blocker;
}
// The engine registers one pair of IPC handlers per session, and Electron allows only one handler
// per channel, so the second session (a private window) would fail. Clear them before each
// enable, and put them back after a disable while other sessions still block.
function rehandleCosmetic(b) {
  const { ipcMain } = require('electron');
  for (const c of COSMETIC) ipcMain.removeHandler(c);
  ipcMain.handle(COSMETIC[0], (e, url, msg) => b.onInjectCosmeticFilters(e, url, msg));
  ipcMain.handle(COSMETIC[1], (e) => b.onIsMutationObserverEnabled(e));
}
async function applyBlocking(ses, on) {
  try {
    const b = await getBlocker();
    const { ipcMain } = require('electron');
    if (on && !blockedSessions.has(ses)) {
      for (const c of COSMETIC) ipcMain.removeHandler(c);
      b.enableBlockingInSession(ses);
      blockedSessions.add(ses);
    }
    if (!on && blockedSessions.has(ses)) {
      b.disableBlockingInSession(ses);
      blockedSessions.delete(ses);
      if (blockedSessions.size) rehandleCosmetic(b);
    }
  } catch (e) { console.error('adblock', e.message); }
}

function setupSession(ses, { settings }) {
  allSessions.add(ses);
  if (settings().adblock) applyBlocking(ses, true);
}

function onSettings(next, patch) {
  if ('adblock' in patch) for (const s of allSessions) applyBlocking(s, !!patch.adblock);
}

// ---------- Windows browser registration (per user, no admin) ----------
function reg(args) {
  return new Promise((res, rej) => execFile('reg', args, { windowsHide: true }, (err, out) => (err ? rej(err) : res(out))));
}
function launchCommand() {
  const exe = process.execPath;
  return app.isPackaged ? `"${exe}" "%1"` : `"${exe}" "${app.getAppPath()}" "%1"`;
}
async function registerAsBrowser() {
  if (process.platform !== 'win32') return;
  const prog = APP_NAME.replace(/[^a-z0-9]/gi, '') + 'HTML';
  const root = `HKCU\\Software\\Clients\\StartMenuInternet\\${APP_NAME}`;
  const cmd = launchCommand();
  const icon = `${process.execPath},0`;
  await reg(['add', `HKCU\\Software\\Classes\\${prog}`, '/ve', '/d', APP_NAME + ' Document', '/f']);
  await reg(['add', `HKCU\\Software\\Classes\\${prog}\\DefaultIcon`, '/ve', '/d', icon, '/f']);
  await reg(['add', `HKCU\\Software\\Classes\\${prog}\\shell\\open\\command`, '/ve', '/d', cmd, '/f']);
  await reg(['add', root, '/ve', '/d', APP_NAME, '/f']);
  await reg(['add', `${root}\\DefaultIcon`, '/ve', '/d', icon, '/f']);
  await reg(['add', `${root}\\shell\\open\\command`, '/ve', '/d', cmd.replace(' "%1"', ''), '/f']);
  await reg(['add', `${root}\\Capabilities`, '/v', 'ApplicationName', '/d', APP_NAME, '/f']);
  await reg(['add', `${root}\\Capabilities`, '/v', 'ApplicationDescription', '/d', 'A minimal browser', '/f']);
  for (const p of ['http', 'https']) await reg(['add', `${root}\\Capabilities\\URLAssociations`, '/v', p, '/d', prog, '/f']);
  for (const ext of ['.htm', '.html', '.pdf', '.svg', '.webp']) await reg(['add', `${root}\\Capabilities\\FileAssociations`, '/v', ext, '/d', prog, '/f']);
  await reg(['add', 'HKCU\\Software\\RegisteredApplications', '/v', APP_NAME, '/d', `Software\\Clients\\StartMenuInternet\\${APP_NAME}\\Capabilities`, '/f']);
}
async function isDefault() {
  if (process.platform !== 'win32') return app.isDefaultProtocolClient('https');
  try {
    const out = await reg(['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId']);
    return out.includes(APP_NAME.replace(/[^a-z0-9]/gi, '') + 'HTML');
  } catch (e) { return false; }
}

module.exports = { init, setupSession, onSettings };
