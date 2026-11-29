const CACHE = 'vanisurvey-web-v17';
const PRECACHE = [
  './',
  './index.html',
  './styles/app.css',
  './src/main.js',
  './src/config/templates.js',
  './src/config/census.js',
  './src/config/prompts.js',
  './src/core/expressions.js',
  './src/core/relevance.js',
  './src/core/xlsx.js',
  './src/core/xlsform.js',
  './src/data/auth.js',
  './src/data/template-store.js',
  './src/ui/auth-views.js',
  './src/ui/admin-views.js',
  './src/speech/tts.js',
  './src/core/transliterate.js',
  './src/core/normalize.js',
  './src/core/extractor.js',
  './src/core/verifier.js',
  './src/core/remote-extractor.js',
  './src/core/translate.js',
  './src/core/browser-translate.js',
  './src/core/dates.js',
  './src/core/audit.js',
  './src/core/analytics.js',
  './src/data/supervisor.js',
  './src/ui/components.js',
  './src/ui/screens.js',
  './src/ui/supervisor-views.js',
  './src/data/db.js',
  './src/data/settings.js',
  './src/data/records.js',
  './src/data/sync.js',
  './src/speech/adapters.js',
  './src/lib/errors.js',
  './src/lib/logger.js',
  './src/lib/html.js',
  './src/ui/icons.js',
  './src/ui/views.js',
  './src/ui/app.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network-first for same-origin GETs so updates land immediately; cache fallback keeps the app working offline.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return res;
      })
      .catch(() => caches.match(request).then((hit) => hit || caches.match('./index.html'))),
  );
});
