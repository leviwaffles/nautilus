// The six toolbar panels. Stage 1 draws the buttons; stage 2 fills the panels.
(function () {
  const { h } = U;
  const $ = (id) => document.getElementById(id);
  const SECTIONS = [
    ['bookmarks', 'Bookmarks', 'Ctrl + Shift + O'],
    ['extensions', 'Extensions', ''],
    ['shortcuts', 'Shortcuts', 'Ctrl + /'],
    ['history', 'History', 'Ctrl + H'],
    ['downloads', 'Downloads', 'Ctrl + J'],
    ['settings', 'Settings', 'Ctrl + ,']
  ];
  let open = null;
  const btns = {};
  SECTIONS.forEach(([key, label, kbd]) => {
    const b = h('button.tb', { 'aria-label': label + (kbd ? ' (' + kbd + ')' : ''), title: label + (kbd ? ' (' + kbd + ')' : ''), 'aria-expanded': 'false' }, U.icon(key));
    b.addEventListener('click', () => (open === key ? App.closePanel() : App.openPanel(key)));
    btns[key] = b;
    $('tools').append(b);
  });
  App.panelOpen = () => !!open;
  App.openPanel = (key) => {
    App.closePanel(true);
    open = key;
    btns[key].classList.add('on');
    btns[key].setAttribute('aria-expanded', 'true');
    const i = SECTIONS.findIndex((s) => s[0] === key);
    const sec = SECTIONS[i];
    const panel = h('div.panel', { role: 'dialog', 'aria-label': sec[1], style: { right: (13 + (5 - i) * 33) + 'px' } },
      h('div.panel-head', null, h('h2', { text: sec[1] })),
      h('div.panel-body', null, h('div.empty', { text: 'Coming in stage 2.' })));
    $('panel-host').replaceChildren(panel);
    $('scrim').classList.add('show');
  };
  App.closePanel = () => {
    if (!open) return;
    btns[open].classList.remove('on');
    btns[open].setAttribute('aria-expanded', 'false');
    open = null;
    $('panel-host').replaceChildren();
    $('scrim').classList.remove('show');
  };
  $('scrim').addEventListener('mousedown', () => App.closePanel());
})();
