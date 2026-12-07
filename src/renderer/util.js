// Small helpers shared by the UI scripts.
window.App = window.App || { inits: [], commands: {} };
(function () {
  const U = {};

  // Build DOM: h('div.cls#id', {attrs}, children)
  U.h = function h(sel, attrs, ...kids) {
    const m = sel.match(/^([a-z0-9-]+)?(.*)$/i);
    const el = document.createElement(m[1] || 'div');
    (m[2].match(/[.#][^.#]+/g) || []).forEach((p) => (p[0] === '.' ? el.classList.add(p.slice(1)) : (el.id = p.slice(1))));
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    kids.flat(Infinity).forEach((k) => { if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k))); });
    return el;
  };

  // Line icons, 13 px, stroke only.
  const P = {
    bookmarks: 'M3.5 1.5h6v10l-3-2.5-3 2.5z',
    extensions: 'M2 4.5h2.5a1.5 1.5 0 1 1 3 0H10v2.5a1.5 1.5 0 1 1 0 3v2H2z',
    shortcuts: 'M1.5 3.5h10v6h-10zM4 8h5M4 6h.01M6.5 6h.01M9 6h.01',
    history: 'M6.5 1.5a5 5 0 1 1 0 10a5 5 0 1 1 0-10zM6.5 3.5v3l2 1.5',
    downloads: 'M6.5 1.5v7M3.5 5.5l3 3 3-3M2 11.5h9',
    settings: 'M2 4h9M2 9h9M4.5 2.5v3M8.5 7.5v3',
    globe: 'M1.5 2.5C4 3.5 5.6 5.2 6.5 7.5M11.5 2C9.4 3.3 7.6 5.2 6.5 7.5M6.5 7.5V11.5',
    close: 'M1 1l6 6M7 1L1 7',
    folder: 'M1.5 3h3.5l1 1.5h5.5v6.5h-10z',
    chevron: 'M5 2.5l4 4-4 4',
    muted: 'M1.5 5h2l3-2.5v8l-3-2.5h-2zM9 5l3 3M12 5l-3 3',
    audio: 'M1.5 5h2l3-2.5v8l-3-2.5h-2zM9 4.5c1 1 1 3 0 4M10.5 3c2 2 2 5 0 7',
    lock: 'M3 6h7v5.5H3zM4.5 6V4a2 2 0 0 1 4 0v2'
  };
  U.icon = function (name, size = 13, sw = 1.2) {
    const vb = name === 'close' ? 8 : 13;
    const s = name === 'close' ? 8 : size;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', s); svg.setAttribute('height', s);
    svg.setAttribute('viewBox', `0 0 ${vb} ${vb}`);
    svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', sw); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', P[name] || P.globe);
    svg.append(p);
    return svg;
  };

  // Solid versions of the six panel icons, shown on hover and while a panel is open.
  // Parts drawn in var(--paper) are the cut-outs (clock hands, keys).
  const SOLID = {
    bookmarks: '<path d="M3.5 1.5h6v10l-3-2.5-3 2.5z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>',
    extensions: '<path d="M2 4.5h2.5a1.5 1.5 0 1 1 3 0H10v2.5a1.5 1.5 0 1 1 0 3v2H2z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>',
    shortcuts: '<rect x="1" y="3" width="11" height="7" rx="1.5" fill="currentColor"/><path d="M4 8h5M4 5.6h.01M6.5 5.6h.01M9 5.6h.01" stroke="var(--paper)" stroke-width="1.3" stroke-linecap="round"/>',
    history: '<circle cx="6.5" cy="6.5" r="5.6" fill="currentColor"/><path d="M6.5 3.5v3l2 1.5" stroke="var(--paper)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>',
    downloads: '<path d="M5 1.2h3v4.3h2.6L6.5 9.6 2.4 5.5H5z" fill="currentColor" stroke="currentColor" stroke-width="0.6" stroke-linejoin="round"/><path d="M2 11.6h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    settings: '<path d="M2 4h9M2 9h9" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="4.5" cy="4" r="2.1" fill="currentColor"/><circle cx="8.5" cy="9" r="2.1" fill="currentColor"/>'
  };
  U.iconSolid = function (name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', 13); svg.setAttribute('height', 13); svg.setAttribute('viewBox', '0 0 13 13');
    svg.setAttribute('fill', 'none'); svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = SOLID[name] || '';
    return svg;
  };

  // ---------- URLs and search ----------
  U.engines = {
    duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
    google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
    bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
    brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
    startpage: { name: 'Startpage', url: 'https://www.startpage.com/do/search?q=%s' }
  };
  // Address-bar shortcuts: "y cats" searches YouTube.
  U.keywords = {
    y: { name: 'YouTube', url: 'https://www.youtube.com/results?search_query=%s' },
    w: { name: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=%s' },
    d: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
    g: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
    b: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
    gh: { name: 'GitHub', url: 'https://github.com/search?q=%s' },
    m: { name: 'Maps', url: 'https://www.openstreetmap.org/search?query=%s' },
    a: { name: 'Amazon', url: 'https://www.amazon.com/s?k=%s' },
    r: { name: 'Reddit', url: 'https://www.reddit.com/search/?q=%s' }
  };
  U.searchUrl = (q, engine) => (U.engines[engine] || U.engines.duckduckgo).url.replace('%s', encodeURIComponent(q));

  // Turn what the person typed into a URL, or null if it should be searched.
  U.toUrl = function (text) {
    const t = text.trim();
    if (!t) return null;
    if (/^(https?|file|about|chrome|data|view-source):/i.test(t)) return t;
    if (/^[a-z]:\\/i.test(t)) return 'file:///' + t.replace(/\\/g, '/');
    if (/\s/.test(t)) return null;
    if (/^localhost(:\d+)?(\/.*)?$/i.test(t)) return 'http://' + t;
    if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(t)) return 'http://' + t;
    if (/^[^\s/]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(t) || /^[^\s/]+\.[a-z]{2,}[?#]/i.test(t)) return 'https://' + t;
    return null;
  };

  U.resolve = function (text, engine) {
    const t = text.trim();
    const kw = /^(\S+)\s+(.+)$/.exec(t);
    if (kw && U.keywords[kw[1].toLowerCase()]) return U.keywords[kw[1].toLowerCase()].url.replace('%s', encodeURIComponent(kw[2]));
    return U.toUrl(t) || U.searchUrl(t, engine);
  };

  U.host = (u) => { try { return new URL(u).host; } catch (e) { return ''; } };
  U.pretty = function (u) {
    if (!u) return '';
    try {
      const x = new URL(u);
      if (x.protocol === 'file:') return decodeURIComponent(x.pathname.replace(/^\//, ''));
      return decodeURI((x.host + x.pathname).replace(/\/$/, '') + x.search + x.hash).replace(/^www\./, '');
    } catch (e) { return u; }
  };
  // What a search results page searched for, so the bar can show the query.
  U.searchQuery = function (u) {
    try {
      const x = new URL(u);
      const h = x.host.replace(/^www\./, '');
      if (/duckduckgo\.com$/.test(h) && x.pathname === '/') return x.searchParams.get('q');
      if (/google\.[a-z.]+$/.test(h) && x.pathname === '/search') return x.searchParams.get('q');
      if (/bing\.com$/.test(h) && x.pathname === '/search') return x.searchParams.get('q');
      if (/search\.brave\.com$/.test(h)) return x.searchParams.get('q');
    } catch (e) {}
    return null;
  };

  // ---------- quick math ----------
  // A small, safe expression parser: + - * / ^ % ( ), sqrt, sin, cos, tan, log, ln, pi, e.
  U.calc = function (src) {
    const s = src.replace(/×/g, '*').replace(/÷/g, '/').replace(/,/g, '').trim();
    if (!/^[\d\s+\-*/^%().a-z]+$/i.test(s) || !/[+\-*/^%(]|sqrt|sin|cos|tan|log|ln/.test(s) || /^[\d.]+$/.test(s)) return null;
    let i = 0;
    const peek = () => s[i], ws = () => { while (s[i] === ' ') i++; };
    const fns = { sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log10, ln: Math.log, abs: Math.abs, round: Math.round };
    function prim() {
      ws();
      if (peek() === '(') { i++; const v = expr(); ws(); if (s[i] !== ')') throw 0; i++; return v; }
      if (peek() === '-') { i++; return -factor(); }
      if (peek() === '+') { i++; return factor(); }
      const num = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(s.slice(i));
      if (num) { i += num[0].length; return parseFloat(num[0]); }
      const id = /^[a-z]+/i.exec(s.slice(i));
      if (id) {
        i += id[0].length;
        const n = id[0].toLowerCase();
        if (n === 'pi') return Math.PI;
        if (n === 'e') return Math.E;
        if (fns[n]) { ws(); const v = prim(); return fns[n](v); }
      }
      throw 0;
    }
    function factor() {
      let v = prim(); ws();
      if (peek() === '^') { i++; return Math.pow(v, factor()); }
      if (peek() === '%' ) { const save = i; i++; ws(); if (i >= s.length || /[+\-*/)]/.test(peek())) return v / 100; i = save; }
      return v;
    }
    function term() {
      let v = factor(); ws();
      while (peek() === '*' || peek() === '/' || (peek() === '%' && false)) { const op = s[i++]; const r = factor(); v = op === '*' ? v * r : v / r; ws(); }
      return v;
    }
    function expr() {
      let v = term(); ws();
      while (peek() === '+' || peek() === '-') { const op = s[i++]; const r = term(); v = op === '+' ? v + r : v - r; ws(); }
      return v;
    }
    try {
      const v = expr(); ws();
      if (i !== s.length || !Number.isFinite(v)) return null;
      return U.num(v);
    } catch (e) { return null; }
  };
  U.num = (v) => {
    const r = Math.round(v * 1e10) / 1e10;
    return Math.abs(r) >= 1e15 || (Math.abs(r) < 1e-6 && r !== 0) ? r.toExponential(6) : r.toLocaleString('en-US', { maximumFractionDigits: 8 });
  };

  // ---------- unit conversion: "5 km in miles", "72 f to c", "3 cups in ml" ----------
  const units = {
    length: { m: 1, meter: 1, meters: 1, metre: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, mile: 1609.344, miles: 1609.344, yd: 0.9144, yard: 0.9144, yards: 0.9144, ft: 0.3048, foot: 0.3048, feet: 0.3048, in: 0.0254, inch: 0.0254, inches: 0.0254, nmi: 1852 },
    mass: { kg: 1, g: 0.001, gram: 0.001, grams: 0.001, mg: 1e-6, lb: 0.45359237, lbs: 0.45359237, pound: 0.45359237, pounds: 0.45359237, oz: 0.028349523125, ounce: 0.028349523125, ounces: 0.028349523125, st: 6.35029318, stone: 6.35029318, t: 1000, tonne: 1000 },
    volume: { l: 1, liter: 1, liters: 1, litre: 1, ml: 0.001, gal: 3.785411784, gallon: 3.785411784, gallons: 3.785411784, qt: 0.946352946, quart: 0.946352946, pt: 0.473176473, pint: 0.473176473, cup: 0.2365882365, cups: 0.2365882365, floz: 0.0295735295625, tbsp: 0.01478676478125, tsp: 0.00492892159375 },
    speed: { mph: 0.44704, kph: 0.277777778, kmh: 0.277777778, 'km/h': 0.277777778, 'm/s': 1, mps: 1, knot: 0.514444, knots: 0.514444, kn: 0.514444 },
    data: { b: 1, byte: 1, bytes: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1048576, gib: 1073741824, tib: 1099511627776 },
    time: { s: 1, sec: 1, second: 1, seconds: 1, min: 60, minute: 60, minutes: 60, h: 3600, hr: 3600, hour: 3600, hours: 3600, day: 86400, days: 86400, week: 604800, weeks: 604800, year: 31557600, years: 31557600 },
    area: { m2: 1, sqm: 1, km2: 1e6, ft2: 0.09290304, sqft: 0.09290304, acre: 4046.8564224, acres: 4046.8564224, ha: 10000, hectare: 10000, hectares: 10000 }
  };
  const temps = { c: 'C', celsius: 'C', f: 'F', fahrenheit: 'F', k: 'K', kelvin: 'K' };
  U.convert = function (src) {
    const m = /^\s*(-?[\d.,]+)\s*([a-z°/0-9]+)\s+(?:in|to|as|=)\s+([a-z°/0-9]+)\s*$/i.exec(src);
    if (!m) return null;
    const v = parseFloat(m[1].replace(/,/g, ''));
    const a = m[2].toLowerCase().replace('°', ''), b = m[3].toLowerCase().replace('°', '');
    if (temps[a] && temps[b]) {
      const toC = { C: (x) => x, F: (x) => (x - 32) * 5 / 9, K: (x) => x - 273.15 }[temps[a]](v);
      const out = { C: (x) => x, F: (x) => x * 9 / 5 + 32, K: (x) => x + 273.15 }[temps[b]](toC);
      return { value: U.num(Math.round(out * 100) / 100), unit: '°' + temps[b] };
    }
    for (const table of Object.values(units)) {
      if (table[a] != null && table[b] != null) return { value: U.num(Math.round((v * table[a] / table[b]) * 1e4) / 1e4), unit: m[3] };
    }
    return null;
  };

  // ---------- formatting ----------
  U.bytes = (n) => {
    if (!n && n !== 0) return '';
    const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
    while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
    return (i ? n.toFixed(1) : n) + ' ' + u[i];
  };
  U.time = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  U.day = (t) => {
    const d = new Date(t), now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (t >= start) return 'Today';
    if (t >= start - 86400e3) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  };

  // ---------- toast ----------
  let toastTimer;
  U.toast = function (text) {
    const el = document.getElementById('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2584);
  };

  // The loading mark: the Nautilus spiral tracing itself in, then out, while turning.
  const SPIRAL = 'M0 21 A21 21 0 0 1 21 0 A13 13 0 0 1 34 13 A8 8 0 0 1 26 21 A5 5 0 0 1 21 16 A3 3 0 0 1 24 13 A2 2 0 0 1 26 15 A1 1 0 0 1 25 16';
  U.spiral = () => {
    const wrap = document.createElement('span');
    wrap.className = 'spiral';
    wrap.innerHTML = '<svg viewBox="-2 -8.5 38 38" aria-hidden="true"><path pathLength="1" d="' + SPIRAL + '"/></svg>';
    return wrap;
  };

  // Empty panels: a faint Fibonacci tiling (squares 21, 13, 8, 5, 3, 2, 1, 1) with the spiral through it.
  const TILES = [[0, 0, 21], [21, 0, 13], [26, 13, 8], [21, 16, 5], [21, 13, 3], [24, 13, 2], [24, 15, 1], [25, 15, 1]];
  U.goldenEmpty = (text) => {
    const box = document.createElement('div');
    box.className = 'empty golden';
    box.innerHTML = '<svg viewBox="-0.5 -0.5 35 22" aria-hidden="true">' +
      TILES.map(([x, y, s]) => `<rect x="${x}" y="${y}" width="${s}" height="${s}"/>`).join('') +
      '<path d="' + SPIRAL + '"/></svg>';
    const p = document.createElement('p');
    p.textContent = text;
    box.append(p);
    return box;
  };

  // Download progress: the same spiral, filling from its eye outward like a growing shell.
  // The part still to come is a dotted guide; p is 0..1, or null when the size is unknown
  // (then it traces like the loading mark).
  U.spiralProgress = (p, size = 21) => {
    const wrap = document.createElement('span');
    wrap.className = 'spiral-progress' + (p == null ? ' unknown' : '');
    wrap.style.width = wrap.style.height = size + 'px';
    wrap.innerHTML = '<svg viewBox="-2 -8.5 38 38" aria-hidden="true">' +
      '<path class="track" pathLength="1" d="' + SPIRAL + '"/>' +
      '<path class="fill" pathLength="1" d="' + SPIRAL + '"/></svg>';
    U.setSpiralProgress(wrap, p);
    return wrap;
  };
  U.setSpiralProgress = (wrap, p) => {
    const fill = wrap.querySelector('.fill');
    wrap.classList.toggle('unknown', p == null);
    if (p == null) { fill.style.strokeDasharray = ''; return; }
    const v = Math.max(0, Math.min(1, p));
    // The path runs from the outer edge to the eye, so show its last v of length.
    fill.style.strokeDasharray = `0 ${(1 - v).toFixed(4)} ${v.toFixed(4)} 1`;
    wrap.setAttribute('aria-label', Math.round(v * 100) + '%');
  };

  // Uncaught errors in the browser UI go to the log file.
  window.addEventListener('error', (e) => { try { api.log('error', e.message, (e.filename || '').split('?')[0] + ':' + e.lineno, e.error && e.error.stack || ''); } catch (x) {} });
  window.addEventListener('unhandledrejection', (e) => { try { api.log('rejection', e.reason && (e.reason.stack || e.reason.message) || e.reason); } catch (x) {} });

  // ---------- menus (tab menu, page menu, address menu) ----------
  U.menu = function (x, y, items) {
    U.closeMenu();
    const scrim = document.getElementById('menu-scrim');
    const el = U.h('div.menu', { role: 'menu' });
    items.forEach((it) => {
      if (!it) return;
      if (it.divider) { el.append(U.h('div.dv')); return; }
      const b = U.h('button.mi' + (it.bold ? '.bold' : ''), { role: 'menuitem', disabled: it.disabled ? true : null },
        U.h('span', { text: it.label }), U.h('span', { text: it.key || '' }));
      b.addEventListener('click', () => { U.closeMenu(); it.act && it.act(); });
      el.append(b);
    });
    document.body.append(el);
    const r = el.getBoundingClientRect();
    const left = Math.min(x, innerWidth - r.width - 8), top = Math.min(y, innerHeight - r.height - 8);
    el.style.left = Math.max(8, left) + 'px';
    el.style.top = Math.max(8, top) + 'px';
    scrim.classList.add('show');
    const first = el.querySelector('.mi:not(:disabled)');
    U._menu = el;
    el.addEventListener('keydown', (e) => {
      const btns = [...el.querySelectorAll('.mi:not(:disabled)')];
      const i = btns.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); (btns[i + 1] || btns[0]).focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); (btns[i - 1] || btns[btns.length - 1]).focus(); }
      if (e.key === 'Escape') U.closeMenu();
    });
    if (first && U._menuByKey) first.focus();
    return el;
  };
  U.closeMenu = function () {
    if (U._menu) { U._menu.remove(); U._menu = null; }
    document.getElementById('menu-scrim').classList.remove('show');
  };

  // A click anywhere outside an open menu closes it. Without this the full-window
  // scrim swallowed every click and the browser looked frozen.
  (function () {
    const scrim = document.getElementById('menu-scrim');
    if (!scrim) return;
    const off = (e) => { e.preventDefault(); U.closeMenu(); };
    scrim.addEventListener('mousedown', off);
    scrim.addEventListener('contextmenu', off);
    scrim.addEventListener('wheel', () => U.closeMenu(), { passive: true });
    window.addEventListener('blur', () => U.closeMenu());
    window.addEventListener('resize', () => U.closeMenu());
  })();

  U.debounce =(fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  U.esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  window.U = U;
})();
