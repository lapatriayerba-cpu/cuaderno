import { openStore } from './store.js';
import { $, $$, h, icon, toast, armButton } from './dom.js';
import { todayStr, addDaysStr, parseYmd, longDay, dayNumber } from './dates.js';
import { showLoading, showAuth, showSetup } from './gate.js';
import { pushStatus, enablePush, syncPush, disablePush, sendTest, announceItems, announceCusi } from './push.js';

const S = {
  store: null, session: null, uid: null, hid: null, name: '', code: '', members: [],
  partnerId: null, partnerName: 'Mi pareja',
  tasks: [], shop: [], events: [], cusi: [], reaped: new Set(), draft: { photo: '', busy: false }, cusiTimer: null,
  got: { tasks: false, shop: false, events: false, cusi: false },
  filter: 'all', tab: 'tareas', doneOpen: { tareas: false, compras: false },
  recipes: null, news: null, loaded: { recipes: false, news: false }, newsPage: 0,
  running: false, unsubs: [], justCreated: false, listError: '', gateKey: '', wantTab: ''
};
const COL = { tareas: 'tasks', compras: 'shopping' };
const fail = e => { console.warn(e); toast((e && e.message) || 'No se pudo guardar.'); };
const safeUrl = u => (typeof u === 'string' && /^https:\/\/[^\s]+$/i.test(u)) ? u : '';

/* ---------- aviso de estado ---------- */
function updateStatus() {
  let msg = '';
  if (S.listError) msg = S.listError;
  else if (!navigator.onLine) msg = 'Sin conexión. Lo que escribas se guarda y se sincroniza cuando vuelva internet.';
  else if (S.store && S.store.mode === 'demo') msg = 'Modo demo: los datos quedan solo en este celular. Falta conectar Firebase (mirá la guía).';
  const el = $('#status');
  el.textContent = msg; el.hidden = !msg;
}
window.addEventListener('online', updateStatus);
window.addEventListener('offline', updateStatus);

/* ---------- tareas y compras ---------- */
const who = a => a === 'both' || !a ? 'Los dos' : a === S.uid ? 'Yo' : S.partnerName;

function buildAssignee() {
  const sel = $('#s-tareas');
  const cur = sel.value || 'both';
  sel.replaceChildren(
    h('option', { value: 'both' }, 'Los dos'),
    h('option', { value: S.uid || 'me' }, 'Yo'),
    S.partnerId ? h('option', { value: S.partnerId }, S.partnerName) : null
  );
  sel.value = Array.from(sel.options).some(o => o.value === cur) ? cur : 'both';
}
const toggleItem = (kind, it) => S.store.updateItem(S.hid, COL[kind], it.id, { done: !it.done, doneAt: it.done ? null : Date.now() }).catch(fail);
const removeItem = (kind, it) => S.store.removeItem(S.hid, COL[kind], it.id).catch(fail);
const clearDone = (kind, list) => list.forEach(it => removeItem(kind, it));

function itemRow(kind, it) {
  const label = kind === 'tareas' ? ['Marcar como pendiente: ', 'Marcar como hecha: '] : ['Devolver a la lista: ', 'Marcar como comprado: '];
  return h('li', { class: 'item' + (it.done ? ' is-done' : '') },
    h('button', { class: 'tick', type: 'button', 'aria-pressed': it.done ? 'true' : 'false', 'aria-label': label[it.done ? 0 : 1] + it.text, onclick: () => toggleItem(kind, it) },
      h('i', null, icon('check', 14))),
    h('span', { class: 'txt' }, it.text),
    kind === 'tareas' ? h('span', { class: 'chip' + (it.assignee === 'both' || !it.assignee ? '' : ' solo') }, who(it.assignee)) : null,
    h('button', { class: 'x', type: 'button', 'aria-label': 'Borrar: ' + it.text, onclick: () => removeItem(kind, it) }, icon('x', 16)));
}

