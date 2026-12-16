// Rytm jako aplikacja: trzyma kopię plików aplikacji, żeby działała bez uruchomionego serwera.
// Najpierw sieć (świeża wersja, gdy serwer działa), a gdy serwera nie ma – kopia.
const CACHE = 'rytm-app';
const FILES = ['rytm.html', 'rytm.webmanifest', 'rytm-192.png', 'rytm-512.png', 'rytm-maskable.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const name = u.pathname.split('/').pop() || 'rytm.html';
  if (!FILES.includes(name)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(e.request, { cache: 'no-store' });
      if (r.ok) { await c.put(name, r.clone()); return r; }
    } catch {}
    return (await c.match(name)) || Response.error();
  })());
});
