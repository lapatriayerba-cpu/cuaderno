export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

// Crea elementos sin innerHTML: todo texto entra como texto, nunca como HTML.
export const h = (tag, attrs, ...kids) => {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
};

const ICON = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  share: '<path d="M12 15V3.5M8 7l4-4 4 4"/><path d="M6.5 10H6a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 18 10h-.5"/>'
};
// Íconos propios de esta app (constantes, no vienen de datos).
export const icon = (name, size) => {
  const s = document.createElement('span');
  s.className = 'ic';
  s.innerHTML = '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + '</svg>';
  return s;
};

let toastTimer;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
}

// Botón que pide una segunda pulsación antes de ejecutar algo destructivo.
export function armButton(btn, armedText, action) {
  const orig = btn.textContent; let armed = false, t;
  btn.addEventListener('click', () => {
    if (!armed) { armed = true; btn.textContent = armedText; t = setTimeout(() => { armed = false; btn.textContent = orig; }, 4000); return; }
    clearTimeout(t); armed = false; btn.textContent = orig; action();
  });
}
