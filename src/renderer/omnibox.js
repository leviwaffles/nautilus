// Suggestions for the address bar and the new-tab search bar.
// Sources, in order: quick math, unit conversion, search shortcuts, open tabs,
// bookmarks, history, then live search suggestions.
(function () {
  const { h } = U;

  class Omnibox {
    constructor(input, list, opts) {
      this.input = input;
      this.list = list;
      this.o = opts;
      this.items = [];
      this.sel = -1;
      this.typed = '';
      this.remote = [];
      this.fetchRemote = U.debounce((q) => this.loadRemote(q), 144);
      input.addEventListener('input', (e) => this.onInput(e));
      input.addEventListener('keydown', (e) => this.onKey(e));
      input.addEventListener('blur', () => setTimeout(() => this.close(), 0));
    }

    onInput(e) {
      const v = this.input.value;
      const deleting = e && e.inputType && e.inputType.startsWith('delete');
      this.typed = v;
      this.build(v, !deleting);
      if (v.trim()) this.fetchRemote(v.trim()); else this.remote = [];
    }

    async loadRemote(q) {
      if (!this.o.suggestOn() || q !== this.typed.trim() || U.toUrl(q) || U.calc(q) != null || U.convert(q)) { this.remote = []; return; }
      try {
        const list = await window.api.invoke('suggest', q);
        if (q !== this.typed.trim()) return;
        this.remote = (list || []).slice(0, 5);
        this.build(this.typed, false, true);
      } catch (e) { /* offline: fine */ }
    }

    async build(v, allowInline, keepSel) {
      const q = v.trim();
      const out = [];
      if (!q) { this.items = []; this.render(); return; }
      const lq = q.toLowerCase();
      const engine = this.o.engine();
      const engName = (U.engines[engine] || U.engines.duckduckgo).name;
      const math = U.calc(q);
      if (math != null) out.push({ label: '= ' + math, sub: 'Calculator', hint: 'Copy', act: () => { window.api.clipboardWrite(math.replace(/,/g, '')); U.toast('Copied ' + math); } });
      const conv = U.convert(q);
      if (conv) out.push({ label: '= ' + conv.value + ' ' + conv.unit, sub: 'Conversion', hint: 'Copy', act: () => { window.api.clipboardWrite(conv.value.replace(/,/g, '')); U.toast('Copied ' + conv.value); } });
      const kw = /^(\S+)\s+(.+)$/.exec(q);
      if (kw && U.keywords[kw[1].toLowerCase()]) {
        const k = U.keywords[kw[1].toLowerCase()];
        out.push({ label: 'Search ' + k.name, sub: 'for “' + kw[2] + '”', hint: 'Shortcut', url: k.url.replace('%s', encodeURIComponent(kw[2])) });
      }
      const direct = U.toUrl(q);
      if (direct && !math) out.push({ label: U.pretty(direct), sub: '', hint: 'Go', url: direct });

      // Open tabs
      this.o.tabs().forEach((t) => {
        if (!t.url || t.isCurrent) return;
        if ((t.title + ' ' + t.url).toLowerCase().includes(lq)) out.push({ label: 'Switch to tab', sub: t.title || U.pretty(t.url), hint: 'Open tab', act: () => this.o.onSwitch(t.id) });
      });
      // Bookmarks and history
      const seen = new Set(out.map((x) => x.url).filter(Boolean));
      const bm = this.o.bookmarks().filter((b) => b.url && (b.title + ' ' + b.url).toLowerCase().includes(lq)).slice(0, 3);
      bm.forEach((b) => { if (!seen.has(b.url)) { seen.add(b.url); out.push({ label: b.title || U.pretty(b.url), sub: U.pretty(b.url), hint: 'Bookmark', url: b.url }); } });
      let hist = [];
      try { hist = await window.api.historyRead({ query: q, limit: 21 }); } catch (e) {}
      if (q !== this.typed.trim()) return;
      // YouTube videos stay in history but are never suggested.
      hist = hist.filter((x) => !/^https?:\/\/(([a-z0-9-]+\.)*youtube\.com\/(watch|shorts\/|live\/|embed\/)|(www\.)?youtu\.be\/)/i.test(x.url || ''));
      // Rank history: host starts with what was typed first, then visit count.
      const counts = new Map();
      hist.forEach((x) => counts.set(x.url, (counts.get(x.url) || 0) + 1));
      const uniq = [...new Map(hist.map((x) => [x.url, x])).values()];
      uniq.sort((a, b) => (U.pretty(b.url).toLowerCase().startsWith(lq) - U.pretty(a.url).toLowerCase().startsWith(lq)) || (counts.get(b.url) - counts.get(a.url)));
      uniq.slice(0, 3).forEach((x) => { if (!seen.has(x.url)) { seen.add(x.url); out.push({ label: x.title || U.pretty(x.url), sub: U.pretty(x.url), hint: 'History', url: x.url }); } });

      // Live suggestions, then the plain search.
      this.remote.filter((r) => r.toLowerCase() !== lq).slice(0, 3).forEach((r) => out.push({ label: r, sub: engName, hint: '', url: U.searchUrl(r, engine) }));
      if (!direct || /\s/.test(q)) out.push({ label: 'Search for “' + q + '”', sub: engName, hint: 'Enter', url: U.searchUrl(q, engine) });
      else out.push({ label: 'Search for “' + q + '”', sub: engName, hint: '', url: U.searchUrl(q, engine) });

      this.items = out.slice(0, 8);
      if (!keepSel) this.sel = -1;

      // Inline autocomplete: complete a host the person has visited before.
      if (allowInline && this.o.inline && !/\s/.test(q) && this.input.selectionStart === this.input.value.length) {
        const cand = uniq.map((x) => U.pretty(x.url)).concat(bm.map((b) => U.pretty(b.url))).find((p) => p.toLowerCase().startsWith(lq) && p.length > q.length);
        if (cand) {
          const host = cand.split('/')[0];
          const fill = host.toLowerCase().startsWith(lq) && host.length > q.length ? host : cand;
          this.input.value = q + fill.slice(q.length);
          this.input.setSelectionRange(q.length, this.input.value.length);
          this.inlined = true;
        } else this.inlined = false;
      }
      this.render();
    }

    render() {
      const L = this.list;
      L.replaceChildren();
      if (!this.items.length || document.activeElement !== this.input) { L.classList.remove('show'); return; }
      this.items.forEach((it, i) => {
        const b = h('button.sg' + (i === this.sel ? '.sel' : ''), { type: 'button', role: 'option', 'aria-selected': i === this.sel ? 'true' : 'false', tabindex: '-1' },
          h('span.l', { text: it.label }), h('span.s', { text: it.sub }), h('span.h', { text: it.hint || '' }));
        b.addEventListener('mousedown', (e) => { e.preventDefault(); this.pick(it); });
        L.append(b);
      });
      if (!L.classList.contains('show')) L.classList.add('show');
    }

    pick(it) {
      this.close();
      if (it.act) it.act();
      else if (it.url) this.o.onGo(it.url);
    }

    onKey(e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!this.items.length) return;
        e.preventDefault();
        const n = this.items.length;
        this.sel = e.key === 'ArrowDown' ? (this.sel + 1) % n : (this.sel - 1 + n) % n;
        this.render();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const it = this.items[this.sel];
        if (it) return this.pick(it);
        const v = this.input.value.trim();
        if (!v) return;
        this.close();
        // Ctrl + Enter wraps a bare word in www. and .com
        if (e.ctrlKey && /^[a-z0-9-]+$/i.test(v)) return this.o.onGo('https://www.' + v + '.com', e);
        this.o.onGo(U.resolve(v, this.o.engine()), e);
        return;
      }
      if (e.key === 'Escape') {
        if (this.list.classList.contains('show')) { e.preventDefault(); e.stopPropagation(); this.close(); }
        return;
      }
      if (e.key === 'Delete' && this.sel >= 0 && e.shiftKey) {
        const it = this.items[this.sel];
        if (it && it.hint === 'History') { e.preventDefault(); this.o.removeHistory && this.o.removeHistory(it.url); this.items.splice(this.sel, 1); this.render(); }
      }
    }

    close() { this.items = []; this.sel = -1; this.list.classList.remove('show'); this.list.replaceChildren(); }
  }

  window.Omnibox = Omnibox;
})();
