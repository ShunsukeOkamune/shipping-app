// お知らせ：自分あてのお知らせの一覧と、スマホへの通知の設定。
import { call } from '../api';
import { getCached, setCached } from '../cache';
import { readTaskNotices, setUnread } from '../notices';
import { NS } from '../ns';
import { disablePush, enablePush, pushState, type PushState } from '../push';
import { fmtDateTime } from '../tasks';
import { busy, h, mount, toast } from '../ui';
import { selfCalendarCard } from './selfCalendar';

interface NoticeView {
  id: string;
  taskId: string;
  kind: string;
  title: string;
  body: string;
  at: string;
  read: boolean;
}
interface NoticeList {
  unread: number;
  notices: NoticeView[];
}

const CACHE_KEY = 'notices';
const text = (e: unknown) => (e instanceof Error ? e.message : 'うまくいきませんでした');

const PUSH_TEXT: Record<PushState, string> = {
  preparing: 'スマホへの通知は準備中です。お知らせはこの画面で確認できます。',
  install: 'iPhoneで通知を受け取るには、先にアプリをホーム画面に追加し、そこから開いてください（Safariの共有ボタン →「ホーム画面に追加」）。',
  unsupported: 'このブラウザでは通知を受け取れません。お知らせはこの画面で確認できます。',
  denied: 'この端末の設定で、このアプリの通知が止められています。スマホの設定で「タスク管理」の通知を許可してから、アプリを開き直してください。',
  off: '担当になったときや、予定・状態が変わったときに、アプリを閉じていても知らせます。',
  on: 'この端末で通知を受け取っています。',
};

/** 通知の設定。redraw は状態が変わったあとに描き直す処理 */
function pushCard(redraw: () => void): HTMLElement {
  const s = pushState();
  const button = (label: string, cls: string, run: () => Promise<unknown>, done: string) => {
    const b = h('button', { type: 'button', class: `btn ${cls}` }, label) as HTMLButtonElement;
    b.addEventListener('click', () =>
      void busy(b, async () => {
        try {
          await run();
          toast(done);
        } catch (e) {
          toast(text(e), 'error');
        }
        redraw();
      }),
    );
    return b;
  };
  return h(
    'section',
    { class: 'card push-card' },
    h('h2', {}, 'スマホへの通知'),
    h('p', {}, PUSH_TEXT[s]),
    s === 'off' ? button('通知を受け取る', 'primary', enablePush, '通知を受け取れるようにしました') : null,
    s === 'on'
      ? h(
          'div',
          { class: 'push-buttons' },
          button('試しに送る', '', () => call('push.test', undefined, { write: true }), '試しの通知を送りました。数秒で届きます'),
          button('受け取るのをやめる', '', disablePush, 'この端末への通知を止めました'),
        )
      : null,
  );
}

const GUIDE_KEY = `${NS}pushGuideDismissed`;

/** 本日の画面に出す案内。まだ通知を受け取っていない端末だけ。閉じたら出さない */
export function pushGuide(): HTMLElement | null {
  if (pushState() !== 'off' || localStorage.getItem(GUIDE_KEY)) return null;
  const box = h('div', { class: 'push-guide' });
  const draw = () => {
    if (pushState() !== 'off') return box.remove();
    mount(
      box,
      pushCard(draw),
      h(
        'button',
        {
          type: 'button',
          class: 'btn link',
          onclick: () => {
            localStorage.setItem(GUIDE_KEY, '1');
            box.remove();
          },
        },
        'あとで（右上の🔔から設定できます）',
      ),
    );
  };
  draw();
  return box;
}

export function renderNotices(main: HTMLElement): void {
  const push = h('div', {});
  const drawPush = () => mount(push, pushCard(drawPush));
  drawPush();
  const body = h('div', {}, h('p', { class: 'center muted' }, '読み込み中…'));
  const readAll = h('button', { type: 'button', class: 'btn small' }, 'すべて確認済みにする') as HTMLButtonElement;
  readAll.hidden = true;
  mount(main, h('div', { class: 'page narrow' }, h('div', { class: 'row-between' }, h('h1', { class: 'page-title' }, 'お知らせ'), readAll), body, push, selfCalendarCard()));

  let shown: NoticeList | null = null;
  function draw(r: NoticeList) {
    shown = r;
    readAll.hidden = r.unread === 0;
    mount(
      body,
      r.notices.length
        ? null
        : h('p', { class: 'muted' }, 'お知らせはありません。担当になったときや、予定・状態が変わったときに、ここに出ます。'),
      ...r.notices.map((n) =>
        h(
          'a',
          { class: `notice${n.read ? '' : ' unread'}`, href: n.kind === 'feedback' ? '#/help/report' : `#/task/${n.taskId}`, onclick: () => void readTaskNotices(n.taskId) },
          h('strong', {}, n.read ? null : h('span', { class: 'notice-dot' }, '未確認'), n.title),
          h('span', {}, n.body),
          h('small', { class: 'muted' }, fmtDateTime(n.at)),
        ),
      ),
      r.notices.length ? h('p', { class: 'muted small' }, '30日たったお知らせは自動で消えます。') : null,
    );
  }

  readAll.addEventListener('click', () =>
{
    // 印はすぐ消し、保存は裏で行う。失敗したら読み直して元に戻す
    if (shown) draw({ ...shown, unread: 0, notices: shown.notices.map((n) => ({ ...n, read: true })) });
    setUnread(0);
    call<{ unread: number }>('notices.read', { all: true }, { write: true })
      .then((r) => setUnread(r.unread))
      .catch((e: unknown) => toast(text(e), 'error'))
      .then(load);
  });

  const cached = getCached<NoticeList>(CACHE_KEY);
  if (cached) draw(cached);
  async function load() {
    try {
      const r = await call<NoticeList>('notices.list');
      setCached(CACHE_KEY, r);
      setUnread(r.unread);
      if (main.isConnected) draw(r);
    } catch (e) {
      if (!main.isConnected) return;
      if (cached) toast(text(e), 'error');
      else mount(body, h('p', { class: 'error-box' }, text(e)));
    }
  }
  void load();
}
