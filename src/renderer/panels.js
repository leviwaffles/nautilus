// The six toolbar panels: bookmarks, extensions, shortcuts, history, downloads, settings.
// Each is 377 px wide and opens under its own icon.
(function () {
  const { h } = U;
  const api = window.api;
  const $ = (id) => document.getElementById(id);

  const SECTIONS = [
    ['bookmarks', 'Bookmarks', 'Ctrl + Shift + O'],
    ['extensions', 'Extensions', ''],
    ['shortcuts', 'Shortcuts', 'Ctrl + /'],
    ['history', 'History', 'Ctrl + H'],
    ['downloads', 'Downloads', 'Ctrl + J'],
    ['settings', 'Settings', 'Ctrl + ,']
  ];
  let open = null;      // which section is showing
  let stack = [];       // sub-views inside a panel (folder, site permissions…)
  let panelEl = null;
  const btns = {};

  SECTIONS.forEach(([key, label, kbd]) => {
    const name = label + (kbd ? ' (' + kbd + ')' : '');
    const line = U.icon(key); line.classList.add('ln');
    const solid = U.iconSolid(key); solid.classList.add('sd');
    const b = h('button.tb', { 'aria-label': name, title: name, 'aria-expanded': 'false' }, line, solid);
    b.addEventListener('click', () => (open === key ? App.closePanel() : App.openPanel(key)));
    btns[key] = b;
    $('tools').append(b);
  });

  App.panelOpen = () => !!open;
  App.panelName = () => open;
  App.openPanel = (key, sub) => {
    if (open === key && !sub) return;
    const swap = !!open;
    if (open) { btns[open].classList.remove('on'); btns[open].setAttribute('aria-expanded', 'false'); }
    open = key;
    stack = sub ? [sub] : [];
    btns[key].classList.add('on');
    btns[key].setAttribute('aria-expanded', 'true');
    const i = SECTIONS.findIndex((s) => s[0] === key);
    panelEl = h('div.panel', { role: 'dialog', 'aria-label': SECTIONS[i][1], style: { right: (13 + (5 - i) * 33) + 'px' } });
    if (swap) panelEl.style.animationDuration = '144ms';
    $('panel-host').replaceChildren(panelEl);
    $('scrim').classList.add('show');
    render();
  };
  App.closePanel = (instant) => {
    if (!open) return;
    btns[open].classList.remove('on');
    btns[open].setAttribute('aria-expanded', 'false');
    open = null;
    stack = [];
    $('scrim').classList.remove('show');
    const el = panelEl;
    panelEl = null;
    if (!el) return;
    if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) el.remove();
    else { el.classList.add('out'); setTimeout(() => el.remove(), 144); }
  };
  $('scrim').addEventListener('mousedown', () => App.closePanel());

  // The very first panel animation cost a ~67ms frame (the compositor sets up the
  // shadowed, scaling layer). Play it once, invisibly, while the browser is idle.
  App.inits.push(() => {
    const warm = () => {
      if (open) return;
      const w = h('div.panel', { 'aria-hidden': 'true', style: { opacity: '0.01', pointerEvents: 'none' } },
        h('div.panel-head', null, h('h2', { text: 'Bookmarks' })), h('div.panel-body', null, h('div', { text: 'History' })));
      $('panel-host').append(w);
      setTimeout(() => w.remove(), 377);
    };
    (window.requestIdleCallback || setTimeout)(warm, { timeout: 1597 });
  });

  // Re-render only if the given section is open.
  App.refreshPanel = (key) => { if (open && (!key || key === open)) render(true); };

  function render(keepScroll) {
    if (!panelEl) return;
    const body = panelEl.querySelector('.panel-body');
    const scroll = keepScroll && body ? body.scrollTop : 0;
    const view = VIEWS[stack.length ? stack[stack.length - 1].view : open](stack[stack.length - 1] || {});
    const head = h('div.panel-head', null,
      h('span', { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 } },
        stack.length ? backBtn() : null,
        h('h2', { text: view.title, style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } })),
      view.action || null);
    const nodes = [head];
    if (view.search) nodes.push(view.search);
    const b = h('div.panel-body', null, view.body);
    nodes.push(b);
    panelEl.classList.toggle('wide', !!view.wide);
    panelEl.replaceChildren(...nodes);
    fitHeight(keepScroll);
    if (scroll) b.scrollTop = scroll;
    if (view.focus) view.focus.focus();
  }
  // Panels are golden heights: the smallest of 233, 377 or 610 that holds the content.
  // Past 610 the list scrolls. A change of step glides in 233ms.
  const HEIGHTS = [233, 377, 610];
  function fitHeight(animate) {
    const el = panelEl;
    if (!el) return;
    if (el.classList.contains('wide')) { el.style.height = ''; return; }
    const prev = el.offsetHeight;
    el.style.transition = 'none';
    el.style.height = 'auto';
    el.style.maxHeight = 'none';
    const need = el.scrollHeight;
    el.style.maxHeight = '';
    const step = HEIGHTS.find((x) => need <= x) || HEIGHTS[HEIGHTS.length - 1];
    if (animate && prev && prev !== step && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.style.height = prev + 'px';
      void el.offsetHeight;
      el.style.transition = 'height var(--t3) var(--ease)';
    }
    el.style.height = step + 'px';
  }
  App.fitPanel = () => fitHeight(true);
  function backBtn() {
    const b = h('button.tb.small', { 'aria-label': 'Back', title: 'Back' }, chev(true));
    b.addEventListener('click', () => { stack.pop(); render(); });
    return b;
  }
  function push(view) { stack.push(view); render(); }
  function chev(left) {
    const s = U.icon('chevron');
    if (left) s.style.transform = 'scaleX(-1)';
    return s;
  }
  function link(text, act) { const b = h('button.link', { text }); b.addEventListener('click', act); return b; }
  function row({ a, b, c, onClick, del, extra, title, cls = '', lead }) {
    const r = h('div.row' + (onClick ? '.click' : '') + cls, { title: title || null },
      lead || null,
      h('span.txt', null, h('span.a', { text: a }), b ? h('span.b', { text: b }) : null),
      c != null ? (typeof c === 'string' ? h('span.c', { text: c }) : c) : null,
      extra || null);
    if (onClick) { r.addEventListener('click', onClick); r.tabIndex = 0; r.addEventListener('keydown', (e) => { if (e.key === 'Enter') onClick(e); }); }
    if (del) {
      const d = h('button.del', { 'aria-label': 'Remove', title: 'Remove' }, U.icon('close'));
      d.addEventListener('click', (e) => { e.stopPropagation(); del(); });
      r.append(d);
    }
    return r;
  }
  function updateButton() {
    const b = h('button.set-update', { text: App.updateState || 'Restart to update' });
    b.addEventListener('click', (e) => { e.stopPropagation(); b.disabled = true; b.textContent = 'Restarting…'; api.invoke('install-update'); });
    return b;
  }
  function sw(on, onToggle, label) {
    const s = h('button.switch', { role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': label }, h('span'));
    s.addEventListener('click', (e) => { e.stopPropagation(); const v = s.getAttribute('aria-checked') !== 'true'; s.setAttribute('aria-checked', v ? 'true' : 'false'); onToggle(v); });
    return s;
  }
  function searchBox(placeholder, value, onInput) {
    const inp = h('input', { placeholder, spellcheck: 'false', 'aria-label': placeholder, value: value || '' });
    const wrap = h('label.panel-search', null, U.icon('history', 13).cloneNode(true), h('span.field', null, inp));
    wrap.firstChild.replaceWith(searchIcon());
    new GlideCaret(inp, { height: 15 });
    inp.addEventListener('input', () => onInput(inp.value));
    return { wrap, inp };
  }
  function searchIcon() {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('width', 13); s.setAttribute('height', 13); s.setAttribute('viewBox', '0 0 13 13');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.2'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<circle cx="5.5" cy="5.5" r="4"/><path d="M8.5 8.5L12 12"/>';
    return s;
  }
  function openUrl(url, e) {
    const bg = e && (e.ctrlKey || e.button === 1);
    App.closePanel();
    if (bg) App.go(url, { background: true });
    else if (e && e.shiftKey) App.go(url, { newTab: true });
    else {
      const t = App.active();
      App.navigate(t, url);
    }
  }

  // ---------------- bookmarks ----------------
  // Tree: { id, title, url } or { id, title, children: [] }. Root is a folder.
  App.bookmarks = { id: 'root', title: 'Bookmarks', children: [] };
  App.flatBookmarks = () => { const out = []; (function walk(n) { (n.children || []).forEach((c) => (c.children ? walk(c) : out.push(c))); })(App.bookmarks); return out; };
  App.isBookmarked = (url) => !!url && App.flatBookmarks().some((b) => b.url === url);
  const bid = () => 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function saveBookmarks() { api.storeWrite('bookmarks', App.bookmarks); App.updateToolbar(); App.refreshPanel('bookmarks'); }
  function findFolder(id, n = App.bookmarks) {
    if (n.id === id) return n;
    for (const c of n.children || []) { if (c.children) { const f = findFolder(id, c); if (f) return f; } }
    return null;
  }
  function removeNode(id, n = App.bookmarks) {
    const i = (n.children || []).findIndex((c) => c.id === id);
    if (i >= 0) { n.children.splice(i, 1); return true; }
    return (n.children || []).some((c) => c.children && removeNode(id, c));
  }
  App.toggleBookmark = () => {
    const t = App.active();
    if (!t || !t.url) return;
    const hit = App.flatBookmarks().find((b) => b.url === t.url);
    if (hit) { removeNode(hit.id); U.toast('Bookmark removed'); }
    else { App.bookmarks.children.unshift({ id: bid(), title: t.title || U.pretty(t.url), url: t.url, at: Date.now() }); U.toast('Bookmarked'); App.bookmarkBloom(); }
    saveBookmarks();
  };
  // The bloom plays only when a page is added, never when the toolbar redraws.
  App.bookmarkBloom = () => {
    const b = document.getElementById('star-btn');
    if (!b || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    b.classList.remove('blooming');
    void b.offsetWidth;
    b.classList.add('blooming');
    clearTimeout(b._bloomT);
    b._bloomT = setTimeout(() => b.classList.remove('blooming'), 987);
  };
  App.addBookmarks = (folderTitle, nodes) => {
    App.bookmarks.children.push({ id: bid(), title: folderTitle, children: nodes });
    saveBookmarks();
  };
  App.newBookmarkId = bid;
  let bmQuery = '';
  const VIEWS = {};
  VIEWS.bookmarks = (sub) => {
    const folder = sub.folder ? findFolder(sub.folder) || App.bookmarks : App.bookmarks;
    const t = App.active();
    const canAdd = t && t.url && /^https?:|^file:/.test(t.url);
    const starred = canAdd && App.isBookmarked(t.url);
    const action = h('span', { style: { display: 'flex', gap: '13px' } },
      canAdd ? link(starred ? 'Remove this page' : 'Bookmark this page', () => App.toggleBookmark()) : null,
      link('New folder', () => {
        const name = 'New folder';
        folder.children.push({ id: bid(), title: name, children: [] });
        saveBookmarks();
      }));
    const s = !sub.folder ? searchBox('Search bookmarks', bmQuery, (v) => { bmQuery = v; App.refreshPanel('bookmarks'); setTimeout(() => { const i = panelEl && panelEl.querySelector('.panel-search input'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 0); }) : null;
    let items;
    if (bmQuery && !sub.folder) {
      const q = bmQuery.toLowerCase();
      items = App.flatBookmarks().filter((b) => (b.title + ' ' + b.url).toLowerCase().includes(q));
    } else items = folder.children;
    const body = items.length ? items.map((n) => n.children
      ? row({ a: n.title, b: 'Folder · ' + countPages(n) + (countPages(n) === 1 ? ' page' : ' pages'), c: chev(), onClick: () => push({ view: 'bookmarks', folder: n.id, title: n.title }), del: () => { removeNode(n.id); saveBookmarks(); }, extra: renameBtn(n) })
      : bookmarkRow(n))
      : U.goldenEmpty(bmQuery ? 'No bookmarks match.' : sub.folder ? 'This folder is empty.' : 'Press Ctrl + D on any page to bookmark it.');
    return { title: sub.folder ? folder.title : 'Bookmarks', action, search: s && s.wrap, body };
  };
  function countPages(n) { return (n.children || []).reduce((a, c) => a + (c.children ? countPages(c) : 1), 0); }
  function renameBtn(n) {
    const b = h('button.del', { 'aria-label': 'Rename', title: 'Rename' });
    b.innerHTML = '<svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M2 11l1-3 6-6 2 2-6 6z"/></svg>';
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const r = b.closest('.row');
      const inp = h('input.sub-input', { value: n.title, 'aria-label': 'Name' });
      const field = h('span.field', null, inp);
      r.querySelector('.txt').replaceChildren(field);
      new GlideCaret(inp, { height: 15 });
      inp.focus(); inp.select();
      const done = () => { n.title = inp.value.trim() || n.title; saveBookmarks(); };
      inp.addEventListener('keydown', (k) => { k.stopPropagation(); if (k.key === 'Enter') done(); if (k.key === 'Escape') App.refreshPanel('bookmarks'); });
      inp.addEventListener('blur', done);
      inp.addEventListener('click', (k) => k.stopPropagation());
    });
    return b;
  }
  function bookmarkRow(n) {
    const r = row({ a: n.title || U.pretty(n.url), b: U.pretty(n.url), onClick: (e) => openUrl(n.url, e), del: () => { removeNode(n.id); saveBookmarks(); }, extra: renameBtn(n), title: n.url });
    r.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); App.go(n.url, { background: true }); } });
    r.draggable = true;
    r.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/uri-list', n.url); e.dataTransfer.setData('text/plain', n.url); });
    return r;
  }

  // ---------------- extensions ----------------
  VIEWS.extensions = () => {
    const list = App.extensions || [];
    const action = link('Get extensions', () => {
      U.menu(innerWidth - 233 - 21, 89, [
        { label: 'Open the Chrome Web Store', act: () => openUrl('https://chromewebstore.google.com/') },
        { label: 'Load an unpacked folder…', act: async () => { const r = await api.invoke('ext-load'); if (r && r.error) U.toast(r.error); App.loadExtensions(); } }
      ]);
    });
    const body = list.length ? list.map((x) => row({
      lead: extLogo(x),
      a: x.name, b: x.description || ('Version ' + x.version),
      c: sw(x.enabled, async (v) => { await api.invoke('ext-toggle', x.id, v); App.loadExtensions(); }, x.name),
      del: async () => { await api.invoke('ext-remove', x.id); App.loadExtensions(); }
    })) : U.goldenEmpty('No extensions yet. Install one from the Chrome Web Store, or load an unpacked folder.');
    return { title: 'Extensions', action, body };
  };
  // Each logo opens the extension's popup (or its options page), drawn in the two colours.
  function extLogo(x) {
    const b = h('button.ext-logo', { 'aria-label': 'Open ' + x.name, title: x.enabled ? 'Open ' + x.name : x.name + ' is off', disabled: x.enabled ? null : true },
      x.icon ? h('img', { src: x.icon, alt: '' }) : h('span.ext-letter', { text: (x.name || '?').trim().charAt(0).toUpperCase() }));
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const r = b.getBoundingClientRect();
      const t = App.active(); let tabId = 0; try { tabId = t && t.wv && t.ready ? t.wv.getWebContentsId() : 0; } catch (err) {}
      // The popup hangs under the logo, inside the window.
      const res = await api.invoke('ext-open', x.id, { tabId, rect: { x: r.left, y: r.top, width: r.width, height: r.height } }).catch(() => ({ error: 'That extension could not open.' }));
      if (res && res.url) { App.go(res.url, { newTab: true }); App.closePanel && App.closePanel(); }
      else if (res && res.ok) App.closePanel && App.closePanel(true);
      else if (res && res.error) U.toast(res.error);
    });
    return b;
  }
  App.loadExtensions = async () => { try { App.extensions = await api.invoke('ext-list'); } catch (e) { App.extensions = []; } App.refreshPanel('extensions'); };

  // ---------------- shortcuts ----------------
  const SHORTCUTS = [
    ['Tabs', [['New tab', 'Ctrl + T'], ['Close tab', 'Ctrl + W'], ['Reopen closed tab', 'Ctrl + Shift + T'], ['Next tab', 'Ctrl + Tab'], ['Previous tab', 'Ctrl + Shift + Tab'], ['Go to tab 1 to 8', 'Ctrl + 1–8'], ['Go to last tab', 'Ctrl + 9'], ['New window', 'Ctrl + N'], ['Private window', 'Ctrl + Shift + N']]],
    ['Pages', [['Back', 'Alt + Left'], ['Forward', 'Alt + Right'], ['Reload', 'Ctrl + R'], ['Reload without cache', 'Ctrl + Shift + R'], ['Find in page', 'Ctrl + F'], ['Zoom in / out / reset', 'Ctrl + = / − / 0'], ['Reader mode', 'F9'], ['Print or save as PDF', 'Ctrl + P'], ['Full screen', 'F11'], ['Developer tools', 'F12']]],
    ['Address bar', [['Focus address bar', 'Ctrl + L'], ['Paste and go', 'Ctrl + Shift + V'], ['Open in a new tab', 'Alt + Enter'], ['Add www. and .com', 'Ctrl + Enter']]],
    ['Panels', [['Bookmark this page', 'Ctrl + D'], ['Bookmarks', 'Ctrl + Shift + O'], ['History', 'Ctrl + H'], ['Downloads', 'Ctrl + J'], ['Settings', 'Ctrl + ,'], ['Shortcuts', 'Ctrl + /']]],
    ['Mouse', [['Open link in background', 'Middle-click'], ['Close tab', 'Middle-click tab'], ['Auto-scroll', 'Middle-click page'], ['Back / forward', 'Mouse buttons']]]
  ];
  VIEWS.shortcuts = () => ({
    title: 'Shortcuts',
    body: SHORTCUTS.map(([group, list]) => [h('div.group-label', { text: group }), ...list.map(([a, k]) => row({ a, c: h('kbd', { text: k }) }))]).flat()
  });

  // ---------------- history ----------------
  let histQuery = '';
  let histCache = [];
  VIEWS.history = () => {
    const action = link('Clear browsing data', () => push({ view: 'clear', title: 'Clear browsing data' }));
    const s = searchBox('Search history', histQuery, U.debounce((v) => { histQuery = v; loadHistory(); }, 89));
    const body = h('div');
    renderHistory(body);
    if (!histCache._loaded) loadHistory();
    return { title: 'History', action, search: s.wrap, body };
  };
  async function loadHistory() {
    histCache = await api.historyRead({ query: histQuery, limit: 377 });
    histCache._loaded = true;
    if (open === 'history' && !stack.length) {
      const body = panelEl.querySelector('.panel-body > div');
      if (body) { renderHistory(body); fitHeight(true); }
    }
  }
  function renderHistory(body) {
    body.replaceChildren();
    if (!histCache.length) { body.append(U.goldenEmpty(App.isPrivate ? 'Private windows keep no history.' : histQuery ? 'Nothing matches.' : 'Pages you visit show up here.')); return; }
    let day = '';
    histCache.forEach((x) => {
      const d = U.day(x.at);
      if (d !== day) { day = d; body.append(h('div.group-label', { text: d })); }
      const r = row({ a: x.title || U.pretty(x.url), b: U.pretty(x.url), c: U.time(x.at), onClick: (e) => openUrl(x.url, e), del: () => { api.historyRemove(x.at); histCache = histCache.filter((y) => y !== x); r.remove(); }, title: x.url });
      r.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); App.go(x.url, { background: true }); } });
      body.append(r);
    });
  }
  VIEWS.clear = () => {
    let range = 'hour';
    const opts = [['hour', 'Last hour'], ['day', 'Last 24 hours'], ['all', 'All time, with cookies and cache']];
    const list = h('div');
    const draw = () => list.replaceChildren(...opts.map(([k, label]) => row({ a: label, c: h('span.c', { text: range === k ? 'Selected' : '' }), onClick: () => { range = k; draw(); } })));
    draw();
    const go = h('button.btn.primary', { text: 'Clear' });
    go.addEventListener('click', () => { api.historyClear({ range }); histCache = []; histCache._loaded = false; U.toast('Browsing data cleared'); stack.pop(); render(); loadHistory(); });
    return { title: 'Clear browsing data', body: [list, h('div', { style: { display: 'flex', justifyContent: 'flex-end', paddingTop: '13px' } }, go)] };
  };
  App.historyChanged = U.debounce(() => { histCache._loaded = false; if (open === 'history') loadHistory(); }, 377);

  // ---------------- downloads ----------------
  App.downloads = [];
  const live = new Map();
  App.onDownload = (d) => {
    live.set(d.id, d);
    const first = !App.downloads.some((x) => x.id === d.id);
    App.downloads = [d, ...App.downloads.filter((x) => x.id !== d.id)];
    if (first && d.state === 'progressing') U.toast('Downloading ' + d.name);
    if (d.state === 'completed') U.toast('Downloaded ' + d.name);
    // The toolbar button turns into a spiral that fills with the combined progress.
    const going = [...live.values()].filter((x) => x.state === 'progressing' || x.state === 'paused');
    const b = btns.downloads;
    b.classList.toggle('busy', going.length > 0);
    let ring = b.querySelector('.dl-spiral');
    if (going.length) {
      const total = going.reduce((s, x) => s + (x.total || 0), 0);
      const got = going.reduce((s, x) => s + (x.total ? x.received : 0), 0);
      const p = going.every((x) => x.total) && total ? got / total : null;
      if (!ring) { ring = U.spiralProgress(p, 16); ring.classList.add('dl-spiral'); b.append(ring); }
      else U.setSpiralProgress(ring, p);
    } else if (ring) ring.remove();
    App.refreshPanel('downloads');
  };
  VIEWS.downloads = () => {
    const action = h('span', { style: { display: 'flex', gap: '13px' } },
      App.downloads.length ? link('Clear', () => { api.downloadsClear(); App.downloads = App.downloads.filter((d) => d.state === 'progressing'); App.refreshPanel('downloads'); }) : null,
      link('Open folder', () => api.downloadShow('')));
    const body = App.downloads.length ? App.downloads.map((d) => {
      const done = d.state === 'completed';
      const going = d.state === 'progressing' || d.state === 'paused';
      let sub;
      if (going) sub = U.bytes(d.received) + (d.total ? ' of ' + U.bytes(d.total) : '') + (d.state === 'paused' ? ' · Paused' : '');
      else if (done) sub = U.bytes(d.total || d.received) + (/\.(pdf|png|jpe?g|gif|webp|svg|txt|html?)$/i.test(d.name) ? ' · Opens in the browser' : ' · Drag to your desktop');
      else sub = d.state === 'cancelled' ? 'Cancelled' : 'Failed';
      let c = null;
      if (going) c = U.spiralProgress(d.total ? d.received / d.total : null, 34);
      else if (done) c = 'Done';
      const r = row({
        a: d.name, b: sub, c,
        onClick: done ? (e) => {
          if (/\.(pdf|png|jpe?g|gif|webp|svg|txt)$/i.test(d.name) && !e.shiftKey) openUrl('file:///' + d.path.replace(/\\/g, '/'), { button: 0 });
          else api.downloadOpen(d.path);
        } : null,
        del: going ? () => api.downloadCancel(d.id) : () => { api.downloadRemove(d.id); App.downloads = App.downloads.filter((x) => x.id !== d.id); App.refreshPanel('downloads'); },
        title: d.path || d.url
      });
      if (going) { const p = h('button.del', { 'aria-label': d.state === 'paused' ? 'Resume' : 'Pause', title: d.state === 'paused' ? 'Resume' : 'Pause', text: d.state === 'paused' ? '▸' : '❙❙' }); p.style.fontSize = '8px'; p.addEventListener('click', (e) => { e.stopPropagation(); api.downloadPause(d.id); }); r.insertBefore(p, r.lastChild); }
      if (done) {
        // Drag a finished download straight onto the desktop or into another app.
        r.draggable = true;
        r.addEventListener('dragstart', (e) => { e.preventDefault(); api.downloadDrag(d.path); });
        r.addEventListener('contextmenu', (e) => { e.preventDefault(); U.menu(e.clientX, e.clientY, [
          { label: 'Open', act: () => api.downloadOpen(d.path) },
          { label: 'Show in folder', act: () => api.downloadShow(d.path) },
          { label: 'Copy link', act: () => api.clipboardWrite(d.url) },
          { divider: true },
          { label: 'Remove from list', act: () => { api.downloadRemove(d.id); App.downloads = App.downloads.filter((x) => x.id !== d.id); App.refreshPanel('downloads'); } }
        ]); });
      }
      return r;
    }) : U.goldenEmpty('Files you download show up here.');
    return { title: 'Downloads', action, body };
  };

  // ---------------- settings ----------------
  let settingsSection = 'Search';
  const S = (k) => App.settings[k];
  const set = (patch) => { App.settings = { ...App.settings, ...patch }; api.settingsWrite(patch); };
  function toggleRow(key, a, b, after) { return row({ a, b, c: sw(!!S(key), (v) => { set({ [key]: v }); after && after(v); }, a) }); }
  VIEWS.settings = () => {
    const eng = U.engines[S('engine')] || U.engines.duckduckgo;
    const body = [
      row({ a: 'Search engine', b: 'Type y cats for YouTube', c: eng.name + '  ›', onClick: (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        U.menu(r.right - 233, r.bottom, Object.entries(U.engines).map(([k, v]) => ({ label: v.name, bold: k === S('engine'), act: () => { set({ engine: k }); App.refreshPanel('settings'); } })));
      } }),
      toggleRow('suggest', 'Search suggestions', 'From your search engine as you type'),
      toggleRow('restore', 'Restore last session', 'When the browser opens'),
      toggleRow('adblock', 'Block ads and trackers', 'Built in'),
      toggleRow('sleep', 'Put idle tabs to sleep', 'Saves memory after 13 minutes'),
      toggleRow('zoomSite', 'Remember zoom per site', 'Pages'),
      toggleRow('smooth', 'Smooth scrolling', 'Pages · applies after a restart'),
      toggleRow('spell', 'Spell check', 'Text boxes'),
      row({ a: 'Autofill addresses and forms', b: 'Never saves passwords', c: h('span', { style: { display: 'flex', gap: '13px', alignItems: 'center' } }, link('Edit', () => push({ view: 'autofill', title: 'Autofill' })), sw(!!S('autofill'), (v) => set({ autofill: v }), 'Autofill')) }),
      toggleRow('askSave', 'Ask where to save files', 'Downloads'),
      row({ a: 'Download folder', b: S('downloadDir') || 'Downloads', c: '›', onClick: async () => { const d = await api.invoke('choose-folder'); if (d) { set({ downloadDir: d }); App.refreshPanel('settings'); } } }),
      row({ a: 'Site permissions', b: 'Camera, location, pop-ups', c: '›', onClick: () => push({ view: 'perms', title: 'Site permissions' }) }),
      row({ a: 'Import from Chrome or Edge', b: 'Bookmarks and history', c: '›', onClick: () => push({ view: 'import', title: 'Import' }) }),
      row({ a: 'Default browser', b: App.defaultState || 'Open links from other apps here', c: 'Make default  ›', onClick: async () => { const r = await api.invoke('make-default'); if (r) U.toast(r); } }),
      row({ a: 'Clear browsing data', b: 'History, cookies and cache', c: '›', onClick: () => push({ view: 'clear', title: 'Clear browsing data' }) }),
      row({ a: 'About', b: (App.name || '') + ' ' + (App.version || ''), c: App.updateReady ? updateButton() : (App.updateState || 'Check for updates'), onClick: async () => { if (App.updateReady) return api.invoke('install-update'); App.updateState = 'Checking…'; App.refreshPanel('settings'); App.updateState = await api.invoke('check-update'); App.refreshPanel('settings'); } })
    ];
    // A golden rectangle: sections on the left (233px), the chosen section's rows on the right (377px).
    const groups = [
      ['Search', [0, 1]],
      ['Browsing', [2, 4, 5, 6, 7]],
      ['Privacy', [3, 11, 14]],
      ['Autofill and downloads', [8, 9, 10]],
      ['Import and default', [12, 13]],
      ['About', [15]]
    ];
    if (!groups.some((g) => g[0] === settingsSection)) settingsSection = groups[0][0];
    const nav = h('nav.set-nav', { 'aria-label': 'Settings sections' }, ...groups.map(([name]) => {
      const b = h('button.set-tab' + (name === settingsSection ? '.on' : ''), { type: 'button', text: name, 'aria-current': name === settingsSection ? 'true' : null });
      b.addEventListener('click', () => { settingsSection = name; App.refreshPanel('settings'); });
      return b;
    }));
    const pane = h('div.set-pane', null, ...groups.find((g) => g[0] === settingsSection)[1].map((i) => body[i]));
    return { title: 'Settings', body: h('div.set-split', null, nav, pane), wide: true };
  };

  VIEWS.perms = () => {
    const body = h('div', null, h('div.empty', { text: 'Loading…' }));
    api.storeRead('permissions', {}).then((perms) => {
      const hosts = Object.keys(perms).sort();
      const names = { media: 'Camera and microphone', geolocation: 'Location', notifications: 'Notifications', 'popups': 'Pop-ups', midi: 'MIDI', 'clipboard-read': 'Clipboard', 'display-capture': 'Screen sharing', 'idle-detection': 'Idle detection', openExternal: 'Open apps', hid: 'HID devices', serial: 'Serial ports', usb: 'USB devices' };
      if (!hosts.length) { body.replaceChildren(U.goldenEmpty('When a site asks for your camera, location or pop-ups, your answer is kept here.')); return; }
      body.replaceChildren(...hosts.flatMap((host) => [h('div.group-label', { text: host }), ...Object.entries(perms[host]).map(([p, v]) => row({
        a: names[p] || p, c: link(v === 'allow' ? 'Allowed' : 'Blocked', () => { perms[host][p] = v === 'allow' ? 'block' : 'allow'; api.storeWrite('permissions', perms); App.refreshPanel('settings'); }),
        del: () => { delete perms[host][p]; if (!Object.keys(perms[host]).length) delete perms[host]; api.storeWrite('permissions', perms); App.refreshPanel('settings'); }
      }))]));
    });
    return { title: 'Site permissions', body };
  };

  VIEWS.import = () => {
    const status = h('div.empty', { text: 'Imports bookmarks and history. Passwords are never imported.' });
    const go = (from) => async () => {
      status.textContent = 'Importing from ' + from + '…';
      const r = await api.invoke('import', from.toLowerCase());
      if (r.error) { status.textContent = r.error; return; }
      if (r.bookmarks && r.bookmarks.length) App.addBookmarks('From ' + from, r.bookmarks);
      status.textContent = `Imported ${r.bookmarkCount} bookmarks and ${r.historyCount} history entries from ${from}.`;
      App.historyChanged();
    };
    return { title: 'Import', body: [row({ a: 'Google Chrome', b: 'Default profile', c: '›', onClick: go('Chrome') }), row({ a: 'Microsoft Edge', b: 'Default profile', c: '›', onClick: go('Edge') }), status] };
  };

  VIEWS.autofill = () => {
    const fields = [['name', 'Full name'], ['email', 'Email'], ['tel', 'Phone'], ['organization', 'Company'], ['street', 'Street address'], ['city', 'Town or city'], ['region', 'State or region'], ['postal', 'Postcode'], ['country', 'Country']];
    const prof = App.autofill || {};
    const body = fields.map(([k, label]) => {
      const inp = h('input.sub-input', { value: prof[k] || '', placeholder: label, 'aria-label': label, spellcheck: 'false' });
      inp.addEventListener('input', U.debounce(() => { App.autofill = { ...(App.autofill || {}), [k]: inp.value }; api.storeWrite('autofill', App.autofill); }, 233));
      const f = h('span.field', { style: { height: '34px' } }, inp);
      setTimeout(() => new GlideCaret(inp, { height: 15 }), 0);
      return h('label', { style: { display: 'block', padding: '5px 0' } }, h('span', { text: label, style: { fontWeight: 500 } }), f);
    });
    body.push(h('div.empty', { text: 'Used to fill address and contact forms. Passwords are never saved.' }));
    return { title: 'Autofill', body };
  };

  // Panels follow keyboard shortcuts too.
  App.commands = App.commands || {};
  ['bookmarks', 'history', 'downloads', 'settings', 'shortcuts'].forEach((k) => { App.commands['panel-' + k] = () => (open === k ? App.closePanel() : App.openPanel(k)); });
  App.commands.bookmark = () => App.toggleBookmark();
})();
