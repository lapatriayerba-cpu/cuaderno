// Pruebas del servidor de avisos (worker/avisos.js). Corren en Node con la misma API de cifrado (WebCrypto)
// que usa Cloudflare, sin red: Firestore y los servicios de notificaciones son simulados.
// El descifrado de las pruebas usa node:crypto, una implementación distinta a la del servidor.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto, { webcrypto } from 'node:crypto';
import fs from 'node:fs/promises';

const SRC = await fs.readFile(new URL('../worker/avisos.js', import.meta.url), 'utf8');
// Se agrega un export solo en esta copia para poder probar el cifrado por separado; el archivo real no cambia.
const mod = await import('data:text/javascript;base64,' + Buffer.from(SRC + '\nexport { encryptPayload };\n').toString('base64'));
const worker = mod.default, { encryptPayload } = mod;

const ORIGIN = 'https://lapatriayerba-cpu.github.io';
const HID = 'abcdefghjk';
const b64u = b => Buffer.from(b).toString('base64url');
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// Claves de avisos de mentira, solo para estas pruebas.
function makeVapid() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const j = privateKey.export({ format: 'jwk' });
  return { d: j.d, pub: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')])) };
}
const VAPID = makeVapid();
const ENV = { VAPID_PRIVATE_KEY: VAPID.d, VAPID_PUBLIC_KEY: VAPID.pub };

// Un "celular" que recibe avisos: tiene sus claves y sabe descifrar.
function makeReceiver(endpoint) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const rx = { ecdh, pub: ecdh.getPublicKey(), auth: crypto.randomBytes(16), endpoint };
  rx.sub = { endpoint, keys: { p256dh: b64u(rx.pub), auth: b64u(rx.auth) } };
  return rx;
}
function decrypt(body, rx) {
  body = Buffer.from(body);
  const salt = body.subarray(0, 16), rs = body.readUInt32BE(16), idlen = body[20];
  const asPub = body.subarray(21, 21 + idlen), cipher = body.subarray(21 + idlen);
  const shared = rx.ecdh.computeSecret(asPub);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, rx.auth, Buffer.concat([Buffer.from('WebPush: info\0'), rx.pub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  let end = plain.length; while (end > 0 && plain[end - 1] === 0) end--;
  assert.equal(plain[end - 1], 2, 'el último bloque termina con 0x02');
  return { text: plain.subarray(0, end - 1).toString('utf8'), rs, idlen, asPub };
}

/* ---------- el cifrado ---------- */
test('cifrado: reproduce el ejemplo oficial del estándar (RFC 8291, apéndice A)', async () => {
  const AS_PRIVATE = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
  const AS_PUBLIC = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const UA_PUBLIC = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
  const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg', SALT = 'DGv6ra1nlYgDCS1FRnbzlw';
  const EXPECTED = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' + 'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' + 'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';
  const raw = Buffer.from(AS_PUBLIC, 'base64url');
  const ec = { name: 'ECDH', namedCurve: 'P-256' };
  const eph = {
    privateKey: await webcrypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: AS_PRIVATE, x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)), ext: true }, ec, true, ['deriveBits']),
    publicKey: await webcrypto.subtle.importKey('raw', raw, ec, true, [])
  };
  const body = await encryptPayload({ p256dh: UA_PUBLIC, auth: AUTH }, Buffer.from('When I grow up, I want to be a watermelon'), { eph, salt: Buffer.from(SALT, 'base64url') });
  assert.equal(b64u(body), EXPECTED);
});

test('cifrado: el celular puede descifrar lo que manda el servidor (texto con tildes y emojis)', async () => {
  const rx = makeReceiver('https://web.push.apple.com/x');
  for (const text of ['hola', 'Pedro dejó una foto en Cusi 💙', 'x'.repeat(1500)]) {
    const body = await encryptPayload(rx.sub.keys, Buffer.from(text));
    const out = decrypt(body, rx);
    assert.equal(out.text, text);
    assert.equal(out.rs, 4096);
    assert.equal(out.idlen, 65);
  }
});

test('cifrado: cada aviso usa sal y clave nuevas, y rechaza claves inválidas o avisos enormes', async () => {
  const rx = makeReceiver('https://web.push.apple.com/x');
  const a = await encryptPayload(rx.sub.keys, Buffer.from('igual')), b = await encryptPayload(rx.sub.keys, Buffer.from('igual'));
  assert.notEqual(b64u(a), b64u(b));
  await assert.rejects(encryptPayload({ p256dh: 'AAAA', auth: rx.sub.keys.auth }, Buffer.from('x')), /inválidas/);
  await assert.rejects(encryptPayload(rx.sub.keys, Buffer.alloc(5000)), /largo/);
});