function renderChecklist(kind) {
  const isT = kind === 'tareas';
  const all = isT ? S.tasks : S.shop;
  const ul = $('#l-' + kind), box = $('#d-' + kind), count = $('#c-' + kind);
  if (!S.got[isT ? 'tasks' : 'shop']) {
    count.textContent = '';
    ul.replaceChildren(h('li', { class: 'empty' }, 'Cargando…'));
    box.replaceChildren();
    return;
  }
  let items = all.slice();
  if (isT && S.filter === 'mine') items = items.filter(t => t.assignee === S.uid || t.assignee === 'both' || !t.assignee);
  const open = items.filter(i => !i.done).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const done = items.filter(i => i.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  const pending = all.filter(i => !i.done).length;
  count.textContent = pending === 0 ? (isT ? 'Nada pendiente' : 'Lista vacía') : pending === 1 ? '1 pendiente' : pending + ' pendientes';
  if (!open.length) {
    ul.replaceChildren(h('li', { class: 'empty' },
      isT ? (S.filter === 'mine' && all.some(i => !i.done) ? 'No tenés tareas pendientes. Las del otro no se muestran en este filtro.' : 'Nada pendiente. Escribí la primera arriba.')
          : 'No falta nada por ahora. Agregá lo que se acabe.'));
  } else ul.replaceChildren(...open.map(i => itemRow(kind, i)));
  box.replaceChildren();
  if (done.length) {
    const det = h('details', { class: 'done' },
      h('summary', null, (isT ? 'Hechas' : 'Comprado') + ' (' + done.length + ')'),
      h('div', { class: 'card' }, h('ul', { class: 'list' }, done.map(i => itemRow(kind, i)))));
    const clr = h('button', { class: 'btn ghost small', type: 'button' }, isT ? 'Limpiar hechas' : 'Limpiar comprados');
    armButton(clr, '¿Seguro? Se borran ' + done.length, () => clearDone(kind, done));
    det.append(clr);
    if (S.doneOpen[kind]) det.open = true;
    det.addEventListener('toggle', () => { S.doneOpen[kind] = det.open; });
    box.append(det);
  }
}

function addItem(kind, inputEl, extra) {
  const text = inputEl.value.trim();
  if (!text) return;
  inputEl.value = '';
  const store = S.store, info = { hid: S.hid, name: S.name };
  store.addItem(S.hid, COL[kind], Object.assign({ text: text.slice(0, 200), done: false, by: S.uid, createdAt: Date.now() }, extra || {}))
    .then(() => announceItems(store, info, kind === 'tareas' ? 'task' : 'shop', text.slice(0, 200)), e => { inputEl.value = text; fail(e); });
  inputEl.focus();
}

/* ---------- agenda privada ---------- */
const evSort = (a, b) => {
  const da = a.date || '9999-99-99', db = b.date || '9999-99-99';
  if (da !== db) return da < db ? -1 : 1;
  const ta = a.time || '', tb = b.time || '';
  if (ta !== tb) return ta < tb ? -1 : 1;
  return (a.createdAt || 0) - (b.createdAt || 0);
};
const toggleEvent = e => S.store.updateEvent(S.uid, e.id, { done: !e.done }).catch(fail);

function eventRow(e) {
  const timeTxt = e.time || (e.date ? 'Todo el día' : '');
  return h('li', { class: 'ev' + (e.done ? ' is-done' : '') },
    h('button', { class: 'ev-main', type: 'button', onclick: () => openSheet(e), 'aria-label': 'Editar: ' + e.title },
      timeTxt ? h('span', { class: 'ev-time' }, timeTxt) : null,
      h('span', { class: 'ev-body' },
        h('span', { class: 'ev-title' }, e.title),
        e.note ? h('span', { class: 'ev-note' }, e.note) : null,
        e.opt ? h('span', { class: 'badge' }, 'Opcional') : null)),
    h('button', { class: 'tick', type: 'button', 'aria-pressed': e.done ? 'true' : 'false', 'aria-label': (e.done ? 'Marcar como pendiente: ' : 'Marcar como hecho: ') + e.title, onclick: () => toggleEvent(e) },
      h('i', null, icon('check', 14))));
}

function renderAgenda() {
  const box = $('#l-agenda');
  if (!S.got.events) { box.replaceChildren(h('div', { class: 'card empty' }, 'Cargando…')); return; }
  const t = todayStr();
  const upcoming = S.events.filter(e => !e.date || e.date >= t).sort(evSort);
  const past = S.events.filter(e => e.date && e.date < t).sort((a, b) => -evSort(a, b));
  const out = [];
  if (!upcoming.length && !past.length) {
    out.push(h('div', { class: 'card empty', style: 'margin-top:12px' }, 'Todavía no anotaste nada. Lo que agendes acá no lo ve nadie más.'));
  }
  const groups = [];
  for (const e of upcoming) {
    const key = e.date || '';
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(e); else groups.push({ key, items: [e] });
  }
  for (const g of groups) {
    let head;
    if (!g.key) head = h('h3', { class: 'day' }, 'Sin fecha');
    else if (g.key === t) head = h('h3', { class: 'day today' }, h('span', null, 'Hoy'), longDay(parseYmd(g.key)));
    else if (g.key === addDaysStr(1)) head = h('h3', { class: 'day' }, 'Mañana · ' + longDay(parseYmd(g.key)));
    else head = h('h3', { class: 'day' }, longDay(parseYmd(g.key)));
    out.push(head, h('div', { class: 'card' }, h('ul', { class: 'list' }, g.items.map(eventRow))));
  }
  if (past.length) {
    out.push(h('details', { class: 'past' }, h('summary', null, 'Anteriores (' + past.length + ')'),
      h('div', { class: 'card' }, h('ul', { class: 'list' }, past.map(eventRow)))));
  }
  box.replaceChildren(...out);
}

/* hoja para crear y editar eventos */
let editing = null, lastFocus = null;
const sheet = $('#sheet');
function openSheet(ev) {
  editing = ev || null;
  lastFocus = document.activeElement;
  $('#sh-title').textContent = ev ? 'Editar evento' : 'Nuevo evento';
  $('#e-title').value = ev ? ev.title : '';
  $('#e-date').value = ev ? (ev.date || '') : '';
  $('#e-time').value = ev ? (ev.time || '') : '';
  $('#e-note').value = ev ? (ev.note || '') : '';
  $('#e-opt').checked = !!(ev && ev.opt);
  $('#e-del').hidden = !ev;
  $('#e-err').hidden = true;
  sheet.hidden = false;
  $('#e-title').focus();
}
function closeSheet() {
  sheet.hidden = true; editing = null;
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}
function saveEvent(ev) {
  ev.preventDefault();
  const err = $('#e-err');
  const title = $('#e-title').value.trim();
  const date = $('#e-date').value, time = $('#e-time').value;
  if (!title) { err.textContent = 'Escribí qué querés agendar.'; err.hidden = false; $('#e-title').focus(); return; }
  if (time && !date) { err.textContent = 'Si ponés una hora, elegí también la fecha.'; err.hidden = false; return; }
  const data = { title: title.slice(0, 160), date, time, note: $('#e-note').value.trim().slice(0, 600), opt: $('#e-opt').checked };
  if (editing) S.store.updateEvent(S.uid, editing.id, data).catch(fail);
  else S.store.addEvent(S.uid, Object.assign({ done: false, createdAt: Date.now() }, data)).catch(fail);
  closeSheet();
}
function deleteEvent() {
  if (!editing) return;
  S.store.removeEvent(S.uid, editing.id).catch(fail);
  closeSheet();
}

/* ---------- recetas y noticias (archivos que publica el flujo diario) ---------- */
async function loadJson(path) {
  try { const r = await fetch(path, { cache: 'no-cache' }); return r.ok ? await r.json() : null; } catch (e) { return null; }
}
async function loadContent() {
  S.recipes = await loadJson('data/recipes.json'); S.loaded.recipes = true; renderRecipes();
  S.news = await loadJson('data/news.json'); S.loaded.news = true; renderNews();
}

function addIngredients(r, btn) {
  const have = new Set(S.shop.filter(i => !i.done).map(i => i.text.trim().toLowerCase()));
  const store = S.store, info = { hid: S.hid, name: S.name };
  let n = 0;
  for (const ing of r.ingredientes) {
    const k = ing.trim().toLowerCase();
    if (!k || have.has(k)) continue;
    have.add(k);
    store.addItem(S.hid, 'shopping', { text: ing.slice(0, 200), done: false, by: S.uid, createdAt: Date.now() + n })
      .then(() => announceItems(store, info, 'shop', ing.slice(0, 200)), fail);
    n++;
  }
  btn.disabled = true;
  btn.textContent = n ? 'Sumé ' + n + ' a compras' : 'Ya estaban en compras';
}

function recipeCard(r) {
  const ing = Array.isArray(r.ingredientes) ? r.ingredientes.filter(s => typeof s === 'string' && s.trim()) : [];
  const meta = [r.minutos ? r.minutos + ' min' : '', r.porciones ? r.porciones + ' porciones' : '', r.fuente].filter(Boolean).join(' · ');
  const photoUrl = safeUrl(r.imagen);
  const photo = photoUrl ? h('img', { class: 'photo', src: photoUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null;
  if (photo) photo.addEventListener('error', () => photo.remove());
  const url = safeUrl(r.url);
  const add = ing.length ? h('button', { class: 'btn ghost small', type: 'button' }, 'Sumar a compras') : null;
  if (add) add.addEventListener('click', () => addIngredients({ ingredientes: ing }, add));
  return h('article', { class: 'card recipe' },
    photo,
    h('div', { class: 'r-meta' }, meta),
    h('h3', null, r.titulo),
    r.resumen ? h('p', null, r.resumen) : null,
    ing.length ? h('details', { class: 'ing' }, h('summary', null, 'Ingredientes (' + ing.length + ')'), h('ul', null, ing.map(i => h('li', null, i)))) : null,
    h('div', { class: 'r-actions' },
      url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, 'Ver receta completa') : null, add));
}

function renderRecipes() {
  const R = S.recipes, box = $('#l-recetas');
  const items = R && Array.isArray(R.items) ? R.items.filter(r => r && r.titulo) : [];
  $('#c-recetas').textContent = items.length ? 'Cambian todos los días' : '';
  if (!items.length) {
    box.replaceChildren(h('div', { class: 'card empty' }, S.loaded.recipes ? 'Todavía no hay recetas. Se cargan solas en la publicación diaria de la app.' : 'Cargando…'));
    return;
  }
  box.replaceChildren(...items.map(recipeCard));
}

const NEWS_PAGE = 6;
function newsCard(n) {
  const url = safeUrl(n.url);
  return h('article', { class: 'card news' },
    n.tema ? h('div', { class: 'r-meta' }, n.tema) : null,
    h('h3', null, url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, n.titulo) : n.titulo),
    n.resumen ? h('p', null, n.resumen) : null,
    n.fuente ? h('div', { class: 'src' }, n.fuente) : null);
}
function renderNews() {
  const N = S.news, box = $('#l-noticias');
  const items = N && Array.isArray(N.items) ? N.items.filter(n => n && n.titulo) : [];
  const age = N && Number.isFinite(N.day) ? dayNumber() - N.day : 0;
  $('#c-noticias').textContent = !items.length ? '' : age <= 0 ? 'De hoy' : age === 1 ? 'De ayer' : 'De hace ' + age + ' días';
  const pages = Math.max(1, Math.ceil(items.length / NEWS_PAGE));
  $('#b-noticias').hidden = pages < 2;
  if (!items.length) {
    box.replaceChildren(h('div', { class: 'card empty' }, S.loaded.news ? 'Todavía no hay noticias. Se cargan solas en la publicación diaria de la app.' : 'Cargando…'));
    return;
  }
  const start = (S.newsPage % pages) * NEWS_PAGE;
  box.replaceChildren(...items.slice(start, start + NEWS_PAGE).map(newsCard));
}


/* ---------- Cusi: saludos y fotos que se borran a las 8 horas ---------- */
const CUSI_MS = 8 * 3600 * 1000;
const MAX_PHOTO_CHARS = 600000;
const expOf = p => (Number.isFinite(p.expiresAt) ? p.expiresAt : (Number(p.createdAt) || 0) + CUSI_MS);
const okPhoto = u => typeof u === 'string' && u.startsWith('data:image/jpeg;base64,') && u.length <= 900000;

function leftText(ms) {
  const min = Math.ceil(ms / 60000);
  if (min <= 1) return 'Se borra en menos de 1 min';
  if (min < 60) return 'Se borra en ' + min + ' min';
  const hh = Math.floor(min / 60), mm = min % 60;
  return 'Se borra en ' + hh + ' h' + (mm ? ' ' + mm + ' min' : '');
}
function agoText(ms) {
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return 'hace ' + min + ' min';
  const hh = Math.floor(min / 60);
  return 'hace ' + hh + ' h';
}

// Achica la foto y la deja como JPEG chico (texto) para guardarla en la base sin necesitar Storage.
function readPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = (fn, v) => { URL.revokeObjectURL(url); fn(v); };
    img.onload = () => {
      try {
        let max = 1024, q = 0.72, out = '';
        for (let i = 0; i < 5; i++) {
          const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * k)), hh = Math.max(1, Math.round(img.naturalHeight * k));
          const c = document.createElement('canvas'); c.width = w; c.height = hh;
          const g = c.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); g.drawImage(img, 0, 0, w, hh);
          out = c.toDataURL('image/jpeg', q);
          if (out.length <= MAX_PHOTO_CHARS) break;
          max = Math.round(max * 0.8); q = Math.max(0.5, q - 0.06);
        }
        if (out.length > MAX_PHOTO_CHARS || !out.startsWith('data:image/jpeg')) done(reject, new Error('No pude achicar esa foto. Probá con otra.'));
        else done(resolve, out);
      } catch (e) { done(reject, new Error('No pude leer esa foto. Probá con otra.')); }
    };
    img.onerror = () => done(reject, new Error('No pude leer esa foto. Probá con otra.'));
    img.src = url;
  });
}

