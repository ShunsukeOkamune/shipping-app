// Service Worker：アプリ本体（画面のファイル）を端末に保存しておき、電波が弱くても画面が開けるようにする。
// APIの通信（script.google.com）は保存しない。
// 方針：ネットにつながれば常に最新を取りに行き、つながらないときだけ保存分を使う。
// 本番用（/shipping-app/）と開発用（/shipping-app/dev/）で保存場所を分ける（置き場所ごとに名前を変える）
const SCOPE = self.registration.scope;
const CACHE = `shipping-app-v2 ${SCOPE}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(['./', './index.html', './manifest.webmanifest']))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      // 自分の古い保存分だけ消す（もう一方の置き場所の分は残す）。名前に置き場所がない古い形も消す
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE && (k.endsWith(` ${SCOPE}`) || !k.includes(' '))).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 本番用の Service Worker は、開発用（dev/ の下）の通信にさわらない
  if (!url.href.startsWith(SCOPE) || (!SCOPE.endsWith('/dev/') && url.href.startsWith(`${SCOPE}dev/`))) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined)),
      ),
  );
});
