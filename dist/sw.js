const CACHE = 'campus-club-shell-53e8b45c3d1dc437';
const SHELL = ["/offline.html","/club.css?v=8460d94b76aae1b6","/club.js?v=c192857368ef5564","/community.css?v=959f8a7aac8722f1","/community.js?v=e021fefdbec8ab1e","/site-config.js?v=68004d8dc33c802b","/club-icon.svg"];
const SHELL_PATHS = new Set(SHELL.map(asset => new URL(asset, self.location.origin).pathname));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
    return;
  }
  if (SHELL_PATHS.has(url.pathname)) event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
});
