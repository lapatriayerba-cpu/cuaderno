// Pruebas de lo que hace el service worker (public/sw.js) cuando llega un aviso o se toca.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = 'https://lapatriayerba-cpu.github.io/cuaderno/';
function loadSw(windows = []) {
  const src = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8').replace('%VERSION%', 'prueba').replace('%PRECACHE%', '[]');
  const handlers = {}, shown = [], opened = [];
  const self = {
    location: { href: ROOT + 'sw.js' },
    addEventListener: (t, fn) => { handlers[t] = fn; },
    registration: { showNotification: async (title, opts) => { shown.push({ title, opts }); } },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async u => { opened.push(u); } },
    skipWaiting() {}
  };
  vm.runInNewContext(src, { self, URL, Request, caches: {}, fetch: async () => { throw new Error('sin red'); }, setTimeout, Promise });
  const fire = async (type, ev) => { const jobs = []; handlers[type]({ ...ev, waitUntil: p => jobs.push(p) }); await Promise.all(jobs); };
  return { fire, shown, opened };
}
const pushEvent = data => ({ data: data === undefined ? null : { json: () => JSON.parse(data), text: () => String(data) } });

test('un aviso con datos muestra título, texto, ícono y la pestaña a abrir', async () => {
  const sw = loadSw();
  await sw.fire('push', pushEvent(JSON.stringify({ title: 'Cusi', body: 'Ana dejó una foto', tab: 'cusi' })));
  assert.equal(sw.shown.length, 1);
  assert.equal(sw.shown[0].title, 'Cusi');
  assert.equal(sw.shown[0].opts.body, 'Ana dejó una foto');
  assert.equal(sw.shown[0].opts.icon, ROOT + 'icons/icon-192.png');
  assert.deepEqual({ ...sw.shown[0].opts.data }, { tab: 'cusi' });
});

test('siempre se muestra algo, aunque el aviso venga vacío, roto o con datos raros', async () => {
  for (const data of [undefined, 'esto no es json', JSON.stringify({ title: 5, body: { x: 1 }, tab: '<script>' }), JSON.stringify({ body: 'x'.repeat(900), title: 'T'.repeat(300) })]) {
    const sw = loadSw();
    await sw.fire('push', pushEvent(data));
    assert.equal(sw.shown.length, 1, String(data).slice(0, 30));
    assert.equal(typeof sw.shown[0].title, 'string');
    assert.ok(sw.shown[0].title.length > 0 && sw.shown[0].title.length <= 60);
    assert.ok(sw.shown[0].opts.body.length <= 200);
    assert.equal(sw.shown[0].opts.data.tab, '');
  }
});

test('tocar el aviso con la app abierta: la trae al frente y le dice qué pestaña mostrar', async () => {
  const calls = [];
  const win = { url: ROOT + '?x=1', focus: async () => { calls.push('focus'); }, postMessage: m => calls.push(m) };
  const other = { url: 'https://otro.example/', focus: async () => { calls.push('MAL'); }, postMessage: () => calls.push('MAL') };
  const sw = loadSw([other, win]);
  let closed = false;
  await sw.fire('notificationclick', { notification: { close: () => { closed = true; }, data: { tab: 'tareas' } } });
  assert.ok(closed);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), ['focus', { type: 'open-tab', tab: 'tareas' }]);
  assert.equal(sw.opened.length, 0);
});

test('tocar el aviso con la app cerrada: la abre en la pestaña correspondiente', async () => {
  const sw = loadSw([]);
  await sw.fire('notificationclick', { notification: { close() {}, data: { tab: 'compras' } } });
  assert.deepEqual(sw.opened, [ROOT + '?tab=compras']);
  const sw2 = loadSw([]);
  await sw2.fire('notificationclick', { notification: { close() {}, data: {} } });
  assert.deepEqual(sw2.opened, [ROOT]);
});
