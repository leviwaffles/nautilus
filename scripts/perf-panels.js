// Which panel open is slow, and is the cost in our script or in the first paint?
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  await sleep(1500);
  for (const k of ['bookmarks', 'extensions', 'shortcuts', 'history', 'downloads', 'settings', 'history']) {
    const ts = []; let run = true;
    const loop = (t) => { ts.push(t); if (run) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    await sleep(100);
    const s = performance.now();
    App.openPanel(k);
    const sync = performance.now() - s;
    await sleep(400);
    run = false;
    const d = ts.slice(1).map((t, i) => t - ts[i]);
    out[k + (out[k] ? '2' : '')] = { syncMs: +sync.toFixed(1), worstFrame: +Math.max(...d).toFixed(1) };
    App.closePanel(true);
    await sleep(200);
  }
  api.log('PERF-PANELS', JSON.stringify(out));
})();
