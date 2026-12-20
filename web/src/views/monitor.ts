// 現場モニター：担当部門の本日分を全画面で大きく表示する。
// 管理画面で発行した「鍵入りのURL」（#/monitor/鍵）を一度開くと、その端末はモニター専用になる。
import { ApiError, call, setToken } from '../api';
import { deptName, loadMasters, state } from '../state';
import {
  applyPending,
  doneStamp,
  fmtDate,
  isClosed,
  itemText,
  methodName,
  replaceTask,
  statusBar,
  statusPill,
  stickyPlaces,
  typeBadge,
  type TaskList,
  type TaskView,
} from '../tasks';
import { confirmDialog, h, mount } from '../ui';

const DEVICE_KEY = 'shipping.monitorDevice';
const REFRESH_MS = 60_000;
const COLS_KEY = 'shipping.monitorCols';

interface MonitorDevice {
  id: string;
  name: string;
  department: string;
}

export function isMonitorDevice(): boolean {
  return !!localStorage.getItem(DEVICE_KEY);
}

function getDevice(): MonitorDevice | null {
  try {
    return JSON.parse(localStorage.getItem(DEVICE_KEY) ?? 'null') as MonitorDevice | null;
  } catch {
    return null;
  }
}

function message(root: HTMLElement, text: string, retry?: () => void): void {
  mount(
    root,
    h(
      'div',
      { class: 'monitor-msg' },
      h('p', {}, text),
      retry ? h('button', { class: 'btn primary big', onclick: retry }, 'もう一度') : null,
    ),
  );
}

/** 端末をモニターとして登録する（鍵入りURLを開いたとき） */
async function pair(root: HTMLElement, key: string): Promise<boolean> {
  message(root, 'モニター端末として登録しています…');
  try {
    const r = await call<{ token: string; device: MonitorDevice }>('auth.monitor', { key }, { write: true });
    setToken(r.token);
    localStorage.setItem(DEVICE_KEY, JSON.stringify(r.device));
    // 鍵がアドレスバーと履歴に残らないようにする
    history.replaceState(null, '', `${location.pathname}${location.search}#/monitor`);
    return true;
  } catch (e) {
    message(root, e instanceof ApiError ? e.message : '登録できませんでした');
    return false;
  }
}

function unpair() {
  localStorage.removeItem(DEVICE_KEY);
  setToken('');
  location.hash = '#/login';
  location.reload();
}

