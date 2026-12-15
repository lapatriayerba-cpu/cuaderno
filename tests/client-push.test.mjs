// Pruebas de la parte de la app que manda los avisos (src/push.js), sin navegador:
// se simulan la ventana, el servidor de avisos y el reloj.
import test, { mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const listeners = {};
globalThis.window = globalThis;
globalThis.window.addEventListener = (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); };
globalThis.document = { hidden: false, addEventListener: (t, fn) => { (listeners['doc:' + t] = listeners['doc:' + t] || []).push(fn); } };
const { announceItems, announceCusi, describeItems, describeCusi } = await import('../src/push.js');

const realFetch = globalThis.fetch;
const fbStore = { mode: 'firebase', idToken: async () => 'token-de-prueba' };
const info = { hid: 'abcdefghjk', name: 'Pedro' };
let sent;
beforeEach(() => {
  sent = [];
  window.CUADERNO_CONFIG = { push: { workerUrl: 'https://avisos.example.workers.dev/', vapidPublicKey: 'clave' } };
  globalThis.fetch = async (url, init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return new Response('{"ok":true}', { status: 200 }); };
  mock.timers.enable({ apis: ['setTimeout'] });
});
afterEach(() => { mock.timers.reset(); globalThis.fetch = realFetch; document.hidden = false; });
const settle = () => new Promise(r => setImmediate(r));

test('los textos de los avisos', () => {
  assert.equal(describeItems('Pedro', 'task', ['Pagar la luz']), 'Pedro agregó una tarea: Pagar la luz');
  assert.equal(describeItems('Pedro', 'shop', ['leche']), 'Pedro agregó una compra: leche');
  assert.equal(describeItems('Pedro', 'shop', ['leche', 'pan']), 'Pedro agregó 2 compras: leche y pan');
  assert.equal(describeItems('Pedro', 'shop', ['leche', 'pan', 'sal', 'yerba']), 'Pedro agregó 4 compras: leche, pan y 2 más');
  assert.equal(describeItems('', 'task', ['x'.repeat(100)]), 'Tu pareja agregó una tarea: ' + 'x'.repeat(39) + '…');
  assert.equal(describeCusi('Ana', '', true), 'Ana dejó una foto');
  assert.equal(describeCusi('Ana', 'Buen día', true), 'Ana dejó una foto: Buen día');
  assert.equal(describeCusi('Ana', 'Buen día', false), 'Ana: Buen día');
});

test('Cusi avisa enseguida, con el ingreso en el pedido', async () => {
  announceCusi(fbStore, info, 'Te quiero', false);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://avisos.example.workers.dev/notify');
  assert.equal(sent[0].init.method, 'POST');
  assert.equal(sent[0].init.headers.Authorization, 'Bearer token-de-prueba');
  assert.deepEqual(sent[0].body, { hid: 'abcdefghjk', kind: 'cusi', body: 'Pedro: Te quiero' });
});

test('varias compras seguidas salen en un solo aviso', async () => {
  for (const t of ['leche', 'pan', 'sal']) { announceItems(fbStore, info, 'shop', t); mock.timers.tick(800); }
  await settle();
  assert.equal(sent.length, 0, 'todavía espera por si siguen llegando');
  mock.timers.tick(2500);
  await settle();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { hid: 'abcdefghjk', kind: 'shop', body: 'Pedro agregó 3 compras: leche, pan y 1 más' });
});

test('tareas y compras no se mezclan', async () => {
  announceItems(fbStore, info, 'task', 'Sacar turno');
  announceItems(fbStore, info, 'shop', 'leche');
  mock.timers.tick(2500);
  await settle();
  assert.deepEqual(sent.map(s => s.body.kind).sort(), ['shop', 'task']);
});

test('si se oculta la app, lo pendiente sale ya y sin perder el pedido', async () => {
  announceItems(fbStore, info, 'task', 'Llamar al plomero');
  document.hidden = true;
  listeners['doc:visibilitychange'].forEach(fn => fn());
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.keepalive, true);
  assert.equal(sent[0].body.body, 'Pedro agregó una tarea: Llamar al plomero');
  mock.timers.tick(5000);
  await settle();
  assert.equal(sent.length, 1, 'no se repite');
});

test('sin servidor configurado o en modo demo no se manda nada', async () => {
  announceCusi({ mode: 'demo', idToken: async () => 't' }, info, 'hola', false);
  window.CUADERNO_CONFIG = {};
  announceCusi(fbStore, info, 'hola', false);
  announceItems(fbStore, info, 'task', 'x');
  mock.timers.tick(5000);
  await settle();
  assert.equal(sent.length, 0);
});

test('si el servidor de avisos falla, la app no se entera', async () => {
  globalThis.fetch = async () => { throw new TypeError('sin red'); };
  assert.doesNotThrow(() => announceCusi(fbStore, info, 'hola', false));
  assert.doesNotThrow(() => announceCusi({ mode: 'firebase', idToken: async () => { throw new Error('sin sesión'); } }, info, 'hola', false));
  await settle();
});
