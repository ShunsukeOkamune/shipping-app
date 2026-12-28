// 画面の入口。ログイン状態を確かめて、URLの # の後ろで画面を切り替える。
import { onNet, apiConfigured, call, getToken, setOnAuthLost, setToken, type StaffPublic } from './api';
import { trackPlace } from './nav';
import { noticeLink } from './notices';
import { disablePush, syncPush } from './push';
import { IS_DEV_SCREEN } from './ns';
import { enablePullToRefresh } from './pull';
import './styles.css';

// iPhone・iPad のホーム画面アプリでも、下に引っ張って読み込み直せるようにする（試験用に ?pull を付けると、ほかの端末でも動く）
enablePullToRefresh(location.search.includes('pull'));

// 開発用の画面は、タブやホーム画面の名前でも分かるようにする
if (IS_DEV_SCREEN) document.title = 'タスク管理（開発用）';

/**
 * 現場モニターのときは、タブの名前・ホーム画面に追加したときの名前とアイコンを「出荷モニター」にする
 * （2026-12-21 岡宗さんの指示。担当者用の「タスク管理」と見分けるため）
 */
let monitorBranded = false;
function brandAsMonitor(): void {
  if (monitorBranded) return;
  monitorBranded = true;
  const name = IS_DEV_SCREEN ? '出荷モニター（開発用）' : '出荷モニター';
  document.title = name;
  const set = (selector: string, attr: string, value: string) => document.querySelector(selector)?.setAttribute(attr, value);
  set('meta[name="apple-mobile-web-app-title"]', 'content', IS_DEV_SCREEN ? '出荷モニター 開発' : name);
  set('link[rel="manifest"]', 'href', './manifest-monitor.webmanifest');
  set('link[rel="icon"]', 'href', './icons/monitor-192.png');
  set('link[rel="apple-touch-icon"]', 'href', './icons/monitor-apple-touch-icon.png');
}
import { loadCachedMasters, loadCachedMe, loadMasters, saveMe, state } from './state';
import { confirmDialog, h, mount, toast } from './ui';
import { entries, kick, startOutbox } from './outbox';
import { notifyChanged, outboxHooks } from './tasks';
import { renderAdmin } from './views/admin';
import { renderDetail } from './views/detail';
import { renderDocs } from './views/docs';
import { renderHelp } from './views/help';
import { renderHistory } from './views/history';
import { renderList } from './views/list';
import { renderLogin } from './views/login';
import { isMonitorDevice, monitorOwner, renderMonitor } from './views/monitor';
import { renderNotices } from './views/notices';
import { renderOutbox, syncBar } from './views/outbox';
import { renderEditTask, renderNewTask } from './views/taskForm';
import { renderToday } from './views/today';

const app = document.getElementById('app')!;

/** 今の画面が自動更新などを止めるための関数 */
let cleanup: (() => void) | null = null;

function navigate(hash: string) {
  if (location.hash === hash) void route();
  else location.hash = hash;
}

async function logout() {
  // 意図せず押したときのため、確認してからログアウトする
  const unsent = entries().length;
  const ok = await confirmDialog(
    unsent
      ? `まだ送っていないものが${unsent}件あります。\nログアウトすると、次にあなたがこの端末でログインするまで送られません。`
      : 'ログアウトしますか？\n次に使うときは、もう一度PINを入力します。',
    'ログアウトする',
    unsent > 0,
  );
  if (!ok) return;
  // ログアウトした端末に、通知が届き続けないようにする
  await disablePush().catch(() => {});
  try {
    await call('auth.logout', undefined, { write: true });
  } catch {
    // ログアウトは通信できなくても端末側の情報を消せばよい
  }
  setToken('');
  saveMe(null);
  navigate('#/login');
}

/** 上の帯（アプリ名・お知らせ・設定・ヘルプ・ログアウト）と、下のタブ（本日・一覧・登録・履歴・資料） */
function shell(active: string): HTMLElement {
  const me = state.me!;
  const main = h('main', { id: 'main' });
  const tab = (hash: string, label: string, icon: string) =>
    h('a', { href: hash, class: active === hash ? 'tab active' : 'tab', 'aria-current': active === hash ? 'page' : null }, h('span', { class: 'tab-icon', 'aria-hidden': 'true' }, icon), label);
  mount(
    app,
    h(
      'header',
      { class: 'topbar' },
      h('a', { href: '#/', class: 'brand' }, 'タスク管理', IS_DEV_SCREEN ? h('span', { class: 'dev-badge' }, '開発用') : null),
      h(
        'nav',
        { class: 'nav' },
        h('span', { class: 'me-name' }, me.name),
        noticeLink(active === '#/notices'),
        // 管理者・主担当だけ「設定」を出す（主担当は出荷方法の初期値だけ。2026-12-21 「管理」から名前を変更）
        me.role === 'admin' || me.role === 'lead'
          ? h('a', { href: '#/admin', class: active === '#/admin' ? 'nav-link active' : 'nav-link' }, '設定')
          : null,
        h('a', { href: '#/help', class: active === '#/help' ? 'nav-link active' : 'nav-link' }, 'ヘルプ'),
        h('button', { class: 'nav-link as-button', onclick: () => void logout() }, 'ログアウト'),
      ),
    ),
    syncBar(),
    main,
    h(
      'nav',
      { class: 'tabbar', 'aria-label': '画面の切り替え' },
      tab('#/', '本日', '☀'),
      tab('#/list', '一覧', '☰'),
      tab('#/new', '登録', '＋'),
      tab('#/history', '履歴', '⏱'),
      tab('#/docs', '資料', '📄'),
    ),
  );
  return main;
}