function paintDraft() {
  const has = !!S.draft.photo;
  $('#cusi-preview').hidden = !has;
  if (has) $('#cusi-img').src = S.draft.photo; else $('#cusi-img').removeAttribute('src');
  $('#cusi-pick-text').textContent = S.draft.busy ? 'Preparando la foto…' : has ? 'Cambiar la foto' : 'Sacar o elegir una foto';
  $('#cusi-send').disabled = S.draft.busy;
}
function resetDraft() {
  S.draft = { photo: '', busy: false };
  const f = $('#cusi-file'); if (f) f.value = '';
  const i = $('#i-cusi'); if (i) i.value = '';
  const e = $('#cusi-err'); if (e) e.hidden = true;
  if ($('#cusi-preview')) paintDraft();
}
function cusiError(msg) { const e = $('#cusi-err'); e.textContent = msg; e.hidden = !msg; }

async function onPickPhoto() {
  const file = $('#cusi-file').files[0];
  if (!file) return;
  cusiError('');
  S.draft.busy = true; paintDraft();
  try { S.draft.photo = await readPhoto(file); }
  catch (e) { S.draft.photo = ''; cusiError(e.message); }
  S.draft.busy = false; $('#cusi-file').value = ''; paintDraft();
}
function sendCusi(ev) {
  ev.preventDefault();
  if (S.draft.busy) return;
  const text = $('#i-cusi').value.trim().slice(0, 140);
  const photo = S.draft.photo;
  if (!photo && !text) { cusiError('Elegí una foto o escribí un saludo.'); return; }
  const now = Date.now();
  const post = { by: S.uid, text, photo, createdAt: now, expiresAt: now + CUSI_MS };
  resetDraft();
  const store = S.store, info = { hid: S.hid, name: S.name };
  store.addItem(S.hid, 'cusi', post).then(() => { toast('Listo. Se borra en 8 horas.'); announceCusi(store, info, text, !!photo); }, e => {
    // si no se pudo guardar, se devuelve lo escrito para no perderlo
    if (!S.draft.photo && !$('#i-cusi').value) { S.draft.photo = photo; $('#i-cusi').value = text; paintDraft(); }
    fail(e);
  });
}

