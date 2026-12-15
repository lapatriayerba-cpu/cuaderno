// Modo sin conexión. Esta plantilla la completa build.mjs (versión y lista de archivos).
const VERSION = '%VERSION%';
const CACHE = 'cuaderno-' + VERSION;
const PRECACHE = %PRECACHE%;
const ROOT = new URL('./', self.location.href).href;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE.map(p => new Request(p, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('cuaderno-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Primero la red (con límite de tiempo) y, si no hay, lo guardado.
async function networkFirst(req, key) {
  const cache = await caches.open(CACHE);
  const saved = () => cache.match(key, { ignoreSearch: true });
  const net = fetch(req, { cache: 'no-cache' });
  net.catch(() => {});
  try {
    const res = await Promise.race([net, new Promise(r => setTimeout(() => r(null), 4000))]);
    if (res) {
      if (res.ok) cache.put(key, res.clone());
      return res;
    }
    return (await saved()) || await net;
  } catch (err) {
    const hit = await saved();
    if (hit) return hit;
    throw err;
  }
}

// Primero lo guardado (archivos con nombre único, tipografías, íconos).
async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firebase y demás van directo a la red
  const isPage = req.mode === 'navigate';
  const live = isPage || /\/(config\.js|sw\.js|manifest\.webmanifest)$/.test(url.pathname) || url.pathname.includes('/data/');
  if (!live) { e.respondWith(cacheFirst(req)); return; }
  e.respondWith(networkFirst(req, isPage ? new Request(ROOT) : req));
});

// Avisos (notificaciones push). Siempre se muestra algo: iPhone y Safari lo exigen en cada aviso.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const title = typeof d.title === 'string' && d.title ? d.title.slice(0, 60) : 'Cuaderno de a dos';
  const body = typeof d.body === 'string' ? d.body.slice(0, 200) : '';
  const tab = ['cusi', 'tareas', 'compras'].includes(d.tab) ? d.tab : '';
  e.waitUntil(self.registration.showNotification(title, { body, icon: ROOT + 'icons/icon-192.png', data: { tab } }));
});

// Tocar el aviso abre la app (o la trae al frente) en la pestaña que corresponde.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const tab = (e.notification.data && e.notification.data.tab) || '';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = wins.find(c => c.url.startsWith(ROOT));
    if (open) {
      try { await open.focus(); } catch (err) { /* sin foco */ }
      open.postMessage({ type: 'open-tab', tab });
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(ROOT + (tab ? '?tab=' + tab : ''));
  })());
});
