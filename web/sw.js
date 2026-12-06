// Service worker: caches the whole app so it opens and runs with no network at all.
const VERSION = 'resqnet-v4';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './icon.svg', './css/app.css',
  './js/app.js', './js/util.js', './js/db.js', './js/crypto.js', './js/reports.js', './js/exchange.js',
  './js/fusion.js', './js/imaging.js', './js/imageio.js', './js/mapview.js', './js/ui.js', './js/demo.js', './js/emergency.js', './js/views/emergencyFlow.js',
  './js/views/common.js', './js/views/dashboard.js', './js/views/sos.js', './js/views/network.js',
  './js/views/incidents.js', './js/views/map.js', './js/views/satellite.js', './js/views/evidence.js',
  './js/views/thermal.js', './js/views/history.js', './js/views/settings.js', './js/views/more.js', './js/views/safetykit.js', './js/voice.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// Network-first for same-origin files (so updates arrive when online), falling back to cache offline.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html'))),
  );
});
