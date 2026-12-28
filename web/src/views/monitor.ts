// 現場モニター：担当部門の本日分を全画面で大きく表示する。上部の切り替えで、これからの予定と履歴も見られる。
// 管理画面で発行した「鍵入りのURL」（#/monitor/鍵）を一度開くと、その端末はモニター専用になる。
import { NS } from '../ns';
import { jstDate } from '../../../gas/src/core/workflow';
import { entries } from '../outbox';
import { ApiError, call, setToken } from '../api';
import { clearCache } from '../cache';
import { forgetDocs } from '../docs';
import { isDragging, sortable } from '../reorder';
import { deptName, loadMasters, state } from '../state';
import {
  applyPending,
  assigneeLine,
  byOrder,
  cardDate,
  compareTasks,
  doneStamp,
  fmtDate,
  isClosed,
  isCompleted,
  isLate,
  isUrgent,
  onSaved,
  itemsList,
  noteLine,
  partiesLine,
  replaceTask,
  saveOrder,
  settle,
  shippingLine,
  whenBlock,
  statusBar,
  statusPill,
  stickyPlaces,
  typeBadge,
  type TaskList,
  type TaskView,
} from '../tasks';
import { confirmDialog, h, mount } from '../ui';
import { docList } from './docs';
import { openDocViewer } from './docViewer';

const DEVICE_KEY = `${NS}monitorDevice`;
const REFRESH_MS = 60_000;
const COLS_KEY = `${NS}monitorCols`;

interface MonitorDevice {
  id: string;
  name: string;
  department: string;
}

export function isMonitorDevice(): boolean {
  return !!localStorage.getItem(DEVICE_KEY);
}

