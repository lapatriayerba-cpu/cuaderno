// Cuaderno de a dos: servidor de avisos (Cloudflare Worker, plan gratis).
//
// Qué hace: cuando uno de los dos deja algo en Cusi o agrega una tarea o una compra, la app le
// pide a este servidor que le mande una notificación al celular del otro (Web Push).
//
// Cómo se protege:
//  - Solo contesta a la app (origen https://lapatriayerba-cpu.github.io).
//  - Pide el ingreso de Firebase de quien llama y consulta la lista de celulares registrados
//    con ESE ingreso: las reglas de Firestore dejan leerla solo a los dos integrantes del cuaderno.
//  - Solo manda a direcciones de los servicios de notificaciones de Apple, Google, Mozilla y Microsoft.
//
// Única variable secreta: VAPID_PRIVATE_KEY (la clave privada de los avisos). Se carga en Cloudflare,
// en Settings > Variables and Secrets, como "Secret". Todo lo demás de este archivo es público.

const CFG = {
  project: 'cuaderno-de-a-dos',
  origin: 'https://lapatriayerba-cpu.github.io',
  site: 'https://lapatriayerba-cpu.github.io/cuaderno/',
  // Clave pública de los avisos (la misma va en public/config.js). Se puede cambiar con la variable VAPID_PUBLIC_KEY.
  vapidPublic: 'BLay7tvXTayj2VcHxA_l4Vq6Rg24Zp4Avq2vVHLc127rYe7TfRwoP3BW5oCp5CiwuUdJZZ2kv293NlnBYvhBuaY'
};

const PUSH_HOSTS = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com'];
const okHost = host => PUSH_HOSTS.some(h => host === h || host.endsWith('.' + h));
const KINDS = { cusi: { title: 'Cusi', tab: 'cusi' }, task: { title: 'Tareas', tab: 'tareas' }, shop: { title: 'Compras', tab: 'compras' }, test: { title: 'Cuaderno de a dos', tab: '' } };
const HID = /^[a-hjkmnpqrstuvwxyz2-9]{10}$/;
const SUBID = /^[A-Za-z0-9]{6,64}_[0-9a-f]{12}$/;
const enc = new TextEncoder();

/* ---------- utilidades ---------- */
const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => { const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(t + '='.repeat((4 - t.length % 4) % 4)), c => c.charCodeAt(0)); };
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

/* ---------- cifrado del aviso (RFC 8291, aes128gcm) ---------- */
async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

// sub = { p256dh, auth } (base64url, como los entrega el navegador). "fixed" solo se usa en las pruebas.
async function encryptPayload(sub, plain, fixed) {
  const uaPublic = unb64u(sub.p256dh), authSecret = unb64u(sub.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length < 16) throw new Error('Claves del celular inválidas');
  const eph = (fixed && fixed.eph) || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const salt = (fixed && fixed.salt) || crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const record = concat(plain, Uint8Array.of(2)); // 0x02 marca el último (y único) bloque
  if (record.length > 4096 - 16) throw new Error('El aviso es demasiado largo');
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, record));
  const header = concat(salt, Uint8Array.of(0, 0, 0x10, 0), Uint8Array.of(asPublic.length), asPublic); // rs = 4096
  return concat(header, cipher);
}

/* ---------- identificación del servidor (VAPID, RFC 8292) ---------- */
let signKey = { id: '', key: null };
const jwts = new Map();
const publicKeyOf = env => (env && env.VAPID_PUBLIC_KEY) || CFG.vapidPublic;

async function importSigningKey(env) {
  const pub = unb64u(publicKeyOf(env));
  if (!env || !env.VAPID_PRIVATE_KEY) throw new Error('Falta la variable secreta VAPID_PRIVATE_KEY');
  try {
    return await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: String(env.VAPID_PRIVATE_KEY).trim(), x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  } catch (e) { throw new Error('La clave secreta VAPID_PRIVATE_KEY está mal pegada o no corresponde a la clave pública de la app'); }
}

async function vapidHeader(endpoint, env, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const id = String(env && env.VAPID_PRIVATE_KEY) + publicKeyOf(env);
  let hit = jwts.get(aud);
  if (!hit || hit.exp * 1000 - now < 3600e3 || hit.id !== id) {
    if (signKey.id !== id) signKey = { id, key: importSigningKey(env) };
    let key;
    try { key = await signKey.key; } catch (e) { signKey = { id: '', key: null }; throw e; }
    const exp = Math.floor(now / 1000) + 12 * 3600;
    const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const body = b64u(enc.encode(JSON.stringify({ aud, exp, sub: CFG.site })));
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body)));
    hit = { jwt: head + '.' + body + '.' + b64u(sig), exp, id };
    jwts.set(aud, hit);
  }
  return 'vapid t=' + hit.jwt + ', k=' + publicKeyOf(env);
}

/* ---------- Firestore (con el ingreso de quien llama, para que valgan las reglas) ---------- */
const docsUrl = path => 'https://firestore.googleapis.com/v1/projects/' + CFG.project + '/databases/(default)/documents/' + path;

function readToken(request) {
  const m = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.headers.get('Authorization') || '');
  if (!m) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64u(m[1].split('.')[1])));
    const uid = p.user_id || p.sub;
    if (p.aud !== CFG.project || typeof uid !== 'string' || !/^[A-Za-z0-9]{6,64}$/.test(uid) || !(p.exp * 1000 > Date.now())) return null;
    return { token: m[1], uid };
  } catch (e) { return null; }
}