async function route(): Promise<void> {
  cleanup?.();
  cleanup = null;
  document.getElementById('undo-bar')?.remove();
  // 前の画面で開いたままのダイアログを閉じる
  document.querySelectorAll('.overlay').forEach((el) => el.remove());

  if (!apiConfigured()) {
    mount(app, h('div', { class: 'page narrow' }, h('p', { class: 'error-box' }, 'APIのURLが設定されていません（VITE_API_URL）。docs/setup.md を参照してください。')));
    return;
  }
  const hash = location.hash || '#/';

  // 現場モニター（鍵入りのURLで開いた端末）
  if (hash.startsWith('#/monitor') || isMonitorDevice()) {
    brandAsMonitor();
    cleanup = await renderMonitor(app, hash);
    return;
  }

  trackPlace(hash);

  if (hash === '#/login' || !getToken()) {
    await renderLogin(app, () => {
      navigate('#/');
      void syncPush();
      kick(); // 前にこの端末で送れなかった分
    });
    return;
  }

  if (!state.me) state.me = loadCachedMe();
  if (!state.me) {
    try {
      saveMe((await call<{ staff: StaffPublic }>('auth.me')).staff);
    } catch {
      return; // 認証切れなら onAuthLost でログインに移る
    }
  }

  if (!state.masters) state.masters = loadCachedMasters();
  if (!state.masters) {
    try {
      await loadMasters();
    } catch {
      // 候補が読めなくても画面は出す（部門は記号のまま表示される）
    }
  }

  const [, page, id, sub] = hash.split('/');
  switch (page) {
    case 'admin':
      if (state.me!.role !== 'admin' && state.me!.role !== 'lead') return navigate('#/');
      await renderAdmin(shell('#/admin'));
      return;
    case 'list':
      cleanup = renderList(shell('#/list'));
      return;
    case 'new':
      renderNewTask(shell('#/new'), id);
      return;
    case 'history':
      cleanup = renderHistory(shell('#/history'));
      return;
    case 'notices':
      renderNotices(shell('#/notices'));
      return;
    case 'docs':
      cleanup = renderDocs(shell('#/docs'), id);
      return;
    case 'outbox':
      renderOutbox(shell(''));
      return;
    case 'help':
      renderHelp(shell('#/help'), id === 'report');
      return;
    case 'task':
      if (sub === 'edit') await renderEditTask(shell(''), id);
      else renderDetail(shell(''), id);
      return;
    default:
      cleanup = renderToday(shell('#/'));
  }
}

setOnAuthLost(() => {
  if (isMonitorDevice()) return; // モニターは自分の画面で知らせる
  saveMe(null);
  toast('ログインし直してください', 'error');
  navigate('#/login');
});

window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  void route();
});

// 起動時にサーバーで自分の情報を確かめ直す（無効にされた人はここでログイン画面に戻る）
// 候補（担当者名など）も、端末に覚えている分で先に表示し、ここで最新に読み直す。
async function start() {
  startOutbox(() => monitorOwner() || (state.me?.id ?? ''), outboxHooks);
  onNet(() => notifyChanged(false)); // 「未送信」の印を描き直す
  await route();
  kick(); // だれのログインか分かったので、前に送れなかった分を送る
  if (getToken() && apiConfigured() && !isMonitorDevice()) {
    const before = JSON.stringify(state.masters);
    const [me] = await Promise.allSettled([call<{ staff: StaffPublic }>('auth.me'), loadMasters()]);
    let changed = JSON.stringify(state.masters) !== before;
    if (me.status === 'fulfilled') {
      changed ||= JSON.stringify(me.value.staff) !== JSON.stringify(state.me);
      saveMe(me.value.staff);
    }
    // 入力中の画面は作り直さない（書きかけが消えるため）
    if (changed && !/^#\/(new|help|docs|outbox|task\/[^/]+\/edit)/.test(location.hash)) void route();
    void syncPush();
  }
}
void start();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent<{ type?: string; hash?: string }>) => {
    if (isMonitorDevice()) return;
    // 通知を押した：そのタスクを開く。通知が届いた：一覧と未確認の数を読み直す
    if (e.data?.type === 'open' && e.data.hash) navigate(e.data.hash);
    if (e.data?.type === 'notice') notifyChanged();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
