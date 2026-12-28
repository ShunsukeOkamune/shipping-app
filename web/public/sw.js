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
      .then(async (c) => {
        await c.addAll(['./', './index.html', './manifest.webmanifest']);
        // 初めて開いた日でも、次から電波なしで開けるように、画面のプログラムも保存しておく
        const html = await (await c.match('./index.html')).text();
        await c.addAll(Array.from(new Set(html.match(/assets\/[\w.-]+\.(?:js|css)/g) || []), (f) => `./${f}`));
      })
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

  event.respondWith(load(req, url));
});

const kept = (req) =>
  caches
    .open(CACHE)
    .then((c) => c.match(req).then((hit) => hit || (req.mode === 'navigate' ? c.match('./index.html') : undefined)));

/** 電波が弱くて返事が来ないとき、保存分に切り替えるまでの時間 */
const WAIT_MS = 4000;

async function load(req, url) {
  // 名前に内容の印が入ったファイルは中身が変わらないので、保存分があればそれを使う
  if (/\/assets\//.test(url.pathname)) {
    const hit = await kept(req);
    if (hit) return hit;
  }
  const net = fetch(req).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  });
  net.catch(() => {});
  const slow = new Promise((ok) => setTimeout(ok, WAIT_MS));
  const first = await Promise.race([net.catch(() => null), slow]);
  if (first) return first;
  return (await kept(req)) || net;
}

// ---------- スマホへの通知（送る側は gas/src/gas/push.ts） ----------

self.addEventListener('push', (event) => {
  let d = {};
  try {
    d = event.data.json().data || {};
  } catch {
    // 読めない通知でも、何か表示しないと端末に通知を止められることがある（iPhone）
  }
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(d.title || 'タスク管理', {
        body: d.body || '新しいお知らせがあります',
        icon: './icons/icon-192.png',
        // 同じタスクの状態の通知は、新しいもので置き換える（たまらないように）。置き換えでも音や振動で知らせる
        ...(d.tag ? { tag: d.tag, renotify: true } : {}),
        data: { hash: d.hash ? d.hash : d.taskId ? `#/task/${encodeURIComponent(d.taskId)}` : '#/notices' },
      }),
      tellScreens({ type: 'notice' }),
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const hash = (event.notification.data && event.notification.data.hash) || '#/notices';
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async (list) => {
      const open = list.find((c) => c.visibilityState === 'visible') || list[0];
      if (!open) return self.clients.openWindow(SCOPE + hash);
      open.postMessage({ type: 'open', hash });
      return open.focus();
    }),
  );
});

/** 開いている画面に知らせる */
function tellScreens(message) {
  return self.clients.matchAll({ type: 'window' }).then((list) => list.forEach((c) => c.postMessage(message)));
}
