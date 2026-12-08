// Runs inside every web page (isolated world, sandboxed).
// Mouse back/forward, swipe to go back, middle-click auto-scroll, click tracking
// for the pop-up blocker, and address/contact autofill. Never touches passwords.
const { ipcRenderer } = require('electron');
const send = (ch, ...a) => { try { ipcRenderer.sendToHost(ch, ...a); } catch (e) {} };

// ---------- clicks, for the pop-up blocker ----------
['mousedown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, (e) => { if (e.isTrusted) send('gesture'); }, true));

// ---------- mouse back / forward buttons ----------
window.addEventListener('mouseup', (e) => {
  if (e.button === 3) { e.preventDefault(); send('nav', 'back'); }
  if (e.button === 4) { e.preventDefault(); send('nav', 'forward'); }
}, true);

// ---------- swipe sideways on a touchpad to go back or forward ----------
let swipe = 0, swipeTimer = 0;
function canScrollX(el, dx) {
  for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
    if (!(n instanceof Element)) continue;
    const cs = getComputedStyle(n);
    if (/(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth) {
      if (dx < 0 ? n.scrollLeft > 0 : n.scrollLeft + n.clientWidth < n.scrollWidth - 1) return true;
    }
  }
  const d = document.scrollingElement || document.documentElement;
  return dx < 0 ? d.scrollLeft > 0 : d.scrollLeft + d.clientWidth < d.scrollWidth - 1;
}
window.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.5 || e.ctrlKey) return;
  if (canScrollX(e.target, e.deltaX)) { swipe = 0; return; }
  swipe += e.deltaX;
  clearTimeout(swipeTimer);
  swipeTimer = setTimeout(() => { swipe = 0; }, 377);
  if (swipe < -233) { swipe = 0; send('nav', 'back'); }
  if (swipe > 233) { swipe = 0; send('nav', 'forward'); }
}, { passive: true, capture: true });

// ---------- middle-click auto-scroll ----------
let auto = null;
function scrollableParent(el) {
  for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if ((/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight) || (/(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth)) return n;
  }
  return document.scrollingElement || document.documentElement;
}
function stopAuto() {
  if (!auto) return;
  cancelAnimationFrame(auto.raf);
  auto.mark.remove();
  auto = null;
}
window.addEventListener('mousedown', (e) => {
  if (auto) { e.preventDefault(); e.stopPropagation(); stopAuto(); return; }
  if (e.button !== 1 || !e.isTrusted) return;
  if (e.target.closest && e.target.closest('a[href], input, textarea, select, [contenteditable=""], [contenteditable="true"], video, audio')) return;
  const target = scrollableParent(e.target);
  const doc = document.scrollingElement || document.documentElement;
  if (target === doc && doc.scrollHeight <= innerHeight + 1 && doc.scrollWidth <= innerWidth + 1) return;
  e.preventDefault();
  const mark = document.createElement('div');
  mark.setAttribute('style', `position:fixed;z-index:2147483647;left:${e.clientX - 13}px;top:${e.clientY - 13}px;width:26px;height:26px;border-radius:50%;border:1px solid #272727;background:#FCFBF4;box-sizing:border-box;pointer-events:none;display:flex;align-items:center;justify-content:center`);
  mark.innerHTML = '<svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="#272727" stroke-width="1.2"><path d="M4 4.5l2.5-2.5 2.5 2.5M4 8.5l2.5 2.5 2.5-2.5"/></svg>';
  (document.body || document.documentElement).appendChild(mark);
  auto = { x: e.clientX, y: e.clientY, mx: e.clientX, my: e.clientY, target, mark, moved: false, raf: 0 };
  const tick = () => {
    if (!auto) return;
    const dy = auto.my - auto.y, dx = auto.mx - auto.x;
    const f = (d) => (Math.abs(d) < 13 ? 0 : Math.sign(d) * Math.pow(Math.abs(d) - 13, 1.236) / 13);
    auto.target.scrollBy(f(dx), f(dy));
    auto.raf = requestAnimationFrame(tick);
  };
  auto.raf = requestAnimationFrame(tick);
}, true);
window.addEventListener('mousemove', (e) => { if (auto) { auto.mx = e.clientX; auto.my = e.clientY; if (Math.hypot(e.clientX - auto.x, e.clientY - auto.y) > 13) auto.moved = true; } }, true);
window.addEventListener('mouseup', (e) => { if (auto && e.button === 1 && auto.moved) stopAuto(); }, true);
window.addEventListener('keydown', (e) => { if (auto) { stopAuto(); if (e.key === 'Escape') e.preventDefault(); } }, true);
window.addEventListener('blur', stopAuto);
window.addEventListener('auxclick', (e) => { if (e.button === 1 && auto) e.preventDefault(); }, true);

