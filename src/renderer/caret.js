// A Word-style caret for the browser's own text fields.
// It glides between characters (89 ms) and fades in and out instead of blinking.
// With reduced motion it jumps and stays solid (handled in CSS).
(function () {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  class GlideCaret {
    constructor(input, { height } = {}) {
      this.input = input;
      this.field = input.parentElement;
      this.el = document.createElement('span');
      this.el.className = 'caret';
      this.el.setAttribute('aria-hidden', 'true');
      this.field.appendChild(this.el);
      this.height = height;
      this.flip = false;
      this.lastX = null;
      const upd = () => this.update();
      ['input', 'focus', 'keyup', 'mouseup', 'select', 'scroll', 'selectionchange'].forEach((ev) => input.addEventListener(ev, upd));
      input.addEventListener('keydown', () => requestAnimationFrame(upd));
      input.addEventListener('mousedown', () => requestAnimationFrame(upd));
      input.addEventListener('blur', () => this.hide());
      // Focus can jump straight into a page (a webview) without the field seeing a blur.
      window.addEventListener('blur', () => this.hide());
      window.addEventListener('focus', upd);
      document.addEventListener('selectionchange', () => { if (document.activeElement === input) upd(); });
      new ResizeObserver(upd).observe(input);
      // Fonts load once; measure again afterwards.
      document.fonts && document.fonts.ready.then(upd);
    }

    font() {
      const cs = getComputedStyle(this.input);
      return `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    }

    hide() { this.el.classList.remove('show'); this.lastX = null; }

    update() {
      const inp = this.input;
      if (document.activeElement !== inp || !document.hasFocus()) return this.hide();
      const start = inp.selectionStart ?? 0, end = inp.selectionEnd ?? 0;
      if (start !== end) return this.hide();
      ctx.font = this.font();
      const cs = getComputedStyle(inp);
      const fs = parseFloat(cs.fontSize);
      const h = this.height || Math.round(fs * 1.2);
      const text = inp.type === 'password' ? '•'.repeat(start) : inp.value.slice(0, start);
      const x = ctx.measureText(text).width + parseFloat(cs.paddingLeft || 0) - inp.scrollLeft + inp.offsetLeft;
      const clamped = Math.max(0, Math.min(x, inp.offsetLeft + inp.clientWidth));
      this.el.style.height = h + 'px';
      this.el.style.marginTop = -Math.round(h / 2) + 'px';
      this.el.style.width = fs >= 21 ? '1.5px' : '1px';
      const rx = Math.round(clamped * 10) / 10;
      if (rx !== this.lastX) {
        // Restart the fade so the caret is solid while it moves.
        this.flip = !this.flip;
        this.el.classList.toggle('b', this.flip);
        if (this.lastX === null) {
          // First placement after focus: jump, don't glide in from the left edge.
          this.el.style.transition = 'none';
          this.el.style.transform = `translateX(${rx}px)`;
          void this.el.offsetWidth;
          this.el.style.transition = '';
        } else {
          this.el.style.transform = `translateX(${rx}px)`;
        }
        this.lastX = rx;
      }
      this.el.classList.add('show');
    }
  }

  window.GlideCaret = GlideCaret;
})();
