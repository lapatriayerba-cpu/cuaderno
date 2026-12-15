// Avisos al celular (notificaciones push).
//
// - Cada celular se registra con su permiso: la suscripción queda guardada en el cuaderno
//   (households/{hid}/push/{uid}_{huella}), donde solo la leen los dos integrantes.
// - Cuando uno deja algo en Cusi o agrega tareas o compras, la app le pide al servidor de avisos
//   (Cloudflare Worker, ver worker/avisos.js) que avise al celular del otro.
// - Todo esto funciona solo si public/config.js trae push.workerUrl y push.vapidPublicKey.
//   Si falta algo, la app sigue igual y no muestra nada de avisos.

const cfg = () => (window.CUADERNO_CONFIG && window.CUADERNO_CONFIG.push) || null;
const configured = store => { const c = cfg(); return !!(store && store.mode === 'firebase' && c && c.workerUrl && c.vapidPublicKey); };

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const capable = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const b64uToBytes = s => { const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(t + '='.repeat((4 - t.length % 4) % 4)), c => c.charCodeAt(0)); };
const sameBytes = (a, b) => !!a && a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === b[i]);
const syncKey = (uid, hid) => 'cuaderno:push-sync:' + uid + ':' + hid;
const remember = (k, v) => { try { if (v) localStorage.setItem(k, String(v)); else localStorage.removeItem(k); } catch (e) { /* sin almacenamiento */ } };
const recall = k => { try { return Number(localStorage.getItem(k)) || 0; } catch (e) { return 0; } };

async function registration() {
  return Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 4000))]);
}
async function currentSub() {
  const reg = await registration();
  return reg ? reg.pushManager.getSubscription() : null;
}
// Huella corta del celular: el mismo celular siempre cae en el mismo registro.
async function subId(uid, endpoint) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)));
  return uid + '_' + Array.from(d.slice(0, 6), b => b.toString(16).padStart(2, '0')).join('');
}

// Estado para mostrar en la cuenta: off (no hay servidor configurado), needs-install, unsupported, denied, ask, on.
export async function pushStatus(store) {
  if (!configured(store)) return 'off';
  if (isIOS() && !isStandalone()) return 'needs-install';
  if (!capable()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'ask';
  return (await currentSub()) ? 'on' : 'ask';
}

async function register(store, hid, uid) {
  const reg = await registration();
  if (!reg) throw new Error('No pude preparar los avisos. Cerrá y volvé a abrir la app.');
  const key = b64uToBytes(cfg().vapidPublicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameBytes(sub.options && sub.options.applicationServerKey, key)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) {
    try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); }
    catch (e) { throw new Error('No pude registrar este celular para los avisos. Probá de nuevo en un rato.'); }
  }
  await store.savePush(hid, await subId(uid, sub.endpoint), { uid, subJson: JSON.stringify(sub.toJSON()), updatedAt: Date.now() });
  remember(syncKey(uid, hid), Date.now());
}

// Se llama directo desde el toque del botón: el permiso solo se puede pedir así.
export async function enablePush(store, hid, uid) {
  if (!configured(store) || !capable()) throw new Error('Este celular no puede mostrar avisos.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm;
  await register(store, hid, uid);
  return 'granted';
}

// Al abrir la app: si ya diste el permiso, deja registrado este celular (sin preguntar nada).
export async function syncPush(store, hid, uid) {
  try {
    if (!configured(store) || !capable() || (isIOS() && !isStandalone()) || Notification.permission !== 'granted') return;
    const sub = await currentSub();
    if (sub && Date.now() - recall(syncKey(uid, hid)) < 12 * 3600e3) return;
    await register(store, hid, uid);
  } catch (e) { console.warn('Avisos', e); }
}

// Desactivar o cerrar sesión: este celular deja de recibir avisos de esa cuenta.
export async function disablePush(store, hid, uid) {
  try {
    if (!configured(store) || !capable()) return;
    const sub = await currentSub();
    if (sub) {
      await store.removePush(hid, await subId(uid, sub.endpoint)).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    remember(syncKey(uid, hid), 0);
  } catch (e) { console.warn('Avisos', e); }
}

/* ---------- mandar avisos ---------- */
async function post(store, payload, keepalive) {
  const token = await store.idToken();
  let res;
  try {
    res = await fetch(cfg().workerUrl.replace(/\/+$/, '') + '/notify', {
      method: 'POST', keepalive: !!keepalive,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(payload)
    });
  } catch (e) { throw new Error('No pude conectar con el servidor de avisos.'); }
  let out = null;
  try { out = await res.json(); } catch (e) { /* sin cuerpo */ }
  if (!res.ok) throw new Error((out && out.error) || 'El servidor de avisos no pudo con el pedido.');
  return out || {};
}
const quietly = (store, payload, keepalive) => { try { post(store, payload, keepalive).catch(e => console.warn('Aviso no enviado', e)); } catch (e) { /* nunca rompe la app */ } };

export const sendTest = (store, hid) => post(store, { hid, kind: 'test' });

const clip = (s, n) => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const nameOf = n => clip(n || 'Tu pareja', 30);

export function describeItems(name, kind, items) {
  const what = kind === 'task' ? ['una tarea', 'tareas'] : ['una compra', 'compras'];
  const list = items.map(t => clip(t, 40));
  const head = nameOf(name) + ' agregó ';
  if (list.length === 1) return head + what[0] + ': ' + list[0];
  if (list.length === 2) return head + '2 ' + what[1] + ': ' + list[0] + ' y ' + list[1];
  return head + list.length + ' ' + what[1] + ': ' + list[0] + ', ' + list[1] + ' y ' + (list.length - 2) + ' más';
}
export function describeCusi(name, text, hasPhoto) {
  const who = nameOf(name), t = clip(text || '', 100);
  if (hasPhoto) return who + ' dejó una foto' + (t ? ': ' + t : '');
  return who + ': ' + t;
}

// Tareas y compras: varias seguidas (por ejemplo "Sumar a compras") salen en un solo aviso.
const DEBOUNCE_MS = 2500;
const pending = {};
function flush(kind) {
  const p = pending[kind];
  if (!p || !p.items.length) return;
  clearTimeout(p.timer);
  const items = p.items; p.items = [];
  quietly(p.store, { hid: p.hid, kind, body: describeItems(p.name, kind, items) }, document.hidden);
}
export function announceItems(store, info, kind, texts) {
  try {
    if (!configured(store)) return;
    const list = (Array.isArray(texts) ? texts : [texts]).map(t => String(t || '').trim()).filter(Boolean);
    if (!list.length) return;
    const p = pending[kind] || (pending[kind] = { items: [] });
    p.items.push(...list); p.store = store; p.hid = info.hid; p.name = info.name;
    clearTimeout(p.timer);
    p.timer = setTimeout(() => flush(kind), DEBOUNCE_MS);
  } catch (e) { /* los avisos nunca rompen la app */ }
}
export function announceCusi(store, info, text, hasPhoto) {
  try {
    if (!configured(store)) return;
    quietly(store, { hid: info.hid, kind: 'cusi', body: describeCusi(info.name, text, hasPhoto) }, false);
  } catch (e) { /* los avisos nunca rompen la app */ }
}
const flushAll = () => Object.keys(pending).forEach(flush);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); });
window.addEventListener('pagehide', flushAll);