function postCard(p) {
  const mine = p.by === S.uid;
  const name = mine ? 'Yo' : (p.by === S.partnerId ? S.partnerName : 'Tu pareja');
  const exp = expOf(p);
  const del = mine ? h('button', { class: 'btn ghost small', type: 'button' }, 'Borrar ahora') : null;
  if (del) armButton(del, '¿Seguro?', () => S.store.removeItem(S.hid, 'cusi', p.id).catch(fail));
  return h('article', { class: 'card post' },
    okPhoto(p.photo) ? h('img', { class: 'post-photo', src: p.photo, alt: 'Foto de ' + name }) : null,
    h('div', { class: 'post-body' },
      p.text ? h('p', { class: 'post-text' }, String(p.text).slice(0, 300)) : null,
      h('div', { class: 'post-meta' },
        h('span', { class: 'ago', 'data-t': String(p.createdAt || 0) }, name + ' · ' + agoText(p.createdAt || 0)),
        h('span', { class: 'cd', 'data-exp': String(exp) }, leftText(exp - Date.now())),
        del)));
}

const seenKey = () => 'cuaderno:cusi-seen:' + S.hid;
let livePosts = [];
function paintCusiDot() {
  const theirs = livePosts.filter(p => p.by !== S.uid).reduce((m, p) => Math.max(m, p.createdAt || 0), 0);
  let seen = 0;
  try { seen = Number(localStorage.getItem(seenKey())) || 0; } catch (e) { /* sin almacenamiento */ }
  if (S.tab === 'cusi') {
    if (theirs > seen) { try { localStorage.setItem(seenKey(), String(theirs)); } catch (e) { /* sin almacenamiento */ } }
    $('#dot-cusi').hidden = true;
  } else $('#dot-cusi').hidden = !(theirs > seen);
}