/* ---------- el servidor ---------- */
const tokenFor = (uid, over = {}) => {
  const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  return enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({ aud: 'cuaderno-de-a-dos', user_id: uid, sub: uid, exp: Math.floor(Date.now() / 1000) + 3600, ...over }) + '.firma';
};
const PEDRO = 'pedroUid1234567890abcdefgh', ANA = 'anaUid12345678901234567890';
const call = (path, { method = 'POST', body, token, origin = ORIGIN, raw } = {}) => worker.fetch(new Request('https://avisos.test' + path, {
  method,
  headers: { ...(origin ? { Origin: origin } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json' },
  body: method === 'GET' || method === 'OPTIONS' ? undefined : (raw !== undefined ? raw : JSON.stringify(body))
}), ENV);

// Simula Firestore (lista de celulares) y los servicios de notificaciones.
function world({ devices = [], listStatus = 200, pushStatus = {} }) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url); calls.push({ url, init });
    if (url.startsWith('https://firestore.googleapis.com/')) {
      if (init.method === 'DELETE') return new Response('{}', { status: 200 });
      if (listStatus !== 200) return new Response('{}', { status: listStatus });
      return Response.json({ documents: devices.map(d => ({
        name: 'projects/cuaderno-de-a-dos/databases/(default)/documents/households/' + HID + '/push/' + d.id,
        fields: { uid: { stringValue: d.uid }, subJson: { stringValue: JSON.stringify(d.rx.sub) }, updatedAt: { integerValue: '1' } }
      })) });
    }
    return new Response(null, { status: pushStatus[url] || 201 });
  };
  return calls;
}
const pushCalls = calls => calls.filter(c => !c.url.startsWith('https://firestore.googleapis.com/'));
const dev = (uid, endpoint, suffix) => ({ id: uid + '_' + suffix, uid, rx: makeReceiver(endpoint) });

test('avisa solo al celular del otro, con el texto cifrado y la identificación del servidor', async () => {
  const mine = dev(PEDRO, 'https://web.push.apple.com/pedro', '0123456789ab');
  const hers = dev(ANA, 'https://web.push.apple.com/ana', 'ba9876543210');
  const calls = world({ devices: [mine, hers] });
  const res = await call('/notify', { token: tokenFor(PEDRO), body: { hid: HID, kind: 'cusi', body: 'Pedro dejó una foto 💙' } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, recipients: 1, sent: 1, failed: 0, removed: 0 });
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);

  const sent = pushCalls(calls);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://web.push.apple.com/ana');
  const h = sent[0].init.headers;
  assert.equal(h['Content-Encoding'], 'aes128gcm');
  assert.ok(Number(h.TTL) > 0);
  assert.deepEqual(JSON.parse(decrypt(sent[0].init.body, hers.rx).text), { title: 'Cusi', body: 'Pedro dejó una foto 💙', tab: 'cusi' });

  // la lista se pidió con el ingreso de quien llama (así valen las reglas de Firestore)
  const list = calls.find(c => c.url.includes('/households/' + HID + '/push'));
  assert.equal(list.init.headers.Authorization, 'Bearer ' + tokenFor(PEDRO));

  // la identificación VAPID: firma válida con la clave pública, destino correcto y vencimiento corto
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h.Authorization);
  assert.ok(m, 'formato de Authorization');
  assert.equal(m[4], VAPID.pub);
  const head = JSON.parse(Buffer.from(m[1], 'base64url')), claims = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.deepEqual(head, { typ: 'JWT', alg: 'ES256' });
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.match(claims.sub, /^https:\/\//);
  const left = claims.exp - Date.now() / 1000;
  assert.ok(left > 3600 && left <= 12 * 3600 + 5, 'vence en menos de 24 horas');
  const pubKey = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(Buffer.from(VAPID.pub, 'base64url').subarray(1, 33)), y: b64u(Buffer.from(VAPID.pub, 'base64url').subarray(33)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key: pubKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')), 'firma ES256 válida');
});

test('cada tipo de aviso lleva su título y abre su pestaña', async () => {
  const hers = dev(ANA, 'https://fcm.googleapis.com/fcm/send/ana', 'ba9876543210');
  for (const [kind, title, tab] of [['task', 'Tareas', 'tareas'], ['shop', 'Compras', 'compras'], ['cusi', 'Cusi', 'cusi']]) {
    const calls = world({ devices: [hers] });
    const res = await call('/notify', { token: tokenFor(PEDRO), body: { hid: HID, kind, body: 'algo' } });
    assert.equal((await res.json()).sent, 1);
    assert.deepEqual(JSON.parse(decrypt(pushCalls(calls)[0].init.body, hers.rx).text), { title, body: 'algo', tab });
  }
});

