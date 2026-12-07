// Tiny JSON store: one file per collection in the userData folder.
// Writes are debounced and atomic (write to .tmp, then rename).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const cache = new Map();
const timers = new Map();

function file(name) {
  return path.join(app.getPath('userData'), 'data', name + '.json');
}

function read(name, fallback) {
  if (cache.has(name)) return cache.get(name);
  let value = fallback;
  try {
    value = JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch (e) { /* first run or unreadable: use fallback */ }
  cache.set(name, value);
  return value;
}

function flush(name) {
  const f = file(name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cache.get(name)));
  fs.renameSync(tmp, f);
}

function write(name, value, { now = false } = {}) {
  cache.set(name, value);
  clearTimeout(timers.get(name));
  if (now) { flush(name); return; }
  timers.set(name, setTimeout(() => { try { flush(name); } catch (e) { console.error(e); } }, 377));
}

function flushAll() {
  for (const [name, t] of timers) { clearTimeout(t); try { flush(name); } catch (e) { console.error(e); } }
  timers.clear();
}

module.exports = { read, write, flushAll };
