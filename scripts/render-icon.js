const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path');
app.whenReady().then(async () => {
  const svg = fs.readFileSync(process.argv[2], 'utf8');
  const out = process.argv[3];
  const w = new BrowserWindow({ width: 1024, height: 1024, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html,' + encodeURIComponent('<html><body style="margin:0;background:transparent">' + svg + '</body></html>'));
  await new Promise(r => setTimeout(r, 800));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  fs.writeFileSync(out, img.resize({ width: 1024, height: 1024 }).toPNG());
  for (const s of [256, 34]) fs.writeFileSync(out.replace('.png', '-' + s + '.png'), img.resize({ width: s, height: s, quality: 'best' }).toPNG());
  app.exit(0);
});