function renderCusi() {
  const box = $('#l-cusi');
  if (!S.got.cusi) { box.replaceChildren(h('div', { class: 'card empty' }, 'Cargando…')); return; }
  const now = Date.now();
  livePosts = S.cusi.filter(p => expOf(p) > now).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  // Lo vencido se esconde ya mismo y se borra de la base apenas alguno de los dos celulares lo ve.
  for (const p of S.cusi) {
    if (expOf(p) <= now && !S.reaped.has(p.id)) { S.reaped.add(p.id); S.store.removeItem(S.hid, 'cusi', p.id).catch(() => {}); }
  }
  if (!livePosts.length) box.replaceChildren(h('div', { class: 'card empty' }, 'No hay nada por ahora. Dejá una foto o un saludo: se borra solo a las 8 horas.'));
  else box.replaceChildren(...livePosts.map(postCard));
  paintCusiDot();
}
// Cada medio minuto se actualizan los contadores; si algo venció, se vuelve a dibujar la lista.
function tickCusi() {
  if (!S.running || !S.got.cusi) return;
  const now = Date.now();
  if (S.cusi.some(p => expOf(p) <= now && !S.reaped.has(p.id)) || livePosts.some(p => expOf(p) <= now)) { renderCusi(); return; }
  $$('#l-cusi .cd').forEach(el => { el.textContent = leftText(Number(el.dataset.exp) - now); });
  $$('#l-cusi .ago').forEach(el => { el.textContent = el.textContent.split(' · ')[0] + ' · ' + agoText(Number(el.dataset.t)); });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) tickCusi(); });

