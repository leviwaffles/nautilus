// Performance probe for the browser UI. Run with scripts/perf.ps1, which passes this
// file in as MB_SHOT_JS; results are written to the log as one "PERF" JSON line.
(async () => {
  const R = {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const paint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const stats = (d) => {
    d = d.slice().sort((a, b) => a - b);
    if (!d.length) return null;
    const q = (p) => +d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(1);
    return { frames: d.length, p50: q(0.5), p95: q(0.95), max: q(1), dropped: d.filter((x) => x > 20).length };
  };
  // Frame intervals while fn runs and for ms afterwards.
  const frames = async (fn, ms) => {
    const ts = []; let run = true;
    const loop = (t) => { ts.push(t); if (run) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    await paint();
    await fn();
    await sleep(ms);
    run = false;
    return stats(ts.slice(1).map((t, i) => t - ts[i]));
  };
  const longs = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => longs.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true });
  const nav = performance.getEntriesByType('navigation')[0];
  R.uiDomReady = Math.round(nav.domContentLoadedEventEnd);
  R.uiLoad = Math.round(nav.loadEventEnd);
  R.scriptsAt = Math.round(performance.now());
  await sleep(1500);
  R.bootLongTasks = longs.slice();
  longs.length = 0;

  // New tab: call to second painted frame.
  let t = performance.now();
  App.createTab({ url: '', activate: true });
  await paint();
  R.newTabMs = +(performance.now() - t).toFixed(1);

  // Opening 21 background tabs at once.
  R.open21 = await frames(async () => { for (let i = 0; i < 21; i++) App.createTab({ url: 'https://example.com/?' + i, activate: false, lazy: true }); }, 500);

  // Switching between tabs.
  const sw = [];
  for (let i = 0; i < 13; i++) {
    const tab = App.tabs[(i * 5) % App.tabs.length];
    t = performance.now();
    App.selectTab(tab.id);
    await paint();
    sw.push(performance.now() - t);
    await sleep(55);
  }
  R.switchMs = stats(sw);

  // Panel slide-in and out.
  R.panelOpen = await frames(async () => App.openPanel('history'), 400);
  R.panelClose = await frames(async () => App.closePanel(), 400);

  // Closing ten tabs in a row (each animates).
  R.close10 = await frames(async () => { for (let i = 0; i < 10; i++) { App.closeTab(App.tabs[App.tabs.length - 1].id); await sleep(34); } }, 500);

  // Typing in the address bar: suggestions + caret.
  const a = document.getElementById('addr');
  a.focus();
  const typed = [];
  R.typing = await frames(async () => {
    for (const c of 'nautilus shell') {
      const s = performance.now();
      a.value += c;
      a.dispatchEvent(new InputEvent('input', { bubbles: true, data: c, inputType: 'insertText' }));
      await paint();
      typed.push(performance.now() - s);
      await sleep(55);
    }
  }, 300);
  R.keyToPaintMs = stats(typed);
  a.value = ''; a.dispatchEvent(new Event('input', { bubbles: true })); a.blur();

  // A real page: load time and scrolling inside it.
  const page = App.createTab({ url: 'https://en.wikipedia.org/wiki/Nautilus', activate: true });
  t = performance.now();
  await paint();
  const tab = App.tabs.find((x) => x.url && /Nautilus$/.test(x.url) && x.wv) || App.active();
  await new Promise((r) => { const w = tab.wv; const done = () => r(); w.addEventListener('did-stop-loading', done, { once: true }); setTimeout(done, 15000); });
  R.pageLoadMs = Math.round(performance.now() - t);
  await sleep(500);
  R.pageScroll = await tab.wv.executeJavaScript(`new Promise((res) => {
    const ts = []; let run = true;
    const loop = (t) => { ts.push(t); if (run) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    let n = 0;
    const step = () => { window.scrollBy({ top: 233, behavior: 'smooth' }); if (++n < 13) setTimeout(step, 144); else setTimeout(() => { run = false;
      const d = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b);
      const q = (p) => +d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(1);
      res({ frames: d.length, p50: q(0.5), p95: q(0.95), max: q(1), dropped: d.filter((x) => x > 20).length }); }, 400); };
    step();
  })`);

  R.longTasks = longs.slice();
  R.jsHeapMB = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null;
  R.tabs = App.tabs.length;
  api.perfMetrics();
  api.log('PERF', JSON.stringify(R));
})().catch((e) => api.log('PERF failed', e && e.stack || String(e)));
