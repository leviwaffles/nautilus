// A small rolling log in userData/logs/nautilus.log, so freezes and crashes leave
// a trail. Kept under ~1 MB: when it grows past that, the old file becomes .old.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const LIMIT = 1024 * 1024;
let file = null, base = null;

function target() {
  const ud = app.getPath('userData');
  if (file && base === ud) return file;
  base = ud;
  const dir = path.join(ud, 'logs');
  fs.mkdirSync(dir, { recursive: true });
  file = path.join(dir, 'nautilus.log');
  return file;
}

function log(...parts) {
  try {
    const f = target();
    const line = new Date().toISOString() + ' ' + parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p)).slice(0, 2000)).join(' ') + '\n';
    try { if (fs.statSync(f).size > LIMIT) fs.renameSync(f, f + '.old'); } catch (e) {}
    fs.appendFileSync(f, line);
  } catch (e) {}
}

log.path = () => target();
module.exports = log;
