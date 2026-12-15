/* Service worker : met tout en cache pour un fonctionnement hors ligne,
   et récupère les mises à jour dès qu'une connexion est disponible.
   Ce fichier est un MODÈLE : build.mjs y inscrit la version et la liste des fichiers
   (la version change dès que le contenu change, ce qui force la mise à jour). */

const VERSION = 'protocoles-950a7bc794';
const ASSETS = [
  "./",
  "./index.html",
  "./app.css",
  "./app.js",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable.png",
  "./protocoles.json"
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(VERSION)
      // cache: 'reload' : on ignore le cache HTTP du navigateur pour avoir les fichiers frais
      .then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Stratégie : on répond immédiatement depuis le cache de la version courante
   (donc hors ligne). Les fichiers d'une nouvelle version arrivent avec le
   nouveau service worker, installé dès qu'une connexion est disponible. */
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.open(VERSION)
      .then(c => c.match(e.request, { ignoreSearch: true }))
      .then(cached => cached || fetch(e.request))
  );
});
