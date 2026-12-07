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
  handle('check-update', async () => {
    try {
      const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': APP_NAME } });
      if (!r.ok) return 'Up to date (' + app.getVersion() + ')';
      const j = await r.json();
      const latest = String(j.tag_name || '').replace(/^v/, '');
      if (latest && newer(latest, app.getVersion())) { shell.openExternal(j.html_url); return 'Version ' + latest + ' is available'; }
      return 'Up to date (' + app.getVersion() + ')';
    } catch (e) { return 'Could not check right now'; }
  });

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
  return out.map((x) => ({ ...x, name: /^__MSG_/.test(x.name) ? x.id : x.name, description: /^__MSG_/.test(x.description) ? '' : x.description }));
}

async function loadSavedExtensions() {
  const ses = mainSession();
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
async function getBlocker() {
  if (blocker) return blocker;
  const { ElectronBlocker } = require('@ghostery/adblocker-electron');
  const cache = path.join(app.getPath('userData'), 'adblock-engine.bin');
  blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(net.fetch.bind(net), {
    path: cache,
    read: fs.promises.readFile,
    write: fs.promises.writeFile
  });
  return blocker;
}
async function applyBlocking(ses, on) {
  try {
    const b = await getBlocker();
    if (on && !blockedSessions.has(ses)) { b.enableBlockingInSession(ses); blockedSessions.add(ses); }
    if (!on && blockedSessions.has(ses)) { b.disableBlockingInSession(ses); blockedSessions.delete(ses); }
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