// ---------- autofill: addresses and contact details only ----------
const KINDS = [
  ['name', /^(name|full-?name|your-?name|cc-name)$|full.?name|^name$/i, ['name']],
  ['email', /e-?mail/i, ['email']],
  ['tel', /phone|tel|mobile/i, ['tel', 'tel-national']],
  ['organization', /company|organi[sz]ation|business/i, ['organization']],
  ['street', /address|street|addr1|line1/i, ['street-address', 'address-line1']],
  ['city', /city|town|locality/i, ['address-level2']],
  ['region', /state|province|region|county/i, ['address-level1']],
  ['postal', /zip|postal|postcode/i, ['postal-code']],
  ['country', /country/i, ['country', 'country-name']]
];
function kindOf(el) {
  if (!el || !(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return null;
  const type = (el.type || '').toLowerCase();
  if (type === 'password' || type === 'hidden' || type === 'checkbox' || type === 'radio' || type === 'submit' || type === 'button' || type === 'file') return null;
  const ac = (el.autocomplete || '').toLowerCase().split(/\s+/).pop();
  if (/password|one-time-code|cc-number|cc-csc|cc-exp/.test(ac)) return null;
  for (const [k, , acs] of KINDS) if (acs.includes(ac)) return k;
  if (type === 'email') return 'email';
  if (type === 'tel') return 'tel';
  const hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.labels && el.labels[0] && el.labels[0].textContent].filter(Boolean).join(' ');
  if (/pass|card|cvv|cvc|security|ssn|social/i.test(hint)) return null;
  for (const [k, re] of KINDS) if (re.test(hint)) return k;
  return null;
}
document.addEventListener('focusin', (e) => {
  const k = kindOf(e.target);
  if (!k || e.target.value) return;
  const r = e.target.getBoundingClientRect();
  send('autofill-focus', { kind: k, x: r.left, y: r.top, h: r.height });
}, true);
document.addEventListener('focusout', () => send('autofill-blur'), true);
document.addEventListener('input', () => send('autofill-blur'), true);
function setValue(el, v) {
  if (el instanceof HTMLSelectElement) {
    const opt = [...el.options].find((o) => o.value.toLowerCase() === v.toLowerCase() || o.text.toLowerCase() === v.toLowerCase());
    if (!opt) return;
    el.value = opt.value;
  } else {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
ipcRenderer.on('autofill-fill', (_e, prof) => {
  const active = document.activeElement;
  const scope = (active && active.form) || document;
  scope.querySelectorAll('input, select, textarea').forEach((el) => {
    const k = kindOf(el);
    if (k && prof[k] && !el.value && !el.disabled && !el.readOnly) setValue(el, prof[k]);
  });
});
document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.querySelector('input[type="password"]')) return; // sign-in forms: never collect anything
  const values = {};
  form.querySelectorAll('input, select, textarea').forEach((el) => {
    const k = kindOf(el);
    if (k && el.value && !values[k]) values[k] = el instanceof HTMLSelectElement ? (el.selectedOptions[0] || {}).text || el.value : el.value.trim();
  });
  if (Object.keys(values).length >= 2) send('autofill-save', values);
}, true);

// ---------- thin scrollbars that show while scrolling, then fade ----------
// The thumb's alpha lives in --nautilus-sb on <html>; the page's CSS for the bar reads it.
(() => {
  const STEPS = [1, 0.67, 0.33, 0];   // fade out over 233ms once scrolling stops
  let hideTimer = 0, fadeTimer = 0, shown = false;
  const set = (a) => { try { document.documentElement.style.setProperty('--nautilus-sb', String(a)); } catch (e) {} };
  function show() {
    clearTimeout(hideTimer); clearTimeout(fadeTimer);
    if (!shown) { shown = true; set(1); }
    hideTimer = setTimeout(() => {
      let i = 0;
      const step = () => { set(STEPS[++i]); if (i < STEPS.length - 1) fadeTimer = setTimeout(step, 78); else shown = false; };
      step();
    }, 987);
  }
  window.addEventListener('scroll', show, { passive: true, capture: true });
})();