/* ---------- cuenta ---------- */
const acct = $('#acct');
const inviteText = () => 'Entrá a ' + new URL('./', location.href).href + ', creá tu cuenta, elegí "Unirme" y pegá este código: ' + S.code.slice(0, 5) + '-' + S.code.slice(5);
function shareCode() {
  const text = inviteText();
  if (navigator.share) navigator.share({ text }).catch(() => {});
  else copyCode();
}
function copyCode() {
  const text = inviteText();
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast('Copiado. Pegalo en un mensaje.'), () => toast('No pude copiar. Seleccioná el código y copialo.'));
}
function renderInvite() {
  const box = $('#ac-invite');
  if (S.store.mode === 'demo' || !S.code) { box.replaceChildren(); return; }
  if (S.members.length < 2) {
    box.replaceChildren(h('div', { class: 'invite' },
      h('p', null, 'Código para tu pareja'),
      h('div', { class: 'code' }, S.code.slice(0, 5) + '-' + S.code.slice(5)),
      h('p', null, 'Que cree su cuenta en la misma dirección, elija "Unirme" y pegue este código.'),
      h('div', { class: 'two' },
        h('button', { class: 'btn primary', type: 'button', onclick: shareCode }, 'Compartir'),
        h('button', { class: 'btn ghost', type: 'button', onclick: copyCode }, 'Copiar'))));
  } else {
    box.replaceChildren(h('p', { class: 'muted', style: 'margin-top:12px' }, 'Cuaderno compartido con ' + S.partnerName + '.'));
  }
}
function paintAccount() {
  $('#acct-initial').textContent = (S.name || '?').trim().charAt(0) || '?';
  $('#ac-email').textContent = S.session && S.session.email ? S.session.email : '';
  if (document.activeElement !== $('#ac-name')) $('#ac-name').value = S.name;
  const demo = S.store.mode === 'demo';
  $('#ac-out').hidden = demo;
  const m = $('#ac-mode');
  m.hidden = !demo;
  m.textContent = demo ? 'Modo demo: no hay cuentas y los datos quedan solo en este celular.' : '';
}
/* ---------- avisos al celular ---------- */
let pushPaint = 0;
async function renderPush() {
  const box = $('#ac-push'), mine = ++pushPaint;
  const st = S.store ? await pushStatus(S.store).catch(() => 'off') : 'off';
  if (mine !== pushPaint) return; // llegó una consulta más nueva
  if (st === 'off') { box.hidden = true; box.replaceChildren(); return; }
  const intro = h('p', null, 'Te llega un aviso cuando ' + S.partnerName + ' deja algo en Cusi o agrega una tarea o una compra. La agenda es privada y nunca avisa.');
  const per = h('p', null, 'Cada uno los activa en su celular.');
  let kids;
  if (st === 'needs-install') kids = [h('p', null, 'Para recibir avisos hay que instalar la app: en Safari tocá Compartir, elegí "Agregar a inicio" y abrila desde ese ícono. Después volvé acá.')];
  else if (st === 'unsupported') kids = [h('p', null, 'Este navegador no puede mostrar avisos. Probá con la app instalada en el inicio del celular.')];
  else if (st === 'denied') kids = [h('p', null, 'Los avisos están bloqueados para esta app. Activalos en Ajustes del celular, Notificaciones, Cuaderno de a dos.')];
  else if (st === 'ask') {
    const b = h('button', { class: 'btn primary wide', type: 'button' }, 'Activar avisos');
    b.addEventListener('click', () => enableAvisos(b));
    kids = [intro, b, per];
  } else {
    const t = h('button', { class: 'btn ghost', type: 'button' }, 'Probar aviso');
    t.addEventListener('click', () => testAvisos(t));
    const d = h('button', { class: 'btn ghost', type: 'button' }, 'Desactivar');
    d.addEventListener('click', () => { d.disabled = true; disablePush(S.store, S.hid, S.uid).then(() => { toast('Avisos desactivados en este celular.'); renderPush(); }); });
    kids = [h('p', null, 'Avisos activados en este celular. ' + intro.textContent), h('div', { class: 'two' }, t, d), per];
  }
  box.replaceChildren(h('div', { class: 'push' }, h('h3', null, 'Avisos'), ...kids));
  box.hidden = false;
}
// El permiso solo se puede pedir desde un toque: enablePush lo pide antes de cualquier espera.
function enableAvisos(btn) {
  btn.disabled = true;
  enablePush(S.store, S.hid, S.uid).then(r => {
    toast(r === 'granted' ? 'Listo. Avisos activados en este celular.' : 'No diste el permiso. Si querés, podés activarlo en Ajustes del celular.');
  }, fail).then(renderPush);
}
function testAvisos(btn) {
  btn.disabled = true;
  sendTest(S.store, S.hid).then(out => {
    if (out.sent) toast('Mandado. Te tiene que llegar en unos segundos.');
    else if (out.removed) toast('Este celular ya no está registrado. Tocá Desactivar y volvé a activar.');
    else if (!out.recipients) toast('Este celular todavía no quedó registrado. Probá de nuevo en unos segundos.');
    else toast(out.error || 'El servicio de notificaciones no lo aceptó. Probá de nuevo en un rato.');
  }, fail).then(() => { btn.disabled = false; });
}

