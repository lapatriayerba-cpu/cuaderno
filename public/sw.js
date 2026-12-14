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