export async function renderMonitor(root: HTMLElement, hash: string): Promise<() => void> {
  document.body.classList.add('monitor-mode');
  const key = hash.split('/')[2];
  if (key && !(await pair(root, key))) return () => document.body.classList.remove('monitor-mode');

  const device = getDevice();
  if (!device) {
    message(root, 'この端末はモニターとして登録されていません。管理画面で発行したURLを開いてください。');
    return () => document.body.classList.remove('monitor-mode');
  }

  // 部門名などを表示するため、先に候補を読む（読めなければ後の更新で読み直す）
  try {
    if (!state.masters) await loadMasters();
  } catch {
    // 通信できないときは load() の中でもう一度試す
  }

  const clock = h('span', { class: 'mon-clock' });
  const dateEl = h('span', { class: 'mon-date' });
  const list = h('div', { class: 'mon-list' });

  // カードを1列で並べるか、横に2枚ずつ並べるか（端末ごとに覚える。横置きの画面で件数を稼ぐため）
  let cols = localStorage.getItem(COLS_KEY) === '2' ? 2 : 1;
  const colsBtn = h('button', { type: 'button', class: 'mon-cols' }) as HTMLButtonElement;
  function applyCols() {
    list.classList.toggle('two-cols', cols === 2);
    colsBtn.textContent = cols === 2 ? '並び：2列' : '並び：1列';
    colsBtn.setAttribute('aria-label', `カードの並び方（今は${cols}列。押すと切り替え）`);
  }
  colsBtn.addEventListener('click', () => {
    cols = cols === 2 ? 1 : 2;
    localStorage.setItem(COLS_KEY, String(cols));
    applyCols();
  });
  applyCols();
  const status = h('span', { class: 'mon-status' });
  mount(
    root,
    h(
      'div',
      { class: 'monitor' },
      h(
        'header',
        { class: 'mon-head' },
        h('span', { class: 'mon-dept' }, `${deptName(device.department)}　本日の出荷・作業`),
        colsBtn,
        dateEl,
        clock,
      ),
      list,
      h(
        'footer',
        { class: 'mon-foot' },
        status,
        h(
          'button',
          {
            class: 'btn link',
            onclick: async () => {
              const ok = await confirmDialog('この端末のモニター登録を解除しますか？\n解除すると、もう一度URLを開くまで表示できません。', '解除する', true);
              if (ok) unpair();
            },
          },
          `${device.name}（登録を解除）`,
        ),
      ),
    ),
  );

  let today = '';
  let loading = false;
  let current: TaskList | null = null;

  async function load() {
    if (loading) return;
    loading = true;
    try {
      if (!state.masters) await loadMasters();
      const r = await call<TaskList>('tasks.list', { scope: 'today' });
      // 日付が変わったら画面ごと読み直す（古い表示のまま残らないように）
      if (today && r.today !== today) {
        location.reload();
        return;
      }
      today = r.today;
      current = r;
      draw(r);
      status.textContent = `最終更新 ${new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}（60秒ごとに更新）`;
      status.classList.remove('error');
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'AUTH_REQUIRED' || e.code === 'FORBIDDEN')) {
        localStorage.removeItem(DEVICE_KEY);
        message(root, `${e.message}`);
        return;
      }
      status.textContent = '通信できませんでした。電波やWi-Fiを確認してください（自動で再試行します）';
      status.classList.add('error');
    } finally {
      loading = false;
    }
  }

  // 押したカードは、終わってもその日のうちは元の場所・順番にとどめる（紙のチェックリストのように）。
  // 日付ごとに覚えるので、日付が変わると終わったものは下にまとまる
  let sticky: ReturnType<typeof stickyPlaces> | null = null;
  let stickyDay = '';

  function draw(r: TaskList) {
    dateEl.textContent = fmtDate(r.today);
    if (stickyDay !== r.today) {
      sticky = stickyPlaces(`monitor.${r.today}`);
      stickyDay = r.today;
    }
    const tasks = applyPending(r.tasks);
    const placed = tasks.map((t) => ({ t, s: sticky!.place(t.id, isClosed(t) ? 'closed' : 'open') }));
    const open = placed.filter((x) => x.s === 'open').map((x) => x.t);
    const closed = placed.filter((x) => x.s === 'closed').map((x) => x.t);
    const left = open.filter((t) => !isClosed(t)).length;
    mount(
      list,
      ...open.map((t) => card(t)),
      left ? null : h('p', { class: 'mon-empty' }, '残っている予定はありません'),
      closed.length ? h('h2', { class: 'mon-closed-title' }, `終わったもの（${closed.length}件）`) : null,
      closed.length ? h('div', { class: 'mon-closed' }, closed.map((t) => card(t))) : null,
    );
  }

  /** 押した瞬間に表示を変え、保存は裏で行う（失敗したら読み直す） */
  function onChanged(updated?: TaskView) {
    if (updated) sticky?.keep(updated.id);
    if (updated && current) {
      current = { ...current, tasks: replaceTask(current.tasks, updated) };
      draw(current);
    } else {
      void load();
    }
  }

  /** 1行目：取引先（注）・送り先名（納）・出荷方法を同じ大きさで横に並べる */
  function headline(t: TaskView): HTMLElement {
    const part = (tag: string | null, text: string) =>
      h('span', { class: 'mon-part' }, tag ? h('span', { class: 'mon-tag' }, tag) : null, text);
    return h(
      'h3',
      { class: 'mon-title' },
      isClosed(t) ? h('span', { class: 'check-mark', 'aria-hidden': 'true' }, '✓') : null,
      t.type === 'order' ? part('注', t.customerName) : part(null, t.title),
      t.shipToName ? part('納', t.shipToName) : null,
      t.shippingMethod ? part(null, methodName(t.shippingMethod)) : null,
    );
  }

  function card(t: TaskView): HTMLElement {
    const late = t.shipDate < today && !isClosed(t);
    const packages = t.items.reduce((n, i) => n + (i.packageCount || 0), 0);
    const meta = [packages ? `梱包 計${packages}` : '', t.fieldNote].filter(Boolean).join('　');
    return h(
      'article',
      { class: `mon-card${isClosed(t) ? ' is-closed' : ''}${late ? ' is-late' : ''}` },
      h(
        'div',
        { class: 'mon-card-main' },
        t.type !== 'order' || late
          ? h('div', { class: 'mon-card-top' }, t.type !== 'order' ? typeBadge(t.type) : null, late ? h('span', { class: 'badge warn' }, `${fmtDate(t.shipDate)}の分（遅れ）`) : null)
          : null,
        headline(t),
        // 品目は1つずつ改行する
        t.items.length ? h('ul', { class: 'mon-items' }, t.items.map((i) => h('li', {}, itemText(i)))) : null,
        meta ? h('p', { class: 'mon-meta' }, meta) : null,
        isClosed(t) ? doneStamp(t.id) : null,
      ),
      // 状態のボタンはカードの右側に置く
      statusBar(t, onChanged, { big: true, confirm: true }) ?? h('div', { class: 'mon-side' }, statusPill(t.status)),
    );
  }

  function tick() {
    clock.textContent = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  }
  tick();
  const clockId = window.setInterval(tick, 10_000);
  const refreshId = window.setInterval(() => void load(), REFRESH_MS);
  await load();
  return () => {
    clearInterval(clockId);
    clearInterval(refreshId);
    document.body.classList.remove('monitor-mode');
  };
}