function openAccount() { lastFocus = document.activeElement; paintAccount(); renderInvite(); renderPush(); acct.hidden = false; }
function closeAccount() { acct.hidden = true; if (lastFocus && lastFocus.focus) lastFocus.focus(); }

/* ---------- aviso para instalar en iPhone ---------- */
function installHint() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  let dismissed = false;
  try { dismissed = localStorage.getItem('cuaderno:install-dismissed') === '1'; } catch (e) { /* sin almacenamiento */ }
  $('#install').hidden = !(ios && !standalone && !dismissed);
}
$('#b-install-x').addEventListener('click', () => {
  $('#install').hidden = true;
  try { localStorage.setItem('cuaderno:install-dismissed', '1'); } catch (e) { /* sin almacenamiento */ }
});

/* ---------- pestañas y eventos de la interfaz ---------- */
const TABS = ['tareas', 'compras', 'agenda', 'cusi', 'recetas', 'noticias'];
function selectTab(t, focus) {
  S.tab = t;
  for (const id of TABS) {
    $('#p-' + id).hidden = id !== t;
    const b = $('#t-' + id);
    b.setAttribute('aria-selected', String(id === t));
    b.tabIndex = id === t ? 0 : -1;
  }
  $('#main').scrollTop = 0;
  paintCusiDot();
  if (focus) $('#t-' + t).focus();
}
$$('.tabs button').forEach(b => {
  b.addEventListener('click', () => selectTab(b.id.slice(2)));
  b.addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.indexOf(S.tab);
    selectTab(TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length], true);
  });
});
$('#f-tareas').addEventListener('submit', e => { e.preventDefault(); addItem('tareas', $('#i-tareas'), { assignee: $('#s-tareas').value || 'both' }); });
$('#f-compras').addEventListener('submit', e => { e.preventDefault(); addItem('compras', $('#i-compras')); });
$$('.seg button').forEach(b => b.addEventListener('click', () => {
  S.filter = b.dataset.f;
  $$('.seg button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  renderChecklist('tareas');
}));
$('#b-newev').addEventListener('click', () => openSheet(null));
$('#f-event').addEventListener('submit', saveEvent);
armButton($('#e-del'), '¿Borrar de verdad?', deleteEvent);
$$('#sheet [data-close]').forEach(el => el.addEventListener('click', closeSheet));
$$('#acct [data-close]').forEach(el => el.addEventListener('click', closeAccount));
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!sheet.hidden) closeSheet(); else if (!acct.hidden) closeAccount();
});
$$('.quick button').forEach(b => b.addEventListener('click', () => {
  $('#e-date').value = b.dataset.q === 'clear' ? '' : addDaysStr(Number(b.dataset.q));
  if (b.dataset.q === 'clear') $('#e-time').value = '';
}));
$('#f-cusi').addEventListener('submit', sendCusi);
$('#cusi-file').addEventListener('change', onPickPhoto);
$('#cusi-remove').addEventListener('click', () => { S.draft.photo = ''; paintDraft(); });
$$('#cusi-quick button').forEach(b => b.addEventListener('click', () => { const i = $('#i-cusi'); i.value = b.textContent; cusiError(''); i.focus(); }));
$('#b-noticias').addEventListener('click', () => { S.newsPage++; renderNews(); $('#main').scrollTop = 0; });
$('#b-acct').addEventListener('click', openAccount);
$('#ac-save').addEventListener('click', () => {
  const v = $('#ac-name').value.trim().slice(0, 40);
  if (!v) { toast('Escribí tu nombre.'); return; }
  S.name = v; paintAccount();
  S.store.setName(S.uid, S.hid, v).then(() => toast('Listo.'), fail);
});
armButton($('#ac-out'), '¿Cerrar sesión?', async () => {
  closeAccount();
  // Antes de salir, este celular deja de recibir los avisos de esta cuenta (con un tope de espera).
  const { store, hid, uid } = { store: S.store, hid: S.hid, uid: S.uid };
  await Promise.race([disablePush(store, hid, uid), new Promise(r => setTimeout(r, 3000))]);
  store.signOut().catch(fail);
});

