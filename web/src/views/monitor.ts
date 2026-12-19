// 現場モニター：担当部門の本日分を全画面で大きく表示する。
// 管理画面で発行した「鍵入りのURL」（#/monitor/鍵）を一度開くと、その端末はモニター専用になる。
import { ApiError, call, setToken } from '../api';
import { deptName, loadMasters, state } from '../state';
import {
  advanceLabel,
  fmtDate,
  isClosed,
  itemText,
  methodName,
  nextStatuses,
  STATUS_LABELS,
  statusPill,
  taskHeading,
  transition,
  typeBadge,
  type TaskList,
  type TaskView,
} from '../tasks';
import { confirmDialog, h, mount, toast } from '../ui';

const DEVICE_KEY = 'shipping.monitorDevice';
const REFRESH_MS = 60_000;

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
      dateEl.textContent = fmtDate(r.today);
      const open = r.tasks.filter((t) => !isClosed(t.status));
      const closed = r.tasks.filter((t) => isClosed(t.status));
      mount(
        list,
        ...(open.length ? open.map((t) => card(t)) : [h('p', { class: 'mon-empty' }, '残っている予定はありません')]),
        closed.length ? h('h2', { class: 'mon-closed-title' }, `終わったもの（${closed.length}件）`) : null,
        closed.length ? h('div', { class: 'mon-closed' }, closed.map((t) => card(t))) : null,
      );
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

  function card(t: TaskView): HTMLElement {
    const options = nextStatuses(t.type, t.status);
    const late = t.shipDate < today && !isClosed(t.status);
    const packages = t.items.reduce((n, i) => n + (i.packageCount || 0), 0);
    return h(
      'article',
      { class: `mon-card${isClosed(t.status) ? ' is-closed' : ''}${late ? ' is-late' : ''}` },
      h(
        'div',
        { class: 'mon-card-main' },
        h('div', { class: 'mon-card-top' }, typeBadge(t.type), late ? h('span', { class: 'badge warn' }, `${fmtDate(t.shipDate)}の分（遅れ）`) : null, statusPill(t.status)),
        h('h3', { class: 'mon-title' }, taskHeading(t)),
        t.items.length ? h('ul', { class: 'mon-items' }, t.items.map((i) => h('li', {}, itemText(i)))) : null,
        h(
          'p',
          { class: 'mon-meta' },
          [t.shippingMethod ? methodName(t.shippingMethod) : '', packages ? `梱包 計${packages}` : '', t.fieldNote].filter(Boolean).join('　'),
        ),
      ),
      options.length
        ? h(
            'div',
            { class: 'mon-actions' },
            options.map((to) =>
              h(
                'button',
                {
                  class: `btn primary mon-btn st-btn-${to}`,
                  onclick: async (ev: Event) => {
                    const btn = ev.currentTarget as HTMLButtonElement;
                    const ok = await confirmDialog(`「${taskHeading(t)}」を\n「${STATUS_LABELS[to]}」にしますか？`, advanceLabel(to));
                    if (!ok) return;
                    btn.disabled = true;
                    const r = await transition(t, 'advance', to);
                    if (r) toast(`${taskHeading(t)}：${STATUS_LABELS[to]}にしました`);
                    await load();
                  },
                },
                advanceLabel(to),
              ),
            ),
          )
        : null,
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