test('el aviso de prueba llega solo a los celulares de quien lo pide', async () => {
  const mine = dev(PEDRO, 'https://web.push.apple.com/pedro', '0123456789ab');
  const hers = dev(ANA, 'https://web.push.apple.com/ana', 'ba9876543210');
  const calls = world({ devices: [mine, hers] });
  const res = await call('/notify', { token: tokenFor(PEDRO), body: { hid: HID, kind: 'test' } });
  assert.equal((await res.json()).sent, 1);
  const sent = pushCalls(calls);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://web.push.apple.com/pedro');
  assert.match(JSON.parse(decrypt(sent[0].init.body, mine.rx).text).body, /funcionan/);
});

test('si el celular ya no existe (410), se borra su registro con el ingreso de quien llama', async () => {
  const hers = dev(ANA, 'https://web.push.apple.com/ana', 'ba9876543210');
  const calls = world({ devices: [hers], pushStatus: { 'https://web.push.apple.com/ana': 410 } });
  const res = await call('/notify', { token: tokenFor(PEDRO), body: { hid: HID, kind: 'task', body: 'x' } });
  assert.deepEqual(await res.json(), { ok: true, recipients: 1, sent: 0, failed: 0, removed: 1 });
  const del = calls.find(c => c.init.method === 'DELETE');
  assert.ok(del.url.endsWith('/households/' + HID + '/push/' + hers.id));
  assert.equal(del.init.headers.Authorization, 'Bearer ' + tokenFor(PEDRO));
});

test('un error del servicio de notificaciones cuenta como fallo y no borra nada', async () => {
  const hers = dev(ANA, 'https://web.push.apple.com/ana', 'ba9876543210');
  const calls = world({ devices: [hers], pushStatus: { 'https://web.push.apple.com/ana': 503 } });
  const res = await call('/notify', { token: tokenFor(PEDRO), body: { hid: HID, kind: 'task', body: 'x' } });
  assert.deepEqual(await res.json(), { ok: true, recipients: 1, sent: 0, failed: 1, removed: 0 });
  assert.equal(calls.filter(c => c.init.method === 'DELETE').length, 0);
});

test('quien no es del cuaderno (Firestore dice 403) no manda nada', async () => {
  const hers = dev(ANA, 'https://web.push.apple.com/ana', 'ba9876543210');
  const calls = world({ devices: [hers], listStatus: 403 });
  const res = await call('/notify', { token: tokenFor('intruso123456789012345'), body: { hid: HID, kind: 'cusi', body: 'hola' } });
  assert.equal(res.status, 403);
  assert.equal(pushCalls(calls).length, 0);
});

test('un error de Firestore da 502 y no manda nada', async () => {
  const calls = world({ devices: [], listStatus: 500 });
  const res = await call('/notify', { token: tokenFor(PEDRO), body: { hid: HID, kind: 'cusi', body: 'hola' } });
  assert.equal(res.status, 502);
  assert.equal(pushCalls(calls).length, 0);
});

test('rechaza pedidos sin ingreso, con ingreso vencido o de otro proyecto, y datos inválidos', async () => {
  const calls = world({ devices: [] });
  const good = { hid: HID, kind: 'cusi', body: 'x' };
  assert.equal((await call('/notify', { body: good })).status, 401);
  assert.equal((await call('/notify', { token: 'cualquiera', body: good })).status, 401);
  assert.equal((await call('/notify', { token: tokenFor(PEDRO, { exp: 1000 }), body: good })).status, 401);
  assert.equal((await call('/notify', { token: tokenFor(PEDRO, { aud: 'otro-proyecto' }), body: good })).status, 401);
  assert.equal((await call('/notify', { token: tokenFor(PEDRO), body: { ...good, hid: 'corto' } })).status, 400);
  assert.equal((await call('/notify', { token: tokenFor(PEDRO), body: { ...good, hid: '../users/' + PEDRO } })).status, 400);
  assert.equal((await call('/notify', { token: tokenFor(PEDRO), body: { ...good, kind: 'otro' } })).status, 400);
  assert.equal((await call('/notify', { token: tokenFor(PEDRO), raw: 'no es json' })).status, 400);
  assert.equal((await call('/notify', { token: tokenFor(PEDRO), raw: JSON.stringify({ ...good, body: 'x'.repeat(5000) }) })).status, 400);
  assert.equal(calls.length, 0, 'nada de eso llegó a Firestore');
});