/* ---------- ciclo de vida de la sesión ---------- */
function renderAll() {
  renderChecklist('tareas'); renderChecklist('compras'); renderAgenda(); renderCusi(); renderRecipes(); renderNews();
}
function stopApp() {
  S.unsubs.forEach(u => { try { u(); } catch (e) { /* ya cerrada */ } });
  S.unsubs = []; S.running = false; S.hid = null; S.uid = null;
  S.tasks = []; S.shop = []; S.events = []; S.members = []; S.partnerId = null; S.partnerName = 'Mi pareja';
  S.got = { tasks: false, shop: false, events: false, cusi: false }; S.listError = '';
  S.cusi = []; livePosts = []; S.reaped = new Set(); clearInterval(S.cusiTimer); S.cusiTimer = null; resetDraft();
  $('#app').hidden = true;
}
function onHousehold(hh) {
  if (!hh) { if (navigator.onLine) { S.listError = 'No encuentro el cuaderno compartido. Cerrá sesión y volvé a ingresar.'; updateStatus(); } return; }
  S.listError = ''; updateStatus();
  S.members = hh.members; S.code = hh.code;
  const other = hh.members.find(m => m.uid !== S.uid);
  S.partnerId = other ? other.uid : null;
  S.partnerName = (other && other.name) || 'Mi pareja';
  const me = hh.members.find(m => m.uid === S.uid);
  if (me && me.name) S.name = me.name;
  paintAccount(); buildAssignee(); renderChecklist('tareas'); renderCusi(); renderInvite();
  if (!acct.hidden) renderPush();
}
const onListError = e => { S.listError = e.message; updateStatus(); };

function startApp(sess) {
  stopApp();
  S.uid = sess.uid; S.hid = sess.hid; S.name = sess.name || ''; S.running = true; S.gateKey = '';
  $('#gate').hidden = true;
  $('#app').hidden = false;
  $('#today').textContent = longDay(new Date());
  paintAccount(); buildAssignee(); renderAll(); installHint(); updateStatus();
  S.unsubs.push(S.store.watchHousehold(S.hid, onHousehold));
  S.unsubs.push(S.store.watchList(S.hid, 'tasks', list => { S.got.tasks = true; S.tasks = list; renderChecklist('tareas'); }, onListError));
  S.unsubs.push(S.store.watchList(S.hid, 'shopping', list => { S.got.shop = true; S.shop = list; renderChecklist('compras'); }, onListError));
  S.unsubs.push(S.store.watchEvents(S.uid, list => { S.got.events = true; S.events = list; renderAgenda(); }, onListError));
  S.unsubs.push(S.store.watchList(S.hid, 'cusi', list => { S.got.cusi = true; S.cusi = list; renderCusi(); }, onListError));
  S.cusiTimer = setInterval(tickCusi, 30000);
  loadContent();
  syncPush(S.store, S.hid, S.uid);
  if (S.wantTab) { selectTab(S.wantTab); S.wantTab = ''; }
  if (S.justCreated) { S.justCreated = false; setTimeout(openAccount, 400); }
}

function gateOnce(key, fn) { if (S.gateKey === key) return; S.gateKey = key; fn(); }
function onSession(sess) {
  S.session = sess;
  if (!sess) { stopApp(); gateOnce('auth', () => showAuth($('#gate'), S.store)); return; }
  if (!sess.hid) {
    stopApp();
    gateOnce('setup:' + sess.uid + ':' + sess.name + ':' + (sess.error || ''), () => showSetup($('#gate'), S.store, sess, { onCreating: f => { S.justCreated = f; } }));
    return;
  }
  if (S.running && S.hid === sess.hid && S.uid === sess.uid) { S.name = sess.name || S.name; paintAccount(); return; }
  startApp(sess);
}

/* ---------- arranque ---------- */
$('#today').textContent = longDay(new Date());
// Si la app se abrió desde un aviso, viene la pestaña a mostrar (?tab=cusi, tareas o compras).
try {
  const u = new URL(location.href), t = u.searchParams.get('tab');
  if (TABS.includes(t)) S.wantTab = t;
  if (u.searchParams.has('tab')) { u.searchParams.delete('tab'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
} catch (e) { /* sin esa ayuda */ }
showLoading($('#gate'));
S.gateKey = 'loading';
S.store = openStore();
S.store.watchSession(onSession);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Sin modo sin conexión', e));
  // Con la app abierta, tocar un aviso muestra la pestaña correspondiente.
  navigator.serviceWorker.addEventListener('message', ev => {
    const d = ev.data;
    if (d && d.type === 'open-tab' && TABS.includes(d.tab) && S.running) selectTab(d.tab);
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const typing = document.activeElement && /^(input|textarea|select)$/i.test(document.activeElement.tagName);
    if (hadController && !reloaded && !typing) { reloaded = true; location.reload(); }
  });
}