async function listSubs(hid, token) {
  const res = await fetch(docsUrl('households/' + hid + '/push?pageSize=20'), { headers: { Authorization: 'Bearer ' + token } });
  if (res.status === 401 || res.status === 403) return { denied: true, subs: [] };
  if (!res.ok) throw new Error('Firestore respondió ' + res.status);
  const data = await res.json();
  const subs = [];
  for (const d of data.documents || []) {
    const f = d.fields || {};
    const id = String(d.name || '').split('/').pop();
    try {
      const sub = JSON.parse(f.subJson && f.subJson.stringValue);
      const keys = sub && sub.keys;
      const url = new URL(sub.endpoint);
      if (url.protocol !== 'https:' || !okHost(url.hostname)) continue;
      if (!SUBID.test(id) || !keys || !keys.p256dh || !keys.auth) continue;
      subs.push({ id, uid: f.uid && f.uid.stringValue, endpoint: sub.endpoint, keys });
    } catch (e) { /* registro dañado: se ignora */ }
  }
  return { denied: false, subs };
}

/* ---------- /notify ---------- */
function reply(status, obj, cors) {
  return new Response(obj == null ? null : JSON.stringify(obj), { status, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors) });
}

async function sendOne(sub, bytes, ttl, env) {
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidHeader(sub.endpoint, env), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl) },
    body: await encryptPayload(sub.keys, bytes)
  });
  return res.status;
}

async function notify(request, env, cors) {
  const auth = readToken(request);
  if (!auth) return reply(401, { error: 'Falta ingresar.' }, cors);
  let input;
  try { const raw = await request.text(); if (raw.length > 4000) throw new Error('grande'); input = JSON.parse(raw); } catch (e) { return reply(400, { error: 'Pedido inválido.' }, cors); }
  const kind = KINDS[input && input.kind];
  if (!kind || typeof input.hid !== 'string' || !HID.test(input.hid)) return reply(400, { error: 'Pedido inválido.' }, cors);

  const { denied, subs } = await listSubs(input.hid, auth.token);
  if (denied) return reply(403, { error: 'No sos parte de ese cuaderno.' }, cors);

  const test = input.kind === 'test';
  const targets = subs.filter(s => (test ? s.uid === auth.uid : s.uid !== auth.uid)).slice(0, 4);
  const payload = JSON.stringify({
    title: clean(input.title, 50) || kind.title,
    body: clean(input.body, 180) || (test ? 'Los avisos funcionan en este celular.' : 'Hay algo nuevo en el cuaderno.'),
    tab: kind.tab
  });
  const bytes = enc.encode(payload);
  const out = { ok: true, recipients: targets.length, sent: 0, failed: 0, removed: 0 };
  await Promise.all(targets.map(async s => {
    try {
      const status = await sendOne(s, bytes, test ? 120 : 4 * 3600, env);
      if (status >= 200 && status < 300) out.sent++;
      else if (status === 404 || status === 410) {
        out.removed++;
        await fetch(docsUrl('households/' + input.hid + '/push/' + s.id), { method: 'DELETE', headers: { Authorization: 'Bearer ' + auth.token } }).catch(() => {});
      } else out.failed++;
    } catch (e) { out.failed++; if (/VAPID_PRIVATE_KEY/.test(String(e.message))) out.error = e.message; }
  }));
  return reply(200, out, cors);
}

/* ---------- /selftest: comprueba el cifrado y la clave secreta sin mandar nada ---------- */
async function selftest(env) {
  const t0 = Date.now(), out = { ok: false };
  try {
    const rx = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const rxPub = new Uint8Array(await crypto.subtle.exportKey('raw', rx.publicKey));
    const plain = enc.encode('prueba ✓');
    const body = await encryptPayload({ p256dh: b64u(rxPub), auth: b64u(auth) }, plain);
    // lo descifra como lo haría el celular
    const salt = body.slice(0, 16), asPublic = body.slice(21, 86), cipher = body.slice(86);
    const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, rx.privateKey, 256));
    const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), rxPub, asPublic), 32);
    const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
    const back = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, cipher));
    out.cifrado = new TextDecoder().decode(back.slice(0, back.length - 1)) === 'prueba ✓' ? 'ok' : 'mal';
  } catch (e) { out.cifrado = 'error: ' + e.message; }
  try {
    if (!env || !env.VAPID_PRIVATE_KEY) out.clave = 'falta la variable VAPID_PRIVATE_KEY';
    else {
      const h = await vapidHeader('https://web.push.apple.com/selftest', env);
      const jwt = /t=([\w.-]+),/.exec(h)[1].split('.');
      const pub = unb64u(publicKeyOf(env));
      const vk = await crypto.subtle.importKey('raw', pub, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      const good = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vk, unb64u(jwt[2]), enc.encode(jwt[0] + '.' + jwt[1]));
      out.clave = good ? 'ok' : 'no coincide con la clave pública de la app';
    }
  } catch (e) { out.clave = 'error: ' + e.message; }
  out.ok = out.cifrado === 'ok' && out.clave === 'ok';
  out.ms = Date.now() - t0;
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const cors = origin === CFG.origin
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' }
      : { Vary: 'Origin' };
    if (request.method === 'OPTIONS') return new Response(null, { status: origin === CFG.origin ? 204 : 403, headers: cors });
    if (url.pathname === '/selftest' && request.method === 'GET') return reply(200, await selftest(env), cors);
    if (url.pathname === '/notify' && request.method === 'POST') {
      if (origin && origin !== CFG.origin) return reply(403, { error: 'Origen no permitido.' }, cors);
      try { return await notify(request, env, cors); } catch (e) { return reply(502, { error: 'No pude mandar el aviso.' }, cors); }
    }
    if (url.pathname === '/' && request.method === 'GET') return new Response('Cuaderno de a dos: servidor de avisos. Todo en orden.', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    return reply(404, { error: 'No existe.' }, cors);
  }
};
