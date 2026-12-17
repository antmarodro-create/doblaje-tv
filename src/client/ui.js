// Utilidades de UI compartidas: DOM, toasts, navegación con mando/teclado.

export function qs(sel, root = document) {
  return root.querySelector(sel);
}
export function qsa(sel, root = document) {
  return [...root.querySelectorAll(sel)];
}

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function param(name) {
  return new URLSearchParams(location.search).get(name);
}

export function toast(msg, kind = '') {
  let wrap = document.querySelector('.toast-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'toast-wrap';
    document.body.appendChild(wrap);
  }
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  wrap.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 3200);
}

// ---- Navegación espacial con mando de Fire TV / teclado (flechas) ----
const backStack = [];

export function pushBack(fn) {
  backStack.push(fn);
  return () => {
    const i = backStack.lastIndexOf(fn);
    if (i >= 0) backStack.splice(i, 1);
  };
}

export function installNav() {
  document.addEventListener('keydown', (e) => {
    const focusables = qsa('[data-focus]:not([disabled])').filter(
      (el) => el.offsetParent !== null || el === document.activeElement
    );

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      if (!focusables.length) return;
      const cur = document.activeElement;
      if (!cur || !focusables.includes(cur)) {
        e.preventDefault();
        focusables[0].focus();
        return;
      }
      e.preventDefault();
      const r = cur.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let best = null;
      let bestScore = Infinity;
      for (const f of focusables) {
        if (f === cur) continue;
        const fr = f.getBoundingClientRect();
        const dx = fr.left + fr.width / 2 - cx;
        const dy = fr.top + fr.height / 2 - cy;
        let primary = 0;
        let secondary = 0;
        if (e.key === 'ArrowRight') {
          if (dx <= 8) continue;
          primary = dx;
          secondary = Math.abs(dy);
        } else if (e.key === 'ArrowLeft') {
          if (dx >= -8) continue;
          primary = -dx;
          secondary = Math.abs(dy);
        } else if (e.key === 'ArrowDown') {
          if (dy <= 8) continue;
          primary = dy;
          secondary = Math.abs(dx);
        } else {
          if (dy >= -8) continue;
          primary = -dy;
          secondary = Math.abs(dx);
        }
        const score = primary + secondary * 2.2;
        if (score < bestScore) {
          bestScore = score;
          best = f;
        }
      }
      if (best) {
        best.focus();
        best.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      return;
    }

    if (e.key === 'Escape' || e.key === 'Backspace') {
      if (backStack.length && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        backStack[backStack.length - 1]();
      }
    }
  });
}

export async function getJSON(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}
