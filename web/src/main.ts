// 画面の入口。ログイン状態を確かめて、URLの # の後ろで画面を切り替える。
import { apiConfigured, call, getToken, setOnAuthLost, setToken, type StaffPublic } from './api';
import './styles.css';
import { loadCachedMe, loadMasters, saveMe, state } from './state';
import { confirmDialog, h, mount, toast } from './ui';
import { renderAdmin } from './views/admin';
import { renderHome } from './views/home';
import { renderLogin } from './views/login';

const app = document.getElementById('app')!;

function navigate(hash: string) {
  if (location.hash === hash) void route();
  else location.hash = hash;
}

function shell(active: string): HTMLElement {
  const me = state.me!;
  const main = h('main', { id: 'main' });
  const link = (hash: string, label: string) =>
    h('a', { href: hash, class: active === hash ? 'nav-link active' : 'nav-link' }, label);
  mount(
    app,
    h(
      'header',
      { class: 'topbar' },
      h('a', { href: '#/', class: 'brand' }, '出荷管理'),
      h(
        'nav',
        { class: 'nav' },
        link('#/', 'ホーム'),
        me.role === 'admin' ? link('#/admin', '管理') : null,
        h(
          'button',
          {
            class: 'nav-link as-button',
            onclick: async () => {
              // 意図せず押したときのため、確認してからログアウトする
              const ok = await confirmDialog('ログアウトしますか？\n次に使うときは、もう一度PINを入力します。', 'ログアウトする');
              if (!ok) return;
              try {
                await call('auth.logout', undefined, { write: true });
              } catch {
                // ログアウトは通信できなくても端末側の情報を消せばよい
              }
              setToken('');
              saveMe(null);
              navigate('#/login');
            },
          },
          'ログアウト',
        ),
      ),
    ),
    main,
  );
  return main;
}

async function route(): Promise<void> {
  if (!apiConfigured()) {
    mount(app, h('div', { class: 'page narrow' }, h('p', { class: 'error-box' }, 'APIのURLが設定されていません（VITE_API_URL）。docs/setup.md を参照してください。')));
    return;
  }
  const hash = location.hash || '#/';

  if (hash === '#/login' || !getToken()) {
    await renderLogin(app, () => navigate('#/'));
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

  if (!state.masters) {
    try {
      await loadMasters();
    } catch {
      // 候補が読めなくても画面は出す（部門は記号のまま表示される）
    }
  }

  if (hash === '#/admin') {
    if (state.me!.role !== 'admin') {
      navigate('#/');
      return;
    }
    await renderAdmin(shell(hash));
    return;
  }
  shell('#/').append(renderHome());
}

setOnAuthLost(() => {
  saveMe(null);
  toast('ログインし直してください', 'error');
  navigate('#/login');
});

window.addEventListener('hashchange', () => void route());

// 起動時にサーバーで自分の情報を確かめ直す（無効にされた人はここでログイン画面に戻る）
async function start() {
  await route();
  if (getToken() && apiConfigured()) {
    try {
      const r = await call<{ staff: StaffPublic }>('auth.me');
      const changed = JSON.stringify(r.staff) !== JSON.stringify(state.me);
      saveMe(r.staff);
      if (changed) void route();
    } catch {
      // 通信できないときは端末に覚えている情報のまま表示する
    }
  }
}
void start();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
