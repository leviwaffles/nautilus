// Everyday features on the UI side: find, zoom per site, reader mode, picture in
// picture, page menus, dragging links and tabs, sleeping tabs, permissions,
// autofill, print and PDF.
(function () {
  const { h } = U;
  const api = window.api;
  const $ = (id) => document.getElementById(id);
  const cmds = App.commands;

  // ---------- start-up: load saved data ----------
  App.inits.push(async () => {
    const bm = await api.storeRead('bookmarks', null);
    if (bm && bm.children) App.bookmarks = bm;
    App.zoom = await api.storeRead('zoom', {});
    App.autofill = await api.storeRead('autofill', {});
    App.downloads = (await api.downloadsList()) || [];
    api.onDownload((d) => App.onDownload(d));
    api.onDownloadStarted((id) => App.onDownloadStarted(id));
    api.onStoreChanged(({ name, value }) => {
      if (name === 'bookmarks') { App.bookmarks = value; App.updateToolbar(); App.refreshPanel('bookmarks'); }
      if (name === 'zoom') { App.zoom = value; App.tabs.forEach(applyZoom); }
      if (name === 'autofill') App.autofill = value;
      if (name === 'permissions') App.refreshPanel('settings');
    });
    api.onPermission(askPermission);
    App.loadExtensions();
    api.invoke('default-state').then((s) => { App.defaultState = s; });
    setInterval(sleepIdleTabs, 55e3);
  });
  App.onSettingsChanged = () => { App.tabs.forEach(applyZoom); App.refreshPanel('settings'); };

  // ---------- star, reader and PiP buttons ----------
  $('star-btn').addEventListener('click', () => App.toggleBookmark());
  $('reader-btn').addEventListener('click', () => cmds.reader());
  $('pip-btn').addEventListener('click', () => pip(App.active()));
  $('zoom-chip').addEventListener('click', () => cmds['zoom-reset']());

  // ---------- find in page ----------
  const findQ = $('find-q');
  new GlideCaret(findQ, { height: 15 });
  let findText = '';
  cmds.find = () => {
    const t = App.active();
    if (!t || !t.wv || !t.url) return;
    App.closePanel();
    $('find').classList.add('show');
    findQ.focus();
    findQ.select();
    if (findQ.value) runFind(true);
  };
  function runFind(fresh, back) {
    const t = App.active();
    if (!t || !t.wv || !t.ready) return;
    findText = findQ.value;
    if (!findText) { t.wv.stopFindInPage('clearSelection'); $('find-count').textContent = ''; return; }
    t.wv.findInPage(findText, { findNext: !fresh, forward: !back, matchCase: false });
  }
  findQ.addEventListener('input', () => runFind(true));
  findQ.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runFind(false, e.shiftKey); }
    if (e.key === 'Escape') { e.preventDefault(); App.closeFind(); }
  });
  $('find-next').addEventListener('click', () => runFind(false));
  $('find-prev').addEventListener('click', () => runFind(false, true));
  $('find-close').addEventListener('click', () => App.closeFind());
  App.closeFind = (keepText) => {
    if (!$('find').classList.contains('show')) return;
    $('find').classList.remove('show');
    App.tabs.forEach((t) => { if (t.wv && t.ready) t.wv.stopFindInPage('keepSelection'); });
    $('find-count').textContent = '';
    if (!keepText) { const t = App.active(); if (t && t.wv) t.wv.focus(); }
  };
  App.onFound = (t, r) => {
    if (t !== App.active()) return;
    $('find-count').textContent = r.matches ? `${r.activeMatchOrdinal} of ${r.matches}` : 'No matches';
  };

  // ---------- zoom, remembered per site ----------
  const LEVELS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
  function zoomOf(t) {
    if (App.settings.zoomSite !== false) { const host = U.host(t.url); return (host && App.zoom[host]) || 1; }
    return t.zoom || 1;
  }
  function applyZoom(t) {
    if (!t.wv || !t.ready) return;
    try { t.wv.setZoomFactor(zoomOf(t)); } catch (e) {}
    if (t === App.active()) App.updateZoomChip(t);
  }
  App.applyZoom = applyZoom;
  function setZoom(t, f) {
    if (!t || !t.url) return;
    if (App.settings.zoomSite !== false) {
      const host = U.host(t.url);
      if (!host) return;
      if (f === 1) delete App.zoom[host]; else App.zoom[host] = f;
      if (!App.isPrivate) api.storeWrite('zoom', App.zoom);
      App.tabs.filter((x) => U.host(x.url) === host).forEach(applyZoom);
    } else { t.zoom = f; applyZoom(t); }
    U.toast('Zoom ' + Math.round(f * 100) + '%');
  }
  const step = (dir) => () => {
    const t = App.active(); if (!t) return;
    const cur = zoomOf(t);
    const next = dir > 0 ? LEVELS.find((l) => l > cur + 0.001) : [...LEVELS].reverse().find((l) => l < cur - 0.001);
    if (next) setZoom(t, next);
  };
  cmds['zoom-in'] = step(1);
  cmds['zoom-out'] = step(-1);
  cmds['zoom-reset'] = () => setZoom(App.active(), 1);
  App.updateZoomChip = (t) => {
    const z = t && t.url ? zoomOf(t) : 1;
    const chip = $('zoom-chip');
    chip.textContent = Math.round(z * 100) + '%';
    chip.classList.toggle('show', Math.abs(z - 1) > 0.001);
  };

  // ---------- reader mode ----------
  let readabilitySrc = null;
  cmds.reader = async () => {
    const t = App.active();
    if (!t || !t.wv || !t.ready || !t.url) return;
    if (t.reader) { t.reader = false; App.showReader(t); App.updateToolbar(); return; }
    if (!readabilitySrc) readabilitySrc = await api.invoke('readability');
    const code = `(() => { ${readabilitySrc}\n try { const d = document.cloneNode(true); d.querySelectorAll('.infobox, .navbox, .vertical-navbox, .sidebar, .metadata, .mw-editsection, .ambox, .hatnote, .mw-references-wrap, .reflist, .navigation-not-searchable, .noprint, sup.reference, [role=navigation], aside, nav, .ad, .ads, .advert').forEach((e) => e.remove()); const a = new Readability(d).parse(); return a && { title: a.title, content: a.content, byline: a.byline, siteName: a.siteName, length: a.length }; } catch (e) { return null; } })()`;
    let art = null;
    try { art = await t.wv.executeJavaScript(code); } catch (e) {}
    if (!art || !art.content || art.length < 233) { U.toast('No article found on this page'); return; }
    t.reader = art;
    App.showReader(t);
    App.updateToolbar();
  };
  App.showReader = (t) => {
    const box = $('reader');
    if (!t || t !== App.active() || !t.reader) { box.classList.remove('show'); box.replaceChildren(); return; }
    const art = t.reader;
    const minutes = Math.max(1, Math.round(art.length / 1200));
    const body = sanitize(art.content, t.url);
    box.replaceChildren(h('article', null,
      h('p.meta', { text: [art.siteName || U.host(t.url), art.byline, minutes + ' min read'].filter(Boolean).join(' · ') }),
      h('h1', { text: art.title || t.title }),
      body));
    box.scrollTop = 0;
    box.classList.add('show');
  };
  // Keep only plain article markup. Scripts can't run here anyway (CSP), but strip them all the same.
  function sanitize(html, base) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const okTags = new Set(['P', 'A', 'EM', 'STRONG', 'B', 'I', 'U', 'S', 'SUB', 'SUP', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE', 'IMG', 'FIGURE', 'FIGCAPTION', 'BR', 'HR', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'DIV', 'SPAN', 'SECTION', 'ARTICLE', 'PICTURE', 'DL', 'DT', 'DD', 'SMALL', 'MARK', 'TIME', 'ABBR', 'CITE', 'Q', 'KBD']);
    const okAttr = { A: ['href', 'title'], IMG: ['src', 'alt', 'title'], TD: ['colspan', 'rowspan'], TH: ['colspan', 'rowspan'] };
    const walk = (node) => {
      [...node.children].forEach((el) => {
        if (!okTags.has(el.tagName)) {
          if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'SVG', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META'].includes(el.tagName)) { el.remove(); return; }
          const span = doc.createElement('div'); span.append(...el.childNodes); el.replaceWith(span); walk(span); return;
        }
        [...el.attributes].forEach((a) => { if (!(okAttr[el.tagName] || []).includes(a.name)) el.removeAttribute(a.name); });
        if (el.tagName === 'A') { try { const u = new URL(el.getAttribute('href') || '', base); if (!/^https?:$/.test(u.protocol)) el.removeAttribute('href'); else el.setAttribute('href', u.href); } catch (e) { el.removeAttribute('href'); } }
        if (el.tagName === 'IMG') { try { const u = new URL(el.getAttribute('src') || '', base); if (!/^https?:$/.test(u.protocol)) el.remove(); else el.setAttribute('src', u.href); } catch (e) { el.remove(); } }
        walk(el);
      });
    };
    walk(doc.body);
    const wrap = h('div');
    wrap.append(...doc.body.childNodes);
    return wrap;
  }
  $('reader').addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    if (e.ctrlKey || e.button === 1) App.go(a.href, { background: true });
    else App.navigate(App.active(), a.href);
  });
  $('reader').addEventListener('auxclick', (e) => { const a = e.target.closest('a[href]'); if (a && e.button === 1) { e.preventDefault(); App.go(a.href, { background: true }); } });

  // ---------- picture in picture ----------
  async function pip(t) {
    if (!t || !t.wv || !t.ready) return;
    const code = `(async () => {
      if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'off'; }
      const vids = [...document.querySelectorAll('video')].filter((v) => v.readyState > 0);
      vids.sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight));
      const v = vids.find((x) => !x.paused) || vids[0];
      if (!v) return 'none';
      v.disablePictureInPicture = false;
      await v.requestPictureInPicture();
      return 'on';
    })()`;
    try {
      const r = await t.wv.executeJavaScript(code, true);
      if (r === 'none') U.toast('No video on this page');
    } catch (e) { U.toast('This video can’t pop out'); }
  }
  cmds.pip = () => pip(App.active());

  // ---------- print and PDF ----------
  cmds.print = () => { const t = App.active(); if (t && t.wv && t.ready) t.wv.print({ silent: false, printBackground: true }); };
  async function savePdf(t) {
    if (!t || !t.wv || !t.ready) return;
    const p = await api.invoke('save-pdf', t.wv.getWebContentsId(), t.title);
    if (p) U.toast('Saved ' + p.split(/[\\/]/).pop());
  }

  // ---------- page right-click menu ----------
  App.pageMenu = (t, p) => {
    const wv = t.wv;
    const rect = wv.getBoundingClientRect();
    const x = rect.left + p.x, y = rect.top + p.y;
    const items = [];
    const sel = (p.selectionText || '').trim();
    if (p.isEditable && p.misspelledWord) {
      (p.dictionarySuggestions || []).slice(0, 5).forEach((s) => items.push({ label: s, bold: true, act: () => wv.replaceMisspelling(s) }));
      if (!(p.dictionarySuggestions || []).length) items.push({ label: 'No suggestions', disabled: true });
      items.push({ label: 'Add to dictionary', act: () => api.invoke('add-word', p.misspelledWord).catch(() => {}) }, { divider: true });
    }
    if (p.linkURL) {
      items.push(
        { label: 'Open link in new tab', act: () => App.go(p.linkURL, { background: true }) },
        { label: 'Open link in new window', act: () => api.newWindow({ tabs: [{ url: p.linkURL }], isPrivate: App.isPrivate }) },
        { label: 'Open link in private window', act: () => api.newWindow({ tabs: [{ url: p.linkURL }], isPrivate: true }) },
        { label: 'Copy link', act: () => api.clipboardWrite(p.linkURL) },
        { divider: true });
    }
    if (p.mediaType === 'image' && p.srcURL) {
      items.push(
        { label: 'Open image in new tab', act: () => App.go(p.srcURL, { background: true }) },
        { label: 'Save image as…', act: () => wv.downloadURL(p.srcURL) },
        { label: 'Copy image', act: () => wv.copyImageAt(p.x, p.y) },
        { label: 'Copy image address', act: () => api.clipboardWrite(p.srcURL) },
        { divider: true });
    }
    if (p.mediaType === 'video') items.push({ label: 'Picture in picture', act: () => pip(t) }, { divider: true });
    if (p.isEditable) {
      const f = p.editFlags || {};
      items.push(
        { label: 'Undo', key: 'Ctrl + Z', disabled: !f.canUndo, act: () => wv.undo() },
        { label: 'Cut', key: 'Ctrl + X', disabled: !f.canCut, act: () => wv.cut() },
        { label: 'Copy', key: 'Ctrl + C', disabled: !f.canCopy, act: () => wv.copy() },
        { label: 'Paste', key: 'Ctrl + V', disabled: !f.canPaste, act: () => wv.paste() },
        { label: 'Paste as plain text', key: 'Ctrl + Shift + V', disabled: !f.canPaste, act: () => wv.pasteAndMatchStyle() },
        { label: 'Select all', key: 'Ctrl + A', act: () => wv.selectAll() });
      if (App.autofill && Object.values(App.autofill).some(Boolean) && App.settings.autofill !== false) items.push({ label: 'Fill form from autofill', act: () => wv.send('autofill-fill', App.autofill) });
      items.push({ divider: true });
    } else if (sel) {
      const short = sel.length > 21 ? sel.slice(0, 21) + '…' : sel;
      const eng = (U.engines[App.settings.engine] || U.engines.duckduckgo).name;
      items.push(
        { label: 'Copy', key: 'Ctrl + C', act: () => wv.copy() },
        { label: `Search ${eng} for “${short}”`, bold: true, act: () => App.go(U.searchUrl(sel, App.settings.engine), { background: false, newTab: true }) });
      if (U.toUrl(sel)) items.push({ label: 'Go to ' + U.pretty(U.toUrl(sel)), act: () => App.go(U.toUrl(sel), { newTab: true }) });
      items.push({ divider: true });
    }
    if (!p.linkURL && !p.isEditable && !sel && p.mediaType !== 'image') {
      items.push(
        { label: 'Back', key: 'Alt + Left', disabled: !wv.canGoBack(), act: () => wv.goBack() },
        { label: 'Forward', key: 'Alt + Right', disabled: !wv.canGoForward(), act: () => wv.goForward() },
        { label: 'Reload', key: 'Ctrl + R', act: () => wv.reload() },
        { divider: true },
        { label: App.isBookmarked(t.url) ? 'Remove bookmark' : 'Bookmark this page', key: 'Ctrl + D', act: () => App.toggleBookmark() },
        { label: t.reader ? 'Leave reader mode' : 'Reader mode', key: 'F9', act: () => cmds.reader() },
        p.mediaType === 'video' ? null : { label: 'Picture in picture', disabled: !t.audible, act: () => pip(t) },
        { label: 'Find in page', key: 'Ctrl + F', act: () => cmds.find() },
        { label: 'Print…', key: 'Ctrl + P', act: () => cmds.print() },
        { label: 'Save as PDF…', act: () => savePdf(t) },
        { divider: true },
        { label: 'View page source', act: () => App.go('view-source:' + t.url, { newTab: true }) });
    }
    items.push({ label: 'Inspect', key: 'F12', act: () => wv.inspectElement(p.x, p.y) });
    while (items.length && items[items.length - 1].divider) items.pop();
    U.menu(x, y, items);
  };

  // ---------- messages from pages (mouse buttons, swipe, autofill, pop-ups) ----------
  App.onPageMessage = (t, channel, args) => {
    const wv = t.wv;
    if (channel === 'nav') {
      if (args[0] === 'back' && wv.canGoBack()) wv.goBack();
      if (args[0] === 'forward' && wv.canGoForward()) wv.goForward();
    }
    if (channel === 'gesture') t.lastGesture = Date.now();
    if (channel === 'autofill-focus') showAutofillChip(t, args[0]);
    if (channel === 'autofill-blur') hideAutofillChip();
    if (channel === 'autofill-save') saveAutofill(args[0]);
  };

  // Pop-ups opened without a click are blocked unless the site is allowed.
  App.isPopupBlocked = (t) => {
    if (!t) return false;
    if (t.lastGesture && Date.now() - t.lastGesture < 1597) return false;
    const host = U.host(t.url);
    const perms = App.perms || {};
    if (perms[host] && perms[host].popups === 'allow') return false;
    sheet({ title: 'Pop-up blocked', text: host + ' tried to open a pop-up window.', allow: 'Always allow', block: 'Keep blocking', onAnswer: async (allow) => {
      const all = await api.storeRead('permissions', {});
      all[host] = { ...(all[host] || {}), popups: allow ? 'allow' : 'block' };
      api.storeWrite('permissions', all);
      App.perms = all;
    } });
    return true;
  };
  // ---------- page-load line: a hairline under the toolbar that fills in Fibonacci jumps ----------
  // 1, 2, 3, 5, 8, 13, 21, 34, 55, 89 % while the page loads, then 100 % and gone.
  const STEPS = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89];
  const line = $('loadline'), fill = line.firstElementChild;
  let lineTimer = null, shownFor = null;
  const setLine = (pct, instant) => {
    fill.style.transition = instant ? 'none' : '';
    fill.style.width = pct + '%';
    if (instant) void fill.offsetWidth;
  };
  App.loadLineUpdate = () => {
    const t = App.active();
    const loading = !!(t && t.url && t.loading);
    if (loading) {
      if (t.loadStep == null) t.loadStep = 0;
      if (shownFor !== t.id || !line.classList.contains('show')) { setLine(STEPS[t.loadStep], true); line.classList.add('show'); }
      else setLine(STEPS[t.loadStep]);
      shownFor = t.id;
      if (!lineTimer) lineTimer = setInterval(() => {
        const a = App.active();
        App.tabs.forEach((x) => { if (x.loading && x.loadStep != null && x.loadStep < STEPS.length - 1) x.loadStep++; });
        if (a && a.loading) setLine(STEPS[a.loadStep]);
        if (!App.tabs.some((x) => x.loading)) { clearInterval(lineTimer); lineTimer = null; }
      }, 144);
    } else {
      if (t && !t.loading) t.loadStep = null;
      if (line.classList.contains('show')) {
        if (shownFor === (t && t.id)) { setLine(100); setTimeout(() => { if (!(App.active() && App.active().loading)) line.classList.remove('show'); }, 233); }
        else line.classList.remove('show');
      }
    }
  };
  // Tabs that finish in the background start from the first step next time.
  App.inits.push(() => setInterval(() => App.tabs.forEach((x) => { if (!x.loading) x.loadStep = null; }), 2584));

  // ---------- ad and tracker blocker: count on the shield, per-site switch ----------
  App.blocked = {};
  App.adAllow = [];
  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
  const siteAllowed = (h) => !!h && App.adAllow.some((a) => h === a || h.endsWith('.' + a));
  const wcIdOf = (t) => { try { return t && t.wv && t.ready ? t.wv.getWebContentsId() : 0; } catch (e) { return 0; } };
  App.updateShield = (t) => {
    const b = $('shield-btn');
    const isPage = !!t && !!t.url && /^https?:/.test(t.url);
    b.hidden = !isPage || App.settings.adblock === false;
    if (b.hidden) return;
    const host = hostOf(t.url), off = siteAllowed(host);
    const n = off ? 0 : (App.blocked[wcIdOf(t)] || 0);
    b.classList.toggle('off', off);
    const span = b.querySelector('.n'), text = n ? String(n > 999 ? '999+' : n) : '';
    if (span.textContent !== text) span.textContent = text;
    const label = off ? 'Ads allowed on ' + host : n ? n + ' ads and trackers blocked' : 'Ads and trackers blocked';
    b.setAttribute('aria-label', label); b.title = label;
  };
  $('shield-btn').addEventListener('click', () => {
    const t = App.active();
    if (!t || !t.url) return;
    const host = hostOf(t.url), off = siteAllowed(host);
    const n = App.blocked[wcIdOf(t)] || 0;
    const r = $('shield-btn').getBoundingClientRect();
    U.menu(r.left, r.bottom + 5, [
      { label: off ? 'Blocking is off on ' + host : (n === 1 ? '1 ad or tracker blocked' : n + ' ads and trackers blocked'), disabled: true },
      { divider: true },
      { label: off ? 'Block ads on this site' : 'Allow ads on this site', act: async () => {
        App.adAllow = await api.invoke('adblock-site', host, !off);
        App.updateToolbar();
        t.wv.reload();
      } }
    ]);
  });
  App.inits.push(async () => {
    App.adAllow = await api.storeRead('adblock-allow', []);
    App.blocked = await api.invoke('adblock-counts').catch(() => ({})) || {};
    api.onStoreChanged(({ name, value }) => { if (name === 'adblock-allow') { App.adAllow = value || []; App.updateToolbar(); } });
    api.onFeature((ev) => {
      if (!ev || ev.type !== 'blocked') return;
      Object.assign(App.blocked, ev.counts);
      const t = App.active();
      if (t && ev.counts[wcIdOf(t)] != null) App.updateShield(t);
    });
  });

  // ---------- extensions asking to select or close a tab, and telling them which tab is in front ----------
  App.inits.push(() => {
    const byWc = (id) => App.tabs.find((x) => { try { return x.wv && x.ready && x.wv.getWebContentsId() === id; } catch (e) { return false; } });
    api.onFeature((ev) => {
      if (!ev || ev.type !== 'ext-tab') return;
      const t = byWc(ev.id);
      if (!t) return;
      if (ev.act === 'select') App.selectTab(t.id);
      if (ev.act === 'close') App.closeTab(t.id);
    });
    let last = 0;
    App.extSelect = () => {
      const t = App.active();
      let id = 0; try { id = t && t.wv && t.ready ? t.wv.getWebContentsId() : 0; } catch (e) {}
      if (id && id !== last) { last = id; api.send('ext-select', id); }
    };
  });
  // ---------- updates: a downloaded version is announced once, and Settings > About installs it ----------
  App.inits.push(() => {
    let told = '';
    const btn = $('update-btn');
    btn.addEventListener('click', () => { btn.disabled = true; btn.querySelector('span').textContent = 'Restarting…'; api.invoke('install-update'); });
    const apply = (s) => {
      if (!s) return;
      App.updateReady = s.status === 'ready';
      btn.hidden = !App.updateReady;
      if (App.updateReady) { btn.title = 'Restart Nautilus now to install ' + s.next; btn.setAttribute('aria-label', btn.title); }
    };
    api.invoke('update-state').then(apply).catch(() => {});
    api.onFeature((ev) => {
      if (!ev || ev.type !== 'update') return;
      const s = ev.state;
      apply(s);
      App.updateReady = s.status === 'ready';
      if (s.status === 'ready') App.updateState = 'Restart to update to ' + s.next;
      else if (s.status === 'downloading') App.updateState = 'Downloading ' + s.next + (s.percent != null ? ' · ' + s.percent + '%' : '');
      if (App.panelName && App.panelName() === 'settings') App.refreshPanel('settings');
      if (s.status === 'ready' && told !== s.next) { told = s.next; U.toast('Nautilus ' + s.next + ' is ready. Press Restart to update, or it installs when you close Nautilus.'); }
    });
  });
  App.inits.push(async () => { App.perms =await api.storeRead('permissions', {}); api.onStoreChanged(({ name, value }) => { if (name === 'permissions') App.perms = value; }); });

  // ---------- permission prompts ----------
  const PERM_TEXT = { media: 'use your camera and microphone', geolocation: 'know your location', notifications: 'show notifications', midi: 'use MIDI devices', 'clipboard-read': 'read your clipboard', 'display-capture': 'share your screen', openExternal: 'open another app', 'idle-detection': 'know when you are idle', hid: 'use HID devices', serial: 'use serial ports', usb: 'use USB devices', 'speaker-selection': 'choose your speakers', 'storage-access': 'use its cookies here', 'top-level-storage-access': 'use its cookies here' };
  function askPermission(req) {
    sheet({
      title: req.host,
      text: 'wants to ' + (PERM_TEXT[req.permission] || 'use ' + req.permission) + '.',
      allow: 'Allow', block: 'Block', remember: !App.isPrivate,
      onAnswer: (allow, remember) => api.permissionAnswer({ id: req.id, allow, remember })
    });
  }
  function sheet({ title, text, allow, block, remember, onAnswer }) {
    let rememberOn = true;
    const box = h('div.sheet', { role: 'alertdialog', 'aria-label': title });
    const rem = remember ? h('label', null, sw(), 'Remember') : null;
    function sw() {
      const s = h('button.switch', { role: 'switch', 'aria-checked': 'true', 'aria-label': 'Remember this choice' }, h('span'));
      s.addEventListener('click', () => { rememberOn = !rememberOn; s.setAttribute('aria-checked', String(rememberOn)); });
      return s;
    }
    const no = h('button.btn', { text: block });
    const yes = h('button.btn.primary', { text: allow });
    const done = (v) => { box.remove(); onAnswer(v, rememberOn); };
    no.addEventListener('click', () => done(false));
    yes.addEventListener('click', () => done(true));
    box.append(h('h3', { text: title }), h('p', { text: text }), h('div.acts', null, rem, no, yes));
    $('sheets').append(box);
  }

  // ---------- autofill (addresses and contact details, never passwords) ----------
  let chip = null;
  function showAutofillChip(t, info) {
    hideAutofillChip();
    if (App.settings.autofill === false || t !== App.active()) return;
    const prof = App.autofill || {};
    const val = prof[info.kind];
    if (!val) return;
    const r = t.wv.getBoundingClientRect();
    const host = $('content').getBoundingClientRect();
    chip = h('button.btn', { id: 'autofill-chip', style: { left: (r.left - host.left + info.x) + 'px', top: (r.top - host.top + info.y + info.h + 3) + 'px', background: 'var(--paper)' } },
      h('span', { text: 'Fill ' + (prof.name ? prof.name : val) }));
    chip.addEventListener('mousedown', (e) => { e.preventDefault(); t.wv.send('autofill-fill', prof); hideAutofillChip(); });
    $('content').append(chip);
  }
  function hideAutofillChip() { if (chip) { chip.remove(); chip = null; } }
  function saveAutofill(values) {
    if (App.isPrivate || App.settings.autofill === false || !values) return;
    const prof = { ...(App.autofill || {}) };
    let changed = false;
    for (const [k, v] of Object.entries(values)) if (v && !prof[k]) { prof[k] = v; changed = true; }
    if (changed) { App.autofill = prof; api.storeWrite('autofill', prof); U.toast('Saved for autofill'); }
  }

  // ---------- sleeping tabs ----------
  function sleepIdleTabs() {
    if (App.settings.sleep === false) return;
    const now = Date.now();
    App.tabs.forEach((t) => {
      if (t.id === App.activeId || !t.wv || t.audible || t.loading) return;
      if (now - t.lastActive < 13 * 60e3) return;
      t.wv.remove();
      t.wv = null; t.ready = false; t.asleep = true; t.reader = false;
    });
  }

  // ---------- drag a link (or a file) onto the tab strip to open it ----------
  const strip = $('strip');
  const hint = $('drop-hint');
  // While something is dragged over the window, the strip stops being a window-move
  // area (Windows would otherwise swallow the drop). dragleave is unreliable at that
  // edge, so the state ends a moment after the last dragover instead.
  let dragTimer = null;
  const endDrag = () => { clearTimeout(dragTimer); document.body.classList.remove('dragging'); hint.classList.remove('show'); };
  const keepDrag = () => { document.body.classList.add('dragging'); clearTimeout(dragTimer); dragTimer = setTimeout(endDrag, 377); };
  window.addEventListener('dragenter', keepDrag);
  window.addEventListener('dragover', keepDrag);
  window.addEventListener('drop', endDrag);
  window.addEventListener('dragend', endDrag);
  function dropIndex(x) {
    const els = App.tabs.map((t) => t.el);
    for (let i = 0; i < els.length; i++) { const r = els[i].getBoundingClientRect(); if (x < r.left + r.width / 2) return i; }
    return els.length;
  }
  function droppedUrl(dt) {
    if (dt.files && dt.files.length) { try { const p = api.filePath(dt.files[0]); if (p) return 'file:///' + p.replace(/\\/g, '/'); } catch (e) {} }
    const list = (dt.getData('text/uri-list') || '').split('\n').map((s) => s.trim()).find((s) => s && !s.startsWith('#'));
    if (list) return list;
    const text = (dt.getData('text/plain') || '').trim();
    return text ? U.resolve(text, App.settings.engine) : null;
  }
  strip.addEventListener('dragover', (e) => {
    const types = [...e.dataTransfer.types];
    if (!types.some((t) => t === 'text/uri-list' || t === 'text/plain' || t === 'Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const i = dropIndex(e.clientX);
    const box = $('tabs').getBoundingClientRect();
    let x;
    if (i < App.tabs.length) x = App.tabs[i].el.getBoundingClientRect().left - 4;
    else x = App.tabs.length ? App.tabs[App.tabs.length - 1].el.getBoundingClientRect().right + 1 : box.left;
    hint.style.left = (x - box.left) + 'px';
    hint.classList.add('show');
  });
  strip.addEventListener('drop', (e) => {
    e.preventDefault();
    hint.classList.remove('show');
    const url = droppedUrl(e.dataTransfer);
    if (!url) return;
    App.createTab({ url, index: dropIndex(e.clientX), activate: true });
  });
  // Files dropped on the page area open in the current tab.
  $('content').addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  $('content').addEventListener('drop', (e) => { const u = droppedUrl(e.dataTransfer); if (u && e.dataTransfer.files.length) { e.preventDefault(); App.navigate(App.active(), u); } });

  // ---------- drag tabs to reorder, or out of the window to tear them off ----------
  App.tabPointerDown = (e, t) => {
    if (e.button !== 0) return;
    const el = t.el;
    const box = $('tabs');
    const startX = e.clientX, startY = e.clientY;
    const grab = e.clientX - el.getBoundingClientRect().left;
    let dragging = false, moving = false;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (!dragging) {
        if (Math.abs(ev.clientX - startX) < 5 && Math.abs(ev.clientY - startY) < 8) return;
        dragging = true;
        el.classList.add('dragging');
        document.body.classList.add('tab-drag');
      }
      const boxR = box.getBoundingClientRect();
      // Reorder within the tab's own group (pinned tabs stay with pinned tabs).
      const group = App.tabs.filter((x) => !!x.pinned === !!t.pinned);
      const cur = App.tabs.indexOf(t);
      const x = ev.clientX;
      let to = cur;
      group.forEach((o) => {
        if (o === t) return;
        const r = o.el.getBoundingClientRect();
        const mid = r.left + r.width / 2;
        const oi = App.tabs.indexOf(o);
        if (oi > cur && x > mid) to = Math.max(to, oi);
        if (oi < cur && x < mid) to = Math.min(to, oi);
      });
      if (to !== cur) {
        const before = new Map(App.tabs.map((o) => [o, o.el.getBoundingClientRect().left]));
        App.tabs.splice(cur, 1);
        App.tabs.splice(to, 0, t);
        // Moving the dragged tab in the DOM drops pointer capture; take it back.
        moving = true;
        App.tabs.forEach((o) => box.append(o.el));
        try { target.setPointerCapture(ev.pointerId); } catch (e) {}
        moving = false;
        App.tabs.forEach((o) => {
          if (o === t) return;
          const dx = before.get(o) - o.el.getBoundingClientRect().left;
          if (!dx) return;
          o.el.style.transition = 'none';
          o.el.style.transform = `translateX(${dx}px)`;
          requestAnimationFrame(() => { o.el.style.transition = ''; o.el.style.transform = ''; });
        });
        App.saveState();
      }
      const natural = el.offsetLeft;
      let tx = ev.clientX - boxR.left - grab - natural;
      const ty = Math.max(-3, Math.min(55, ev.clientY - startY));
      el.style.transform = `translate(${tx}px, ${Math.abs(ev.clientY - startY) > 21 ? ty : 0}px)`;
    };
    const up = async (ev) => {
      if (ev.type === 'lostpointercapture' && (moving || target.hasPointerCapture(ev.pointerId))) return;
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      target.removeEventListener('lostpointercapture', up);
      document.body.classList.remove('tab-drag');
      if (!dragging) return;
      el.classList.remove('dragging');
      el.style.transform = '';
      // Dropped well away from the strip: pull the tab out into its own window.
      const away = ev.clientY > 89 || ev.clientY < -21 || ev.clientX < -21 || ev.clientX > innerWidth + 21;
      if (away && App.tabs.length > 1 && t.url) {
        api.tearOut({ url: t.url, title: t.title, pinned: false, muted: t.muted }, ev.screenX, ev.screenY);
        App.closeTab(t.id, { animate: false });
      }
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
    target.addEventListener('lostpointercapture', up);
  };

  // ---------- pages that fail to load ----------
  App.showError = (t) => {
    let box = $('errpage');
    if (!t || t !== App.active() || !t.error) { if (box) box.remove(); return; }
    if (!box) { box = h('div#errpage'); $('content').insertBefore(box, $('reader')); }
    const host = U.host(t.error.url) || t.error.url;
    const offline = /INTERNET_DISCONNECTED/.test(t.error.desc);
    const retry = h('button.btn.primary', { text: 'Try again' });
    retry.addEventListener('click', () => { t.error = null; App.showError(t); t.wv.loadURL(t.url); });
    box.replaceChildren(h('div.err', null,
      h('h1', { text: offline ? 'You’re offline' : 'Can’t reach ' + host }),
      h('p', { text: offline ? 'Check your connection, then try again.' : (t.error.desc || 'The page didn’t load.').replace(/^net::/, '') + '.' }),
      retry));
  };
  App.hideError = (t) => { if (t === App.active()) App.showError(null); };
})();