/** 未送信の箱での、この端末の名前。モニターでなければ空 */
export function monitorOwner(): string {
  const d = getDevice();
  return d ? `device:${d.id}` : '';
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
  clearCache();
  forgetDocs();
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
  // 履歴の絞り込み（期間とキーワード）。履歴を開いているときだけ出す
  const tools = h('div', { class: 'mon-tools' });

  // 表示する画面：本日・これからの予定・履歴（モニター端末のまま、自分の部門の分だけ見られる）と、資料
  type View = 'today' | 'open' | 'closed' | 'docs';
  const VIEW_LABELS: Record<View, string> = { today: '本日', open: 'これからの予定', closed: '履歴', docs: '資料' };
  let view: View = 'today';
  const tabs = (Object.keys(VIEW_LABELS) as View[]).map(
    (v) =>
      h(
        'button',
        { type: 'button', class: 'mon-tab', onclick: () => switchView(v) },
        VIEW_LABELS[v],
      ) as HTMLButtonElement,
  );
  function markTabs() {
    tabs.forEach((b, i) => {
      const v = (Object.keys(VIEW_LABELS) as View[])[i];
      b.classList.toggle('active', v === view);
      b.setAttribute('aria-pressed', v === view ? 'true' : 'false');
    });
  }

  // 本日以外を開いたまま5分さわらなければ、本日に戻る（モニターは付けっぱなしなので）
  const IDLE_MS = 5 * 60_000;
  let idleTimer = 0;
  function touchIdle() {
    clearTimeout(idleTimer);
    if (view !== 'today') idleTimer = window.setTimeout(() => switchView('today'), IDLE_MS);
  }
  root.addEventListener('pointerdown', touchIdle);

  // 履歴の期間（日数）とキーワード
  let histDays = 7;
  const histQ = h('input', {
    type: 'search',
    class: 'mon-search',
    placeholder: '注文主・件名・納品先・品目で探す',
    'aria-label': 'キーワード',
  }) as HTMLInputElement;
  const dayBtns = [
    [1, '今日'],
    [7, '1週間'],
    [30, '1か月'],
  ].map(
    ([d, label]) =>
      h(
        'button',
        {
          type: 'button',
          class: 'mon-chip',
          onclick: () => {
            histDays = d as number;
            markDays();
            void load();
          },
        },
        label as string,
      ) as HTMLButtonElement,
  );
  function markDays() {
    dayBtns.forEach((b, i) => b.classList.toggle('active', [1, 7, 30][i] === histDays));
  }
  const histForm = h(
    'form',
    {
      class: 'mon-hist-form',
      onsubmit: (ev: Event) => {
        ev.preventDefault();
        histQ.blur();
        void load();
      },
    },
    ...dayBtns,
    histQ,
    h('button', { type: 'submit', class: 'mon-chip primary' }, '探す'),
  );
  markDays();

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
        h('span', { class: 'mon-dept' }, deptName(device.department)),
        h('nav', { class: 'mon-tabs', 'aria-label': '画面の切り替え' }, ...tabs),
        colsBtn,
        dateEl,
        clock,
      ),
      tools,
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
  markTabs();

  let today = '';
  let loading = false;
  let loadSeq = 0;
  let current: TaskList | null = null;
  /** 画面ごとの前回の内容。切り替えたときに、読み込みを待たずに出す */
  const kept = new Map<View, TaskList>();

  let closeDoc = () => {};
  function showDocs() {
    loadSeq++; // 読み込み途中のタスクの一覧で上書きしない
    docList(list, (f) => {
      closeDoc();
      closeDoc = openDocViewer(root, f, () => closeDoc());
    });
    status.textContent = '資料を表示中';
    status.classList.remove('error');
  }

  function switchView(v: View) {
    closeDoc();
    if (v === view) return;
    view = v;
    markTabs();
    touchIdle();
    mount(tools, v === 'closed' ? histForm : null);
    current = null;
    list.classList.toggle('docs', v === 'docs');
    colsBtn.hidden = v === 'docs';
    loading = false;
    if (v === 'docs') return showDocs();
    current = kept.get(v) ?? null;
    if (current) draw(current);
    else mount(list, h('p', { class: 'mon-empty' }, '読み込み中…'));
    void load();
  }

  async function load() {
    if (loading || view === 'docs') return;
    loading = true;
    const seq = ++loadSeq;
    const v = view;
    const startedAt = Date.now();
    try {
      if (!state.masters) await loadMasters();
      const payload: Record<string, unknown> = { scope: v };
      if (v === 'closed') {
        const base = today || jstDate(new Date());
        const [y, m, d] = base.split('-').map(Number);
        payload.from = jstDate(new Date(Date.UTC(y, m - 1, d - (histDays - 1)) - 9 * 3600_000));
        if (histQ.value.trim()) payload.q = histQ.value.trim();
      }
      const r = await call<TaskList>('tasks.list', payload);
      if (seq !== loadSeq || v !== view) return; // 途中で画面を切り替えた
      // 日付が変わったら画面ごと読み直す（古い表示のまま残らないように）
      if (today && r.today !== today) {
        location.reload();
        return;
      }
      today = r.today;
      // これからの予定は終わっていないものだけが返るので、押して終わらせたカードは手元の内容を残す
      if (v === 'open' && current) {
        const ids = new Set(r.tasks.map((t) => t.id));
        const keep = current.tasks.filter((t) => isClosed(t) && !ids.has(t.id) && stickyFor('open').has(t.id));
        if (keep.length) r.tasks = [...r.tasks, ...keep].sort(compareTasks);
      }
      current = r;
      settle(startedAt);
      if (v !== 'closed') kept.set(v, r); // 過去の分は探す条件で変わるので覚えない
      draw(r);
      status.textContent =
        v === 'closed'
          ? `${VIEW_LABELS[v]}を表示中`
          : `最終更新 ${new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}（60秒ごとに更新）`;
      status.classList.remove('error');
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'AUTH_REQUIRED' || e.code === 'FORBIDDEN')) {
        localStorage.removeItem(DEVICE_KEY);
        message(root, `${e.message}`);
        return;
      }
      const unsent = entries().length;
      status.textContent = `通信できませんでした。Wi-Fiを確認してください（自動で再試行します）${unsent ? `　未送信${unsent}件は、つながったら送ります` : ''}`;
      status.classList.add('error');
    } finally {
      if (seq === loadSeq) loading = false;
    }
  }

  // 押したカードは、終わってもその日のうちは元の場所・順番にとどめる（紙のチェックリストのように）。
  // 画面と日付ごとに覚えるので、日付が変わると終わったものは下にまとまる
  const stickies = new Map<string, ReturnType<typeof stickyPlaces>>();
  function stickyFor(v: View) {
    const k = `monitor.${v}.${today}`;
    let s = stickies.get(k);
    if (!s) {
      s = stickyPlaces(k);
      stickies.set(k, s);
    }
    return s;
  }

  function draw(r: TaskList) {
    if (isDragging()) return; // 並べ替えの最中は描き直さない
    dateEl.textContent = fmtDate(r.today);
    const tasks = applyPending(r.tasks);
    if (view === 'closed') {
      mount(
        list,
        tasks.length ? null : h('p', { class: 'mon-empty' }, '見つかりませんでした'),
        ...tasks.map((t) => card(t)),
        r.truncated ? h('p', { class: 'mon-empty' }, '件数が多いため、新しい500件だけ表示しています') : null,
      );
      return;
    }
    // 長押しで並べ替えられるまとまり。並べた順は全員の画面で同じになる
    const group = (l: TaskView[]) =>
      sortable(h('div', { class: 'mon-group' }, l.sort(byOrder).map((t) => card(t))), (ids) =>
        saveOrder(ids, current?.tasks ?? [], () => current && draw(current)),
      );
    const sticky = stickyFor(view);
    if (view === 'open') {
      const shown = tasks.sort(compareTasks).filter((t) => sticky.place(t.id, isClosed(t) ? 'hide' : 'show') === 'show');
      // 仮登録・予定日を過ぎたもの・出荷予定日ごとに見出しを付ける
      const groups = new Map<string, TaskView[]>();
      for (const t of shown) {
        const key = t.status === 'draft' ? 'draft' : isLate(t, r.today) ? 'late' : t.shipDate;
        groups.set(key, [...(groups.get(key) ?? []), t]);
      }
      const heading = (d: string) =>
        d === 'draft' ? '仮登録' : d === 'late' ? '予定日を過ぎたもの' : d === r.today ? `${fmtDate(d)}　今日` : fmtDate(d);
      mount(
        list,
        shown.length ? null : h('p', { class: 'mon-empty' }, '残っている予定はありません'),
        ...Array.from(groups.entries()).flatMap(([d, l]) => [
          h(
            'h2',
            { class: `mon-group-title${d === 'late' ? ' late' : ''}` },
            heading(d),
            h('span', { class: 'count' }, `${l.length}件`),
          ),
          group(l),
        ]),
      );
      return;
    }
    // 本日：仮登録を上に、次に今日の分（遅れを含む）、終わったものは下にまとめる
    const placed = tasks.map((t) => ({
      t,
      s: sticky.place(t.id, t.status === 'draft' ? 'draft' : isClosed(t) ? 'closed' : 'open'),
    }));
    const pick = (s: string) => placed.filter((x) => x.s === s).map((x) => x.t);
    const drafts = pick('draft');
    const open = pick('open');
    const closed = pick('closed');
    const left = open.filter((t) => !isClosed(t)).length;
    mount(
      list,
      drafts.length ? h('h2', { class: 'mon-group-title' }, '仮登録', h('span', { class: 'count' }, `${drafts.length}件`)) : null,
      drafts.length ? group(drafts) : null,
      drafts.length && open.length ? h('h2', { class: 'mon-group-title' }, '本日の予定') : null,
      open.length ? group(open) : null,
      left ? null : h('p', { class: 'mon-empty' }, '残っている予定はありません'),
      closed.length ? h('h2', { class: 'mon-closed-title' }, `終わったもの（${closed.length}件）`) : null,
      closed.length ? h('div', { class: 'mon-closed' }, closed.sort(byOrder).map((t) => card(t))) : null,
    );
  }

  /** 押した瞬間に表示を変え、保存は裏で行う（失敗したら読み直す） */
  function onChanged(updated?: TaskView) {
    if (updated && view !== 'closed') stickyFor(view).keep(updated.id);
    if (updated && current) {
      current = { ...current, tasks: replaceTask(current.tasks, updated) };
      draw(current);
    } else {
      void load();
    }
  }

  // カードの中身はスマホと同じ（tasks.ts）：「注」「納」・出荷方法・①②の品目・担当・備考
  function card(t: TaskView): HTMLElement {
    const late = isLate(t, today);
    const draft = t.status === 'draft';
    const top = [
      // 履歴は日付の見出しがないので、カードに日付を出す。仮登録は出荷予定日（未定）
      view === 'closed' || draft ? h('span', { class: 'mon-card-date' }, cardDate(t, today)) : null,
      t.type !== 'order' ? typeBadge(t.type) : null,
      late ? h('span', { class: 'badge warn' }, `${fmtDate(t.shipDate)}の分（遅れ）`) : null,
    ].filter(Boolean) as HTMLElement[];
    return h(
      'article',
      { class: `mon-card${isClosed(t) ? ' is-closed' : ''}${late ? ' is-late' : ''}${draft ? ' is-draft' : ''}${isUrgent(t) ? ' is-urgent' : ''}`, 'data-id': t.id },
      h(
        'div',
        { class: 'mon-card-main' },
        top.length ? h('div', { class: 'mon-card-top' }, top) : null,
        partiesLine(t, 'mon-title'),
        // 2列・狭い画面のときだけ出す（1列のときは中央の whenBlock）
        shippingLine(t, 'ship-line'),
        itemsList(t, 'mon-items'),
        assigneeLine(t, 'mon-meta'),
        noteLine(t, 'mon-meta mon-note'),
        isCompleted(t) ? doneStamp(t.id) : null,
      ),
      whenBlock(t),
      // 状態のボタンはカードの右側に置く（仮登録は本登録するまでボタンなし）
      statusBar(t, onChanged, { big: true, confirmBack: true }) ?? h('div', { class: 'mon-side' }, statusPill(t.status)),
    );
  }

  function tick() {
    clock.textContent = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  }
  tick();
  const clockId = window.setInterval(tick, 10_000);
  // 本日・これからの予定は60秒ごとに読み直す（履歴は探したときだけ）
  const refreshId = window.setInterval(() => {
    if (view !== 'closed' && view !== 'docs') void load();
  }, REFRESH_MS);
  // 押した状態を送り終えたら描き直す。続けて送るものがなくなったら読み直す
  const stopSaved = onSaved(
    () => {
      if (view !== 'closed' && view !== 'docs') void load();
    },
    () => current && view !== 'docs' && draw(current),
  );
  await load();
  return () => {
    stopSaved();
    clearInterval(clockId);
    clearInterval(refreshId);
    clearTimeout(idleTimer);
    closeDoc();
    document.body.classList.remove('monitor-mode');
  };
}
