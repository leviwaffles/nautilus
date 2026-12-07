// Self-updating from GitHub releases (electron-updater). The feed is set in
// package.json under build.publish; electron-builder bakes it into the installed app.
// Only installed copies update: a dev run (npm start) has nothing to replace.
const { app } = require('electron');
const log = require('./log');

const HOURS = 6;
let au = null;
let state = { status: 'idle', version: app.getVersion() };
let notify = () => {};

function set(patch) {
  state = { ...state, ...patch };
  notify(state);
}

function label() {
  switch (state.status) {
    case 'checking': return 'Checking…';
    case 'downloading': return 'Downloading ' + state.next + (state.percent != null ? ' · ' + state.percent + '%' : '');
    case 'ready': return 'Restart to update to ' + state.next;
    case 'error': return 'Could not check right now';
    case 'dev': return 'Updates work in the installed app';
    default: return 'Up to date (' + app.getVersion() + ')';
  }
}

function start(onChange) {
  notify = onChange || notify;
  if (!app.isPackaged) { state.status = 'dev'; return; }
  try {
    au = require('electron-updater').autoUpdater;
  } catch (e) { log('updater unavailable', String(e)); return; }
  au.autoDownload = true;
  au.autoInstallOnAppQuit = true;
  au.logger = { info: (m) => log('update', String(m)), warn: (m) => log('update warn', String(m)), error: (m) => log('update error', String(m).split('\n')[0]), debug: () => {} };
  au.on('checking-for-update', () => set({ status: 'checking' }));
  au.on('update-available', (i) => set({ status: 'downloading', next: i.version, percent: 0 }));
  au.on('update-not-available', () => set({ status: 'idle' }));
  au.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent) }));
  au.on('update-downloaded', (i) => set({ status: 'ready', next: i.version }));
  au.on('error', (e) => { log('update error', String(e && e.message || e).split('\n')[0]); if (state.status !== 'ready') set({ status: 'error' }); });
  // First check shortly after start, then every few hours.
  setTimeout(() => check(), 13000);
  setInterval(() => check(), HOURS * 3600 * 1000);
}

async function check() {
  if (!au) return label();
  if (state.status === 'ready' || state.status === 'downloading') return label();
  try { await au.checkForUpdates(); } catch (e) { set({ status: 'error' }); }
  return label();
}

function install() {
  if (au && state.status === 'ready') { setImmediate(() => au.quitAndInstall(true, true)); return true; }
  return false;
}

module.exports = { start, check, install, label, state: () => state };
