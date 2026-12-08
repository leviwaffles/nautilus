// The browser window: tabs, pages, toolbar, address bar and keyboard commands.
(function () {
  const { h } = U;
  const api = window.api;
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const IS_PRIVATE = qs.get('private') === '1';
  const PARTITION = qs.get('partition') || 'persist:main';
  const boot = JSON.parse(qs.get('boot') || '{}');

  const App = window.App = window.App || {};
  // The sharpest icon a page offers: an SVG first, then the largest PNG (apple-touch-icon
  // included), so the 13px tab icon is drawn from a big source rather than a 16px .ico.
  const ICON_JS = `[...document.querySelectorAll('link[rel~="icon" i],link[rel="shortcut icon" i],link[rel~="apple-touch-icon" i],link[rel~="apple-touch-icon-precomposed" i],link[rel="mask-icon" i]')]
    .map(l => ({ href: l.href, sizes: l.getAttribute('sizes') || '', type: l.type || '', rel: l.rel.toLowerCase() }))`;
  async function bestIcon(wv, fallback) {
    try {
      const links = await wv.executeJavaScript(ICON_JS);
      if (!Array.isArray(links) || !links.length) return fallback[0] || '';
      const score = (l) => {
        if (!/^https?:|^data:image\//.test(l.href)) return -1;
        if (/svg/.test(l.type) || /\.svg(\?|$)/i.test(l.href)) return l.rel === 'mask-icon' ? 900 : 1000;
        if (/any/i.test(l.sizes)) return 950;
        // Touch icons are padded tiles that look tiny at 13px, so only use them as a last resort.
        if (/apple-touch/.test(l.rel)) return 12;
        const px = Math.max(0, ...String(l.sizes).split(/\s+/).map((s) => parseInt(s, 10) || 0));
        return px ? Math.min(px, 512) : 16;
      };
      const best = links.map((l) => [score(l), l.href]).filter((x) => x[0] >= 0).sort((a, b) => b[0] - a[0])[0];
      return best ? best[1] : fallback[0] || '';
    } catch (e) { return fallback[0] || ''; }
  }

  Object.assign(App, {
    tabs: [],
    activeId: null,
    settings: {},
    isPrivate: IS_PRIVATE
  });
  let uid = 0;
  const newId = () => 't' + (++uid);

  // ---------- tabs ----------
  function tabById(id) { return App.tabs.find((t) => t.id === id); }
  function active() { return tabById(App.activeId); }
  App.active = active;

  function createTab({ url = '', title = '', pinned = false, muted = false, activate = true, index = null, opener = null, lazy = false } = {}) {
    const t = { id: newId(), url, title: title || (url ? U.pretty(url) : 'New tab'), favicon: '', pinned, muted, loading: false, audible: false, wv: null, el: null, asleep: false, lastActive: Date.now(), reader: false, error: null, canBack: false, canFwd: false, opener };
    let at = index != null ? index : App.tabs.length;
    if (index == null && opener) {
      // Open next to the tab it came from, after its other children.
      const oi = App.tabs.findIndex((x) => x.id === opener);
      at = oi + 1;
      while (App.tabs[at] && App.tabs[at].opener === opener) at++;
    }
    if (!pinned) at = Math.max(at, App.tabs.filter((x) => x.pinned).length);
    App.tabs.splice(at, 0, t);
    if (url && !activate && !lazy) ensureWebview(t);
    if (lazy) t.asleep = true;
    renderTabs();
    if (activate) selectTab(t.id);
    saveState();
    return t;
  }
  App.createTab = createTab;

  function selectTab(id) {
    const t = tabById(id);
    if (!t) return;
    const prev = active();
    if (prev && prev !== t) { prev.lastActive = Date.now(); prev.addrDraft = document.activeElement === $('addr') ? $('addr').value : null; }
    App.activeId = id;
    t.lastActive = Date.now();
    setStatus('');
    if (t.url && !t.wv) ensureWebview(t);
    App.tabs.forEach((x) => { if (x.wv) x.wv.classList.toggle('active', x === t && !!x.url); });
    renderTabs();
    updateToolbar();
    showNewTab(!t.url);
    App.closeFind && App.closeFind(true);
    App.showReader && App.showReader(t);
    App.showError && App.showError(t);
    App.closePanel && App.closePanel();
    if (!t.url) setTimeout(() => $('nt-q').focus(), 0);
    else if (t.addrDraft) { $('addr').focus(); $('addr').value = t.addrDraft; }
    else if (document.activeElement === $('addr') || document.activeElement === $('nt-q')) { document.activeElement.blur(); }
    if (t.wv && t.url && !t.addrDraft) setTimeout(() => { try { if (document.activeElement !== $('addr')) t.wv.focus(); } catch (e) {} }, 0);
    saveState();
  }
  App.selectTab = selectTab;

  function closeTab(id, { animate = true } = {}) {
    const i = App.tabs.findIndex((x) => x.id === id);
    if (i < 0) return;
    const t = App.tabs[i];
    if (t.url) api.closedPush({ url: t.url, title: t.title, pinned: t.pinned, index: i });
    App.tabs.splice(i, 1);
    if (App.activeId === id) {
      // Go back to the opener if it's still there, else the tab to the right, else left.
      const op = t.opener && tabById(t.opener);
      const next = op || App.tabs[i] || App.tabs[i - 1];
      if (next) selectTab(next.id);
    }
    const drop = () => { if (t.wv) t.wv.remove(); if (t.el) t.el.remove(); };
    if (animate && t.el && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      t.el.classList.add('closing');
      setTimeout(drop, 233);
    } else drop();
    if (!App.tabs.length) {
      createTab();
    }
    renderTabs();
    saveState();
  }
  App.closeTab = closeTab;

  async function reopenClosed() {
    const t = await api.closedPop();
    if (!t) { U.toast('No closed tabs'); return; }
    createTab({ url: t.url, title: t.title, pinned: t.pinned, index: Math.min(t.index ?? App.tabs.length, App.tabs.length) });
  }
  App.reopenClosed = reopenClosed;

  function navigate(t, url) {
    if (!t) return;
    t.error = null;
    t.reader = false;
    App.showReader && App.showReader(t);
    App.showError && App.showError(t);
    const wasEmpty = !t.url;
    t.url = url;
    t.title = U.pretty(url);
    if (!t.wv) ensureWebview(t);
    else t.wv.loadURL(url).catch(() => {});
    if (t.id === App.activeId) {
      t.wv.classList.add('active');
      showNewTab(false);
      if (wasEmpty || document.activeElement === $('addr') || document.activeElement === $('nt-q')) { document.activeElement.blur(); setTimeout(() => t.wv.focus(), 0); }
    }
    renderTabs();
    updateToolbar();
    saveState();
  }
  App.navigate = navigate;
  App.go = (url, { newTab = false, background = false } = {}) => {
    if (newTab || background) return createTab({ url, activate: !background, opener: App.activeId });
    navigate(active(), url);
  };

  // ---------- webviews ----------
  function ensureWebview(t) {
    if (t.wv) return t.wv;
    const wv = document.createElement('webview');
    wv.setAttribute('partition', PARTITION);
    wv.setAttribute('allowpopups', '');
    wv.setAttribute('webpreferences', 'contextIsolation=yes, spellcheck=yes, scrollBounce=no');
    wv.setAttribute('src', t.url);
    t.wv = wv;
    t.asleep = false;
    bindWebview(t, wv);
    $('content').insertBefore(wv, $('newtab'));
    if (t.id === App.activeId) wv.classList.add('active');
    return wv;
  }

  // Thin ink scrollbars on pages. They show while you scroll or hover the bar, then fade (see preload/page.js).
  const SCROLLBAR_CSS = '::-webkit-scrollbar{width:8px;height:8px;background:transparent}' +
    '::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}' +
    '::-webkit-scrollbar-thumb{background-color:rgba(39,39,39,var(--nautilus-sb,0));border:2px solid transparent;border-radius:8px;background-clip:padding-box}' +
    '::-webkit-scrollbar-thumb:hover,::-webkit-scrollbar-thumb:active{background-color:#272727}' +
    '::-webkit-scrollbar-button{display:none}';
  function bindWebview(t, wv) {
    const isActive = () => t.id === App.activeId;
    wv.addEventListener('dom-ready', () => {
      t.ready = true;
      wv.insertCSS(SCROLLBAR_CSS);
      wv.setAudioMuted(!!t.muted);
      App.applyZoom && App.applyZoom(t);
      if (isActive()) updateToolbar();
    });
    wv.addEventListener('did-start-loading', () => { t.loading = true; t.error = null; renderTab(t); if (isActive()) updateToolbar(); });
    wv.addEventListener('did-stop-loading', () => { t.loading = false; renderTab(t); if (isActive()) updateToolbar(); });
    wv.addEventListener('did-navigate', (e) => onNav(t, e.url, true));
    wv.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) onNav(t, e.url, false); });
    wv.addEventListener('page-title-updated', (e) => {
      t.title = e.title || U.pretty(t.url);
      renderTab(t);
      if (!IS_PRIVATE) api.historyTitle({ url: t.url, title: t.title });
      saveState();
    });
    wv.addEventListener('page-favicon-updated', (e) => {
      const list = e.favicons || [];
      t.favicon = list[0] || '';
      renderTab(t);
      bestIcon(wv, list).then((u) => { if (u && u !== t.favicon) { t.favicon = u; renderTab(t); } });
    });
    wv.addEventListener('media-started-playing', () => { t.audible = true; renderTab(t); if (isActive()) updateToolbar(); });
    wv.addEventListener('media-paused', () => { t.audible = false; renderTab(t); if (isActive()) updateToolbar(); });
    wv.addEventListener('did-fail-load', (e) => {
      if (!e.isMainFrame || e.errorCode === -3 || e.errorCode === -2 && t.downloading) return;
      t.error = { code: e.errorCode, desc: e.errorDescription, url: e.validatedURL };
      t.title = U.host(e.validatedURL) || 'Page not found';
      t.favicon = '';
      renderTab(t);
      App.showError && App.showError(t);
    });
    wv.addEventListener('update-target-url', (e) => { if (isActive()) setStatus(e.url); });
    wv.addEventListener('mouseleave', () => setStatus(''));
    wv.addEventListener('enter-html-full-screen', () => document.body.classList.add('fs'));
    wv.addEventListener('leave-html-full-screen', () => document.body.classList.remove('fs'));
    wv.addEventListener('context-menu', (e) => App.pageMenu && App.pageMenu(t, e.params));
    wv.addEventListener('found-in-page', (e) => App.onFound && App.onFound(t, e.result));
    wv.addEventListener('ipc-message', (e) => App.onPageMessage && App.onPageMessage(t, e.channel, e.args));
    wv.addEventListener('focus', () => { App.closePanel && App.closePanel(); });
  }

  function onNav(t, url, full) {
    t.url = url;
    try { t.canBack = t.wv.canGoBack(); t.canFwd = t.wv.canGoForward(); } catch (e) {}
    if (full) { t.favicon = ''; t.error = null; App.hideError && App.hideError(t); }
    if (!IS_PRIVATE && /^https?:|^file:/.test(url)) { api.historyAdd({ url, title: t.title }); App.historyChanged && App.historyChanged(); }
    if (full && App.applyZoom) App.applyZoom(t);
    if (t.reader) { t.reader = false; App.showReader && App.showReader(t); }
    renderTab(t);
    if (t.id === App.activeId) updateToolbar();
    saveState();
  }

  // ---------- tab strip ----------
  // Tab elements are made at once (callers use t.el), but laying out the strip is
  // batched: opening or closing many tabs in one go costs one layout, not one per tab.
  let stripQueued = false;
  function renderTabs() {
    App.tabs.forEach((t) => { if (!t.el) t.el = buildTab(t); });
    if (stripQueued) return;
    stripQueued = true;
    queueMicrotask(layoutStrip);
  }
  // With one tab the tab strip is hidden: new tab and the window buttons move to the
  // end of the toolbar, and the toolbar becomes the window's drag area.
  let solo = null;
  function updateSolo() {
    const on = App.tabs.length === 1 && !IS_PRIVATE;
    if (on === solo) return;
    solo = on;
    document.body.classList.toggle('solo', on);
    const moving = [$('new-tab'), ...document.querySelectorAll('.winctl')];
    if (on) $('toolbar').append(...moving);
    else { $('tabs').after($('new-tab')); $('strip').append(...moving.slice(1)); }
  }
  function layoutStrip() {
    stripQueued = false;
    updateSolo();
    const box = $('tabs');
    const want = App.tabs.map((t) => { if (!t.el) t.el = buildTab(t); renderTab(t); return t.el; });
    // Keep closing tabs where they are until their animation ends.
    const current = [...box.children].filter((c) => c.classList.contains('tab') && !c.classList.contains('closing'));
    const same = current.length === want.length && current.every((c, i) => c === want[i]);
    // Move only tabs that are out of place: re-inserting a tab restarts its entry animation,
    // which made every tab slide in again when one was added.
    if (!same) {
      let prev = null;
      want.forEach((el) => {
        let next = prev ? prev.nextElementSibling : box.firstElementChild;
        while (next && next.classList.contains('closing')) next = next.nextElementSibling;
        if (next !== el) box.insertBefore(el, prev ? prev.nextSibling : box.firstChild);
        prev = el;
      });
    }
    const width = box.parentElement.clientWidth - 34 * 4 - 55 * 3 - 13;
    const per = App.tabs.filter((t) => !t.pinned).length;
    const pinnedW = App.tabs.filter((t) => t.pinned).length * 39;
    const each = per ? (width - pinnedW) / per - 5 : 233;
    App.tabs.forEach((t) => t.el.classList.toggle('narrow', each < 89 && !t.pinned));
    // Keep the active tab in view in an overflowing strip.
    const a = active();
    if (a && a.el && each < 34) a.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  App.renderTabs = renderTabs;
  window.addEventListener('resize', () => renderTabs());

  function buildTab(t) {
    const el = h('div.tab', { role: 'tab' });
    el.addEventListener('animationend', (e) => { if (e.target === el && e.animationName === 'tabIn') el.classList.add('settled'); });
    const hit = h('button.hit', { type: 'button' });
    const ico = h('span.ico');
    const title = h('span.title');
    const muted = U.icon('muted'); muted.classList.add('muted');
    const audio = U.icon('audio'); audio.classList.add('audio');
    hit.append(ico, title, muted, audio);
    const x = h('button.x', { type: 'button', tabindex: '-1' }, U.icon('close'));
    el.append(hit, x);
    hit.addEventListener('mousedown', (e) => {
      if (e.button === 1) { e.preventDefault(); return; }
      if (e.button === 0) selectTab(t.id);
    });
    hit.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } });
    hit.addEventListener('dblclick', (e) => e.stopPropagation());
    x.addEventListener('click', (e) => { e.stopPropagation(); closeTab(t.id); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); tabMenu(t, e.clientX, e.clientY); });
    hit.addEventListener('pointerdown', (e) => App.tabPointerDown && App.tabPointerDown(e, t));
    el._parts = { ico, title, hit, x };
    return el;
  }

  function renderTab(t) {
    const el = t.el;
    if (!el) return;
    const p = el._parts;
    el.classList.toggle('active', t.id === App.activeId);
    el.classList.toggle('pinned', !!t.pinned);
    el.classList.toggle('is-muted', !!t.muted);
    el.classList.toggle('audible', !!t.audible);
    el.setAttribute('aria-selected', t.id === App.activeId ? 'true' : 'false');
    const label = t.title || 'New tab';
    if (p.title.textContent !== label) p.title.textContent = label;
    p.hit.setAttribute('aria-label', label + (t.pinned ? ' (pinned)' : '') + (t.muted ? ' (muted)' : ''));
    p.hit.title = label;
    p.x.setAttribute('aria-label', 'Close tab ' + label);
    // Icon: spinner while loading, else the site's icon in two colours, else the generic glyph.
    const key = t.loading ? 'spin' : (t.favicon || 'glyph');
    if (p.ico._key !== key) {
      p.ico._key = key;
      p.ico.replaceChildren();
      if (t.loading) p.ico.append(U.spiral());
      else if (t.favicon) {
        const img = h('img', { src: t.favicon, alt: '' });
        img.onerror = () => { p.ico.replaceChildren(U.icon('globe', 13, 1.4)); };
        p.ico.append(img);
      } else p.ico.append(U.icon('globe', 13, 1.4));
    }
  }

  function tabMenu(t, x, y) {
    const i = App.tabs.indexOf(t);
    U.menu(x, y, [
      { label: 'New tab to the right', act: () => createTab({ index: i + 1 }) },
      { label: t.pinned ? 'Unpin tab' : 'Pin tab', act: () => setPinned(t, !t.pinned) },
      { label: 'Duplicate tab', disabled: !t.url, act: () => createTab({ url: t.url, title: t.title, index: i + 1 }) },
      { label: t.muted ? 'Unmute tab' : 'Mute tab', act: () => setMuted(t, !t.muted) },
      { label: 'Move to new window', disabled: App.tabs.length < 2 || !t.url, act: () => { api.newWindow({ tabs: [{ url: t.url, title: t.title }], isPrivate: IS_PRIVATE }); closeTab(t.id, { animate: false }); } },
      { divider: true },
      { label: 'Close tab', key: 'Ctrl + W', act: () => closeTab(t.id) },
      { label: 'Close other tabs', disabled: App.tabs.length < 2, act: () => App.tabs.filter((x) => x !== t && !x.pinned).forEach((x) => closeTab(x.id, { animate: false })) },
      { label: 'Close tabs to the right', disabled: i === App.tabs.length - 1, act: () => App.tabs.slice(i + 1).forEach((x) => closeTab(x.id, { animate: false })) },
      { divider: true },
      { label: 'Reopen closed tab', key: 'Ctrl + Shift + T', act: reopenClosed }
    ]);
  }

  function setPinned(t, pinned) {
    App.tabs.splice(App.tabs.indexOf(t), 1);
    t.pinned = pinned;
    const n = App.tabs.filter((x) => x.pinned).length;
    App.tabs.splice(n, 0, t);
    renderTabs();
    saveState();
  }
  function setMuted(t, muted) {
    t.muted = muted;
    if (t.wv && t.ready) t.wv.setAudioMuted(muted);
    renderTab(t);
    saveState();
  }
  App.setMuted = setMuted;

  // ---------- toolbar ----------
  function updateToolbar() {
    const t = active();
    App.loadLineUpdate && App.loadLineUpdate();
    if (!t) return;
    const addr = $('addr');
    if (document.activeElement !== addr) {
      const q = t.url && U.searchQuery(t.url);
      addr.value = t.url ? (q != null ? q : U.pretty(t.url)) : '';
    }
    let back = false, fwd = false;
    if (t.wv && t.ready) { try { back = t.wv.canGoBack(); fwd = t.wv.canGoForward(); } catch (e) {} }
    $('back').disabled = !back;
    $('forward').disabled = !fwd;
    $('ico-reload').hidden = !!t.loading;
    $('ico-stop').hidden = !t.loading;
    $('reload').setAttribute('aria-label', t.loading ? 'Stop (Esc)' : 'Reload (Ctrl + R)');
    $('reload').title = $('reload').getAttribute('aria-label');
    const isPage = !!t.url && /^https?:|^file:/.test(t.url);
    $('reader-btn').hidden = !isPage;
    $('reader-btn').classList.toggle('on', !!t.reader);
    $('reader-btn').setAttribute('aria-pressed', t.reader ? 'true' : 'false');
    $('star-btn').hidden = !isPage;
    const starred = App.isBookmarked && App.isBookmarked(t.url);
    $('star-btn').classList.toggle('on', !!starred);
    $('star-btn').setAttribute('aria-pressed', starred ? 'true' : 'false');
    $('pip-btn').hidden = !t.audible;
    App.updateShield && App.updateShield(t);
    App.extSelect && App.extSelect();
    App.updateZoomChip && App.updateZoomChip(t);
    document.title = (t.title || 'New tab') + ' · ' + (App.name || 'Nautilus');
  }
  App.updateToolbar = updateToolbar;

  function showNewTab(show) {
    $('newtab').classList.toggle('show', show);
    if (!show) $('nt-q').value = '';
  }

  let statusTimer;
  function setStatus(url) {
    const s = $('status');
    clearTimeout(statusTimer);
    if (url) { s.textContent = U.pretty(url); s.classList.add('show'); }
    else statusTimer = setTimeout(() => s.classList.remove('show'), 144);
  }

  $('back').addEventListener('click', (e) => command('back', e));
  $('forward').addEventListener('click', (e) => command('forward', e));
  $('reload').addEventListener('click', () => { const t = active(); if (t && t.loading && t.wv) t.wv.stop(); else command('reload'); });
  // ---------- address bar ----------
  const addr = $('addr');
  new GlideCaret(addr, { height: 15 });
  let justFocused = false;
  addr.addEventListener('focus', () => {
    const t = active();
    if (t && t.url && !t.addrDraft) addr.value = U.searchQuery(t.url) ?? t.url;
    t && (t.addrDraft = null);
    justFocused = true;
    setTimeout(() => addr.select(), 0);
  });
  // One click selects the whole address; a second click places the caret.
  addr.addEventListener('mouseup', (e) => { if (justFocused) { e.preventDefault(); justFocused = false; } });
  addr.addEventListener('blur', () => { justFocused = false; setTimeout(updateToolbar, 0); });
  addr.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const t = active();
      if (!$('sugg').classList.contains('show')) {
        addr.value = t && t.url ? U.pretty(t.url) : '';
        if (t && t.wv) t.wv.focus(); else addr.blur();
      }
    }
  });
  App.omni = new Omnibox(addr, $('sugg'), {
    inline: true,
    engine: () => App.settings.engine,
    suggestOn: () => App.settings.suggest !== false && !IS_PRIVATE,
    tabs: () => App.tabs.map((t) => ({ id: t.id, url: t.url, title: t.title, isCurrent: t.id === App.activeId })),
    bookmarks: () => App.flatBookmarks ? App.flatBookmarks() : [],
    onSwitch: (id) => selectTab(id),
    onGo: (url, e) => {
      if (e && e.altKey) return App.go(url, { newTab: true });
      navigate(active(), url);
    },
    removeHistory: () => {}
  });
  $('addr-form').addEventListener('submit', (e) => e.preventDefault());
  addr.addEventListener('contextmenu', async (e) => {
    e.preventDefault();
    const clip = (await api.clipboardRead()).trim();
    const hasSel = addr.selectionStart !== addr.selectionEnd;
    U.menu(e.clientX, e.clientY, [
      { label: 'Cut', key: 'Ctrl + X', disabled: !hasSel, act: () => { addr.focus(); document.execCommand('cut'); } },
      { label: 'Copy', key: 'Ctrl + C', disabled: !hasSel, act: () => { addr.focus(); document.execCommand('copy'); } },
      { label: 'Paste', key: 'Ctrl + V', disabled: !clip, act: () => { addr.focus(); document.execCommand('insertText', false, clip); } },
      { label: clip && U.toUrl(clip) ? 'Paste and go' : 'Paste and search', key: 'Ctrl + Shift + V', bold: true, disabled: !clip, act: () => pasteAndGo(clip) },
      { divider: true },
      { label: 'Select all', key: 'Ctrl + A', act: () => { addr.focus(); addr.select(); } }
    ]);
  });
  async function pasteAndGo(text) {
    const clip = text != null ? text : (await api.clipboardRead()).trim();
    if (!clip) return;
    App.omni.close();
    navigate(active(), U.resolve(clip, App.settings.engine));
  }
  App.pasteAndGo = pasteAndGo;

  // ---------- new tab page ----------
  const ntq = $('nt-q');
  new GlideCaret(ntq, { height: 25 });
  App.ntOmni = new Omnibox(ntq, $('nt-sugg'), {
    inline: false,
    engine: () => App.settings.engine,
    suggestOn: () => App.settings.suggest !== false && !IS_PRIVATE,
    tabs: () => App.tabs.map((t) => ({ id: t.id, url: t.url, title: t.title, isCurrent: t.id === App.activeId })),
    bookmarks: () => App.flatBookmarks ? App.flatBookmarks() : [],
    onSwitch: (id) => { const cur = active(); selectTab(id); if (cur && !cur.url) closeTab(cur.id, { animate: false }); },
    onGo: (url) => navigate(active(), url)
  });
  $('nt-form').addEventListener('submit', (e) => e.preventDefault());
  $('newtab').addEventListener('mousedown', (e) => { if (e.target === $('newtab')) { e.preventDefault(); ntq.focus(); } });

  // ---------- strip buttons ----------
  // The + button draws a quick golden spiral as the new tab opens.
  function plusSpiral() {
    const b = $('new-tab');
    if (!b || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    b.querySelector('.plus-spiral')?.remove();
    const s = U.spiral();
    s.className = 'plus-spiral';
    b.append(s);
    setTimeout(() => s.remove(), 610);
  }
  App.plusSpiral = plusSpiral;
  $('new-tab').addEventListener('click', () => { plusSpiral(); createTab(); });
  $('new-tab').addEventListener('auxclick', (e) => { if (e.button === 1) createTab(); });
  $('strip').addEventListener('dblclick', (e) => {
    if (e.target === $('strip') || e.target.classList.contains('grow') || e.target === $('tabs')) api.win('max');
  });
  document.querySelectorAll('[data-win]').forEach((b) => b.addEventListener('click', () => api.win(b.dataset.win)));
  api.onWindowState((s) => {
    if ('maximized' in s) {
      $('max-ico').innerHTML = s.maximized ? '<path d="M3.5 1.5h8v8M1.5 3.5h8v8h-8z"/>' : '<rect x="1.5" y="1.5" width="10" height="10"/>';
      document.querySelector('[data-win="max"]').setAttribute('aria-label', s.maximized ? 'Restore' : 'Maximise');
    }
    if ('fullscreen' in s) document.body.classList.toggle('fullscreen', s.fullscreen);
  });

  // ---------- commands (keyboard shortcuts arrive from the main process) ----------
  function command(cmd, e) {
    const t = active();
    const wv = t && t.wv;
    switch (cmd) {
      case 'new-tab': plusSpiral(); return createTab();
      case 'close-tab': return t && closeTab(t.id);
      case 'reopen-tab': return reopenClosed();
      case 'new-window': return api.newWindow({});
      case 'private-window': return api.newWindow({ isPrivate: true });
      case 'next-tab': case 'prev-tab': {
        const i = App.tabs.indexOf(t), n = App.tabs.length;
        return selectTab(App.tabs[(i + (cmd === 'next-tab' ? 1 : -1) + n) % n].id);
      }
      case 'focus-address': { App.closePanel && App.closePanel(); addr.focus(); addr.select(); return; }
      case 'back': if (wv && t.ready && wv.canGoBack()) wv.goBack(); return;
      case 'forward': if (wv && t.ready && wv.canGoForward()) wv.goForward(); return;
      case 'reload': if (wv && t.ready) { if (t.error) wv.loadURL(t.url); else wv.reload(); } return;
      case 'hard-reload': if (wv && t.ready) wv.reloadIgnoringCache(); return;
      case 'home': return t && navigate(t, '') ;
      case 'fullscreen': return api.win('fullscreen');
      case 'devtools': return wv && t.ready ? api.devtools(wv.getWebContentsId()) : api.devtools();
      case 'paste-go': return pasteAndGo();
      case 'escape':
        if (U._menu) return U.closeMenu();
        if (App.panelOpen && App.panelOpen()) return App.closePanel();
        if ($('find').classList.contains('show')) return App.closeFind();
        if (t && t.loading && wv) return wv.stop();
        return;
      default:
        if (/^tab-\d$/.test(cmd)) {
          const n = +cmd.slice(4);
          const target = n === 9 ? App.tabs[App.tabs.length - 1] : App.tabs[n - 1];
          if (target) selectTab(target.id);
          return;
        }
        if (App.commands && App.commands[cmd]) return App.commands[cmd](t, e);
    }
  }
  App.command = command;
  api.onCommand((cmd) => command(cmd));

  // A link that turned out to be a download leaves the tab on the page it was on.
  App.onDownloadStarted = (guestId) => {
    const t = App.tabs.find((x) => x.wv && x.ready && x.wv.getWebContentsId() === guestId);
    if (!t) return;
    t.downloading = true;
    setTimeout(() => { t.downloading = false; }, 2584);
    const real = t.wv.getURL();
    if (!real || real === 'about:blank') {
      if (t.canBack === false && App.tabs.length > 1 && t.id !== App.activeId) return closeTab(t.id);
      t.url = ''; t.title = 'New tab'; t.error = null;
      if (t.id === App.activeId) { t.wv.classList.remove('active'); showNewTab(true); }
    } else { t.url = real; t.title = t.wv.getTitle() || U.pretty(real); }
    App.showError && App.showError(t);
    renderTab(t); if (t.id === App.activeId) updateToolbar(); saveState();
  };

  // Links that pages open in new windows or with middle-click become tabs.
  api.onOpenUrl(({ url, disposition, features }) => {
    if (!url || url === 'about:blank') return;
    const t = active();
    if (disposition === 'new-window' && features && App.isPopupBlocked && App.isPopupBlocked(t)) return;
    const bg = disposition === 'background-tab';
    createTab({ url, activate: !bg, opener: t && t.id });
  });

  // ---------- session state ----------
  const saveState = U.debounce(() => {
    const tabs = App.tabs.map((t) => ({ url: t.url, title: t.title, pinned: !!t.pinned, muted: !!t.muted }));
    api.sessionUpdate({ tabs, active: Math.max(0, App.tabs.findIndex((t) => t.id === App.activeId)) });
  }, 233);
  App.saveState = saveState;

  // ---------- start ----------
  async function start() {
    const info = await api.winInfo();
    App.name = info.name;
    App.version = info.version;
    if (IS_PRIVATE) { $('private-label').hidden = false; document.body.classList.add('private'); }
    App.settings = await api.settingsRead();
    api.onSettings((s) => { App.settings = s; App.onSettingsChanged && App.onSettingsChanged(s); updateToolbar(); });
    for (const f of App.inits || []) { try { await f(); } catch (e) { console.error(e); } }
    const tabs = (boot.tabs || []).filter((t) => t && t.url);
    if (tabs.length) {
      tabs.forEach((t) => createTab({ url: t.url, title: t.title, pinned: t.pinned, muted: t.muted, activate: false, lazy: true }));
      // Only the active tab loads now; the rest load when first selected.
      const idx = Math.min(boot.active || 0, App.tabs.length - 1);
      selectTab(App.tabs[idx].id);
    } else createTab();
  }
  start();
})();
