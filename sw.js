const CACHE_NAME = 'amimoji-classroom-v15.1.0';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './style.css',
  './core.js',
  './app.js',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './splash-ipad10-landscape.png',
  './splash-ipad10-portrait.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Firebase Auth リダイレクトハンドラ・Firestore・Google認証APIはキャッシュしない
  if (
    url.pathname.startsWith('/__/') ||
    /(?:firestore|identitytoolkit|securetoken|firebaseinstallations|accounts|apis|www)\.google(?:apis)?\.com$/i.test(url.hostname) ||
    url.hostname.endsWith('.firebaseapp.com') && url.pathname.startsWith('/__/')
  ) {
    return;
  }

  if (url.origin === self.location.origin) {
    // キャッシュ優先＋バックグラウンド更新（PWA起動時のスプラッシュ即時表示のため）
    event.respondWith(
      caches.match(req).then((cached) => {
        const net = fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        }).catch(() => cached);
        return cached || net;
      })
    );
    return;
  }
  // 外部CDN（Tailwind / Google Fonts / Liquid Glass / Firebase SDK）もキャッシュ優先＋裏更新
  event.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});