test('solo acepta a la app: otro origen no pasa y la verificación previa (CORS) responde bien', async () => {
  const calls = world({ devices: [] });
  const bad = await call('/notify', { token: tokenFor(PEDRO), origin: 'https://sitio-malo.example', body: { hid: HID, kind: 'cusi', body: 'x' } });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
  assert.equal(calls.length, 0);
  const pre = await call('/notify', { method: 'OPTIONS' });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  assert.equal((await call('/notify', { method: 'OPTIONS', origin: 'https://sitio-malo.example' })).status, 403);
});

test('solo manda a direcciones de los servicios de notificaciones conocidos', async () => {
  const evil = dev(ANA, 'https://169.254.169.254/latest', 'ba9876543210');
  const evil2 = dev(ANA, 'http://web.push.apple.com/ana', 'ba9876543211');
  const evil3 = dev(ANA, 'https://web.push.apple.com.malo.example/ana', 'ba9876543212');
  const calls = world({ devices: [evil, evil2, evil3] });
  const res = await call('/notify', { token: tokenFor(PEDRO), body: { hid: HID, kind: 'cusi', body: 'x' } });
  assert.deepEqual(await res.json(), { ok: true, recipients: 0, sent: 0, failed: 0, removed: 0 });
  assert.equal(pushCalls(calls).length, 0);
});

test('sin la clave secreta no manda y lo dice', async () => {
  const hers = dev(ANA, 'https://web.push.apple.com/ana', 'ba9876543210');
  world({ devices: [hers] });
  const res = await worker.fetch(new Request('https://avisos.test/notify', { method: 'POST', headers: { Origin: ORIGIN, Authorization: 'Bearer ' + tokenFor(PEDRO) }, body: JSON.stringify({ hid: HID, kind: 'cusi', body: 'x' }) }), { VAPID_PUBLIC_KEY: VAPID.pub });
  const out = await res.json();
  assert.equal(out.sent, 0);
  assert.match(out.error, /VAPID_PRIVATE_KEY/);
});

test('el texto se limpia y se recorta', async () => {
  const hers = dev(ANA, 'https://web.push.apple.com/ana', 'ba9876543210');
  const calls = world({ devices: [hers] });
  await call('/notify', { token: tokenFor(PEDRO), body: { hid: HID, kind: 'task', title: 'T'.repeat(200), body: 'línea 1\n\n\tlínea 2 ' + 'x'.repeat(500) } });
  const p = JSON.parse(decrypt(pushCalls(calls)[0].init.body, hers.rx).text);
  assert.equal(p.title.length, 50);
  assert.ok(p.body.length <= 180);
  assert.ok(!/[\n\t]/.test(p.body));
});

test('/selftest: verifica el cifrado y que la clave secreta corresponda a la pública', async () => {
  const ok = await (await worker.fetch(new Request('https://avisos.test/selftest'), ENV)).json();
  assert.equal(ok.ok, true); assert.equal(ok.cifrado, 'ok'); assert.equal(ok.clave, 'ok');
  const none = await (await worker.fetch(new Request('https://avisos.test/selftest'), { VAPID_PUBLIC_KEY: VAPID.pub })).json();
  assert.equal(none.ok, false); assert.match(none.clave, /falta/);
  const other = makeVapid();
  const wrong = await (await worker.fetch(new Request('https://avisos.test/selftest'), { VAPID_PRIVATE_KEY: other.d, VAPID_PUBLIC_KEY: VAPID.pub })).json();
  assert.equal(wrong.ok, false); assert.match(wrong.clave, /VAPID_PRIVATE_KEY.*no corresponde/);
  const junk = await (await worker.fetch(new Request('https://avisos.test/selftest'), { VAPID_PRIVATE_KEY: 'basura', VAPID_PUBLIC_KEY: VAPID.pub })).json();
  assert.equal(junk.ok, false); assert.match(junk.clave, /mal pegada/);
});

test('otras rutas: página de estado y 404', async () => {
  assert.equal((await worker.fetch(new Request('https://avisos.test/'), ENV)).status, 200);
  assert.equal((await worker.fetch(new Request('https://avisos.test/otra'), ENV)).status, 404);
  assert.equal((await worker.fetch(new Request('https://avisos.test/notify'), ENV)).status, 404);
});
