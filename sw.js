const VERSION = '1.1.0';
const scope = self.registration.scope;
const prefix = 'game-time:' + scope + ':';
const cacheName = prefix + VERSION;
const shell = [
  'index.html', 'styles.css', 'manifest.webmanifest',
  'src/admin.js', 'src/app.js', 'src/model.js', 'src/report.js',
  'src/storage.js', 'src/time.js', 'src/views.js',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/report-sc.woff2',
].map(path => new URL(path, scope).href);
const index = new URL('index.html', scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(shell.map(url => new Request(url, {cache: 'reload'})));
    // Let open tabs finish with their current app version before activating updates.
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  const key = request.mode === 'navigate' && (url.href === scope || url.href === index) ? index : url.href;
  if (!shell.includes(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(key)) ?? fetch(request);
  })());
});
