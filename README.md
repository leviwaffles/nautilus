# Nautilus

A minimal browser for Windows, built on Electron. Two colours only (#FCFBF4 and #272727),
8 px corners, Fibonacci spacing and timing, Inter, and a Word-style caret that glides and fades.

## Run

```powershell
npm install
npm start
```

## Build the installer

```powershell
npm run dist
```

The installer lands in `dist\Nautilus-Setup-<version>.exe`. It installs per user (no admin),
adds Start menu and desktop shortcuts, and lists Nautilus under Windows' default browser choices.

## Where things live

| Path | What |
| --- | --- |
| `src/main/brand.js` | App name and repo |
| `src/renderer/tokens.css` | Colours, the font (swap it here), spacing, timing |
| `src/main/main.js` | Windows, shortcuts, permissions, downloads, history, session |
| `src/main/features.js` | Search suggestions, ad blocking, extensions, import, default browser, updates |
| `src/renderer/app.js` | Tabs, pages, toolbar and address bar |
| `src/renderer/panels.js` | The six panels |
| `src/renderer/features.js` | Find, zoom, reader, PiP, menus, dragging, autofill, sleeping tabs |
| `src/preload/page.js` | Inside pages: mouse buttons, swipe, auto-scroll, autofill |
| `build/icon.svg` | The icon (primary light spiral) |

Passwords are never saved or imported. Autofill covers addresses and contact details only.

Development aid: `MB_SHOT=out.png` captures the window after start-up, and `MB_PROFILE=<folder>`
uses a separate profile.
