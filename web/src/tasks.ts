// タスクの表示とAPI呼び出しの共通部分。種別・状態の名前と工程のルールは GAS 側と同じものを使う。
import { NS } from './ns';
import { itemShortText } from '../../gas/src/core/calendar';
import { circled, deliveryParts, deliveryText, md } from '../../gas/src/core/shipping';
import { COMMON_DEPARTMENT, type TaskItem, type TaskStatus, type TaskType, type Visibility } from '../../gas/src/core/types';
import { byOrder, isDueSoon, workTimeText } from '../../gas/src/core/due';
import {
  canCancel,
  draftDate,
  FLOWS,
  isClosed,
  isCompleted,
  isLate,
  nextStatuses,
  selectableStatuses,
  STATUS_LABELS,
  TYPE_LABELS,
} from '../../gas/src/core/workflow';
import { ApiError, call } from './api';
import { deptName, state } from './state';
import { confirmDialog, h, swipeToDismiss, toast } from './ui';

export { byOrder, canCancel, draftDate, FLOWS, isClosed, isCompleted, isLate, nextStatuses, selectableStatuses, STATUS_LABELS, TYPE_LABELS };
export type { TaskItem, TaskStatus, TaskType };

export interface TaskView {
  id: string;
  type: TaskType;
  title: string;
  department: string;
  status: TaskStatus;
  shipDate: string;
  startDate: string;
  deliveryDate: string;
  orderDate: string;
  customerName: string;
  shipToName: string;
  shippingMethod: string;
  deliveryTime: string;
  /** 業務タスクの「何時から」 */
  startTime?: string;
  /** private は「関係者だけ」、self は「自分だけ」 */
  visibility?: Visibility;
  sortKey: number;
  assignees: string[];
  channel: string;
  sourceLink: string;
  fieldNote: string;
  createdBy: string;
  createdAt: string;
  completedBy: string;
  completedAt: string;
  updatedAt: string;
  version: number;
  items: TaskItem[];
}

export interface TaskList {
  /** 未確認のお知らせの数 */
  unread?: number;
  today: string;
  /** 明日の日付（本日の画面だけ。tasks に明日の分も入っている） */
  tomorrow?: string;
  truncated: boolean;
  tasks: TaskView[];
}

export const CHANNEL_LABELS: Record<string, string> = {
  phone: '電話',
  fax: 'FAX',
  mail: 'メール',
  line: 'LINE',
  messenger: 'Messenger',
  other: 'その他',
};

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

/** 2026-12-20 → 12/20(日) */
export function fmtDate(d: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d || '';
  const [, m, day] = d.split('-').map(Number);
  const w = new Date(`${d}T00:00:00+09:00`).getDay();
  return `${m}/${day}(${WEEK[w]})`;
}

/** ISO日時 → 12/20 14:05 */
export function fmtDateTime(iso: string): string {
  if (!iso) return '';
  const t = new Date(new Date(iso).getTime() + 9 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`;
}

export function staffName(id: string): string {
  return state.masters?.staff.find((s) => s.id === id)?.name ?? id;
}

export function methodName(id: string): string {
  return state.masters?.shippingMethods.find((m) => m.id === id)?.name ?? id;
}

export function deptColor(id: string): string {
  return state.masters?.departments.find((d) => d.id === id)?.color ?? '#9e9e9e';
}

/** 見出し：受注は注文主、ほかは件名 */
export function taskHeading(t: TaskView): string {
  if (t.type === 'order') return t.customerName || t.title || '（注文主なし）';
  return t.title || t.customerName || '（件名なし）';
}

/** 入り量あり：ミカン 5kg×10（5梱包）／なし：苗木 10本（予備1） */
export function itemText(i: TaskItem): string {
  const extra = [i.packageCount ? `${i.packageCount}梱包` : '', i.spare ? `予備${i.spare}` : ''].filter(Boolean).join('・');
  return `${itemShortText(i)}${extra ? `（${extra}）` : ''}`;
}

/** ボタンの文言：「梱包済にする」など */
export function advanceLabel(to: TaskStatus): string {
  return `${STATUS_LABELS[to]}にする`;
}

export function statusPill(s: TaskStatus): HTMLElement {
  return h('span', { class: `pill st-${s}` }, STATUS_LABELS[s]);
}

export function typeBadge(t: TaskType): HTMLElement | null {
  return t === 'order' ? null : h('span', { class: `badge type-${t}` }, t === 'own' ? '社内注文' : '業務');
}

export const VISIBILITY_LABELS: Record<Visibility, string> = { '': '全員', private: '関係者だけ', self: '自分だけ' };

/** 「関係者だけ」「自分だけ」の印 */
export function privateBadge(t: TaskView): HTMLElement | null {
  return t.visibility ? h('span', { class: 'badge private' }, `🔒 ${VISIBILITY_LABELS[t.visibility]}`) : null;
}

export function deptBadge(id: string): HTMLElement {
  return h('span', { class: 'dept', style: `--dept:${deptColor(id)}` }, deptName(id));
}

// ---------- 「自分の部門だけ」の切り替え（端末に記憶） ----------

const MINE_KEY = `${NS}mineOnly`;

export function mineOnly(): boolean {
  return localStorage.getItem(MINE_KEY) === '1';
}

export function setMineOnly(v: boolean): void {
  localStorage.setItem(MINE_KEY, v ? '1' : '0');
}

/** 自分の部門だけにするときの絞り込み（兼務の人は複数部門）。「共通」は全員に見せる */
export function filterMine(tasks: TaskView[]): TaskView[] {
  if (!mineOnly()) return tasks;
  const mine = state.me?.departments ?? [];
  return tasks.filter((t) => t.department === COMMON_DEPARTMENT || mine.includes(t.department));
}

export function mineToggle(onChange: () => void): HTMLElement {
  const input = h('input', { type: 'checkbox' }) as HTMLInputElement;
  input.checked = mineOnly();
  input.addEventListener('change', () => {
    setMineOnly(input.checked);
    onChange();
  });
  return h('label', { class: 'check small' }, input, '自分の部門だけ');
}

// ---------- 工程の変更 ----------

export type TransitionAction = 'set' | 'advance' | 'back' | 'cancel';

export async function transition(
  t: TaskView,
  action: TransitionAction,
  to?: TaskStatus,
): Promise<TaskView | null> {
  try {
    return await call<TaskView>('tasks.transition', { id: t.id, action, to, from: t.status }, { write: true });
  } catch (e) {
    toast(e instanceof ApiError ? e.message : '変更できませんでした', 'error');
    return null;
  }
}

/**
 * onChanged には変更後のタスクを渡す（失敗したときは何も渡さないので、読み直す）。
 */
export type OnChanged = (updated?: TaskView) => void;

// ---------- 状態の横並びボタン ----------
// 押した瞬間に画面を変え、保存は裏で行う（GAS の応答に2〜3秒かかるため待たせない）。
// 保存に失敗したら元の表示に戻してお知らせする。
// 同じタスクを続けて押したときは、押した順に1つずつ保存する。

/** 保存中の状態と並び順（自動更新で古い表示に戻らないように、一覧の表示に重ねる） */
const pending = new Map<string, TaskStatus>();
const pendingKeys = new Map<string, number>();
const queues = new Map<string, Promise<void>>();

/** 終わりにした直後で、次に描くときに「済」のハンコを押す動きを付けるタスク */
const justStamped = new Set<string>();

/** 変更画面で保存した内容。一覧がまだ古い版を持っている間だけ、これを代わりに出す */
const edited = new Map<string, TaskView>();
export function setEdited(id: string, t: TaskView | null): void {
  if (t) edited.set(id, t);
  else edited.delete(id);
}

/** 保存中の変更・状態・並び順を重ねた一覧 */
export function applyPending(list: TaskView[]): TaskView[] {
  return list.map((x) => {
    const e = edited.get(x.id);
    const t = e && x.version < e.version ? e : x;
    const s = pending.get(t.id);
    const k = pendingKeys.get(t.id);
    return s || k ? { ...t, status: s ?? t.status, sortKey: k ?? t.sortKey } : t;
  });
}

/** 一覧の並び：仮登録・出荷予定日・時刻の早い順・並べ替えた順（サーバーと同じ） */
export function compareTasks(a: TaskView, b: TaskView): number {
  const rank = (t: TaskView) => (t.status === 'draft' ? 0 : 1);
  return rank(a) - rank(b) || a.shipDate.localeCompare(b.shipDate) || byOrder(a, b);
}

/**
 * 並べ替えた順を保存する（全員の画面で同じ順になる）。表示はすぐ変え、保存は裏で行う。
 * 手で並べたものは 1, 2, 3… にする（core/workflow.ts の orderKey）。
 * 時刻のあるカードは早い順が優先なので、置いた場所と変わるときはお知らせする
 */
export function saveOrder(ids: string[], tasks: TaskView[], redraw: () => void): void {
  ids.forEach((id, i) => pendingKeys.set(id, i + 1));
  const group = applyPending(tasks.filter((t) => ids.includes(t.id))).sort(byOrder);
  if (group.some((t, i) => t.id !== ids[i])) toast('時間の決まっているカードは、早い順に自動で上に並びます');
  redraw();
  call('tasks.reorder', { ids }, { write: true })
    .catch((e: unknown) => {
      ids.forEach((id) => pendingKeys.delete(id));
      toast(e instanceof ApiError ? e.message : '並び順を保存できませんでした', 'error');
      redraw();
    })
    .then(() => {
      // あとから別の並べ替えをしていなければ外す。サーバーの値も同じなので、次の読み込みでも順は変わらない
      ids.forEach((id, i) => {
        if (pendingKeys.get(id) === i + 1) pendingKeys.delete(id);
      });
    });
}

export function setStatus(
  t: TaskView,
  to: TaskStatus,
  onChanged: OnChanged,
  opts: { undo?: boolean; undoMs?: number } = {},
): void {
  const from = t.status;
  if (from === to) return;
  pending.set(t.id, to);
  // 終わりにした直後の1回だけ、「済」のハンコを押す動きを付ける
  if (isClosed({ ...t, status: to })) justStamped.add(t.id);
  else justStamped.delete(t.id);
  onChanged({ ...t, status: to });
  if (opts.undo !== false) {
    toastUndo(
      `${taskHeading(t)}：${STATUS_LABELS[to]}にしました`,
      () => setStatus({ ...t, status: to }, from, onChanged, { undo: false }),
      opts.undoMs,
    );
  } else {
    toast(`${STATUS_LABELS[to]}に戻しました`);
  }
  const prev = queues.get(t.id) ?? Promise.resolve();
  const job = prev.then(async () => {
    try {
      const r = await call<TaskView>('tasks.transition', { id: t.id, action: 'set', to, from }, { write: true });
      // あとから別の状態を押していなければ、保存された内容で表示し直す
      if (pending.get(t.id) === to) {
        pending.delete(t.id);
        onChanged(r);
      }
    } catch (e) {
      pending.delete(t.id);
      document.getElementById('undo-bar')?.remove();
      toast(e instanceof ApiError ? e.message : '保存できませんでした。もう一度押してください', 'error');
      onChanged(); // 最新を読み直す
    }
  });
  queues.set(t.id, job);
  void job.finally(() => {
    if (queues.get(t.id) === job) queues.delete(t.id);
  });
}

/** 状態を横並びのボタンで選ぶ。今の状態が色付きになる */
export function statusBar(
  t: TaskView,
  onChanged: OnChanged,
  opts: { big?: boolean; confirmBack?: boolean; undoMs?: number } = {},
): HTMLElement | null {
  const options = selectableStatuses(t);
  if (!options.length) return null;
  return h(
    'div',
    { class: `status-bar${opts.big ? ' big' : ''}`, role: 'group', 'aria-label': '状態を選ぶ' },
    options.map((s) =>
      h(
        'button',
        {
          type: 'button',
          class: `seg st-${s}${s === t.status ? ' active' : ''}`,
          'aria-pressed': s === t.status ? 'true' : 'false',
          onclick: async (ev: Event) => {
            ev.stopPropagation();
            if (s === t.status) return;
            // 現場モニターは、前の状態に戻すときだけ確認する（進めるときはすぐ変える）
            const flow = FLOWS[t.type];
            const back = flow.indexOf(s) < flow.indexOf(t.status);
            if (
              opts.confirmBack &&
              back &&
              !(await confirmDialog(`「${taskHeading(t)}」を\n「${STATUS_LABELS[s]}」に戻しますか？`, `${STATUS_LABELS[s]}に戻す`))
            ) {
              return;
            }
            setStatus(t, s, onChanged, { undoMs: opts.undoMs });
          },
        },
        STATUS_LABELS[s],
      ),
    ),
  );
}

let undoTimer = 0;
/** 「元に戻す」付きのお知らせ。5秒で消える（左右にはじいても消せる） */
export function toastUndo(message: string, undo: () => void, ms = 5_000): void {
  document.getElementById('undo-bar')?.remove();
  const bar = h(
    'div',
    { id: 'undo-bar', class: 'undo-bar', role: 'status' },
    h('span', {}, message),
    h(
      'button',
      {
        class: 'btn small',
        onclick: () => {
          bar.remove();
          undo();
        },
      },
      '元に戻す',
    ),
  );
  swipeToDismiss(bar, () => bar.remove());
  document.body.append(bar);
  clearTimeout(undoTimer);
  undoTimer = window.setTimeout(() => bar.remove(), ms);
}

/** キャンセルの確認つき操作 */
export async function cancelTask(t: TaskView): Promise<TaskView | null> {
  const ok = await confirmDialog(
    `「${taskHeading(t)}」をキャンセルにしますか？\n間違えた場合は詳細画面の「キャンセルを取り消す」で元に戻せます。`,
    'キャンセルにする',
    true,
  );
  if (!ok) return null;
  return transition(t, 'cancel');
}

// ---------- カードの中身（スマホ・現場モニター共通。2026-12-21 岡宗さんの指示） ----------
// 「注」注文主または件名　「納」納品先
// ヤマト 12/22 14-16着（モニターの1列表示では、カードの中央に大きく出す）
// ①品目1 ②品目2 …
// 担当：〇〇
// 備考：…

/** 1行目。業務タスクは件名だけ（注・納の印がないので見分けやすい） */
export function partiesLine(t: TaskView, cls: string): HTMLElement {
  const part = (mark: string | null, text: string) =>
    h('span', { class: 'party' }, mark ? h('span', { class: 'party-tag' }, mark) : null, text);
  if (t.type === 'work') return h('h3', { class: cls }, part(null, taskHeading(t)));
  return h('h3', { class: cls }, part('注', taskHeading(t)), t.shipToName ? part('納', t.shipToName) : null);
}

/** 品目。頭に①②…を付ける */
export function itemsList(t: TaskView, cls: string): HTMLElement | null {
  if (!t.items.length) return null;
  return h(
    'ol',
    { class: cls },
    t.items.map((i, n) => h('li', {}, h('span', { class: 'item-no' }, circled(n + 1)), itemText(i))),
  );
}

const methodLabel = (t: TaskView) => (t.shippingMethod ? methodName(t.shippingMethod) : '');

/** 出荷方法（納品日・時間指定）か、業務タスクの時間。品目の上に、注文主と同じ大きさで出す（2026-12-23 岡宗さんの指示） */
export function shippingLine(t: TaskView, cls: string): HTMLElement | null {
  if (t.type !== 'work') return h('p', { class: cls }, deliveryText(t, methodLabel(t)));
  const time = workTimeText(t);
  return time ? h('p', { class: cls }, time) : null;
}

/** 現場モニターのカード中央に大きく出す、出荷方法・日付・時間。上の段に方法と日付、下の段に時間（なければ日付） */
export function whenBlock(t: TaskView): HTMLElement | null {
  const work = t.type === 'work';
  if (work && !workTimeText(t)) return null;
  // 「何時から何時まで」は長いので、少し小さい字で1行に収める
  const range = work && !!t.startTime && !!t.deliveryTime;
  const p = work
    ? { date: md(t.shipDate), time: range ? workTimeText(t) : t.startTime || t.deliveryTime, mark: range ? '' : t.startTime ? 'から' : 'まで' }
    : deliveryParts(t);
  const method = work ? '' : methodLabel(t) || '未定';
  const main = p.time || p.date;
  const sub = [method, p.time ? p.date : ''].filter(Boolean).join(' ');
  return h(
    'div',
    { class: 'mon-when' },
    sub ? h('span', { class: 'mon-when-sub' }, sub) : null,
    main ? h('strong', { class: `mon-when-main${range ? ' range' : ''}` }, main, p.mark ? h('small', {}, p.mark) : null) : null,
  );
}

export function assigneeLine(t: TaskView, cls: string): HTMLElement | null {
  return t.assignees.length && t.visibility !== 'self' ? h('p', { class: cls }, `担当：${t.assignees.map(staffName).join('・')}`) : null;
}

export function noteLine(t: TaskView, cls: string): HTMLElement | null {
  return t.fieldNote ? h('p', { class: cls }, `備考：${t.fieldNote}`) : null;
}

/** カードの日付：仮登録は出荷予定日（未定）、遅れは「遅れ」 */
export function cardDate(t: TaskView, today: string): string {
  if (t.status === 'draft') return t.shipDate ? `出荷予定 ${fmtDate(t.shipDate)}` : '出荷予定日 未定';
  return isLate(t, today) ? `${fmtDate(t.shipDate)} 遅れ` : fmtDate(t.shipDate);
}

/** 期限の時刻まで4時間を切った（過ぎた）、終わっていないもの。カードを赤くする */
export function isUrgent(t: TaskView): boolean {
  return !isClosed(t) && isDueSoon(t, new Date());
}

// ---------- 一覧の1件 ----------

export function taskCard(t: TaskView, today: string, onChanged: OnChanged): HTMLElement {
  const late = isLate(t, today);
  return h(
    'article',
    {
      class: `task-card${isClosed(t) ? ' is-closed' : ''}${late ? ' is-late' : ''}${t.status === 'draft' ? ' is-draft' : ''}${isUrgent(t) ? ' is-urgent' : ''}`,
      style: `--dept:${deptColor(t.department)}`,
      'data-id': t.id,
      onclick: () => {
        location.hash = `#/task/${t.id}`;
      },
    },
    h(
      'div',
      { class: 'task-top' },
      h(
        'div',
        { class: 'task-head' },
        deptBadge(t.department),
        typeBadge(t.type),
        privateBadge(t),
        h('span', { class: `task-date${late ? ' late' : ''}` }, cardDate(t, today)),
      ),
      statusPill(t.status),
    ),
    partiesLine(t, 'task-title'),
    shippingLine(t, 'ship-line'),
    itemsList(t, 'task-items'),
    assigneeLine(t, 'task-meta'),
    noteLine(t, 'task-note'),
    statusBar(t, onChanged),
    // 「済」のハンコ。本日・一覧・履歴（.checklist）の中だけで出す。キャンセルには付けない
    isCompleted(t) ? doneStamp(t.id) : null,
  );
}

/** 「済」のハンコ。終わりにした直後の1回だけ「ポン」の動きを付ける（現場モニターでも使う） */
export function doneStamp(id: string): HTMLElement {
  const pop = justStamped.delete(id);
  return h('span', { class: `done-stamp${pop ? ' pop' : ''}`, 'aria-hidden': 'true' }, '済');
}

/**
 * 紙のチェックリストのように、状態を押したカードを元の場所にとどめる（岡宗さんの指示）。
 * 画面に出した場所（欄の名前）を覚えておき、押したカードはその場所に出し続ける。
 * 覚えるのはアプリを開いている間だけ（sessionStorage）。詳細を見て戻っても、自動更新でも動かない。
 * アプリを開き直すと、終わったものは本来の欄にまとまる。
 * 「終わったもの」の欄（closed）と、一覧に出さない印（hide）にはとどめない。元に戻したカードは、すぐ本来の欄に戻す。
 */
export function stickyPlaces(name: string) {
  const key = `${NS}sticky.${name}`;
  const canKeep = (place: string) => place !== 'closed' && place !== 'hide';
  const shown = new Map<string, string>();
  let kept: Record<string, string> = {};
  try {
    kept = JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, string>;
  } catch {
    kept = {};
  }
  // 前の版で「終わったもの」の欄にとどめた記録が残っていれば捨てる
  kept = Object.fromEntries(Object.entries(kept).filter(([, p]) => canKeep(p)));
  return {
    /** 出す場所。押したことのあるカードは、押す前の場所 */
    place(id: string, computed: string): string {
      const p = kept[id] ?? computed;
      shown.set(id, p);
      return p;
    },
    /** 押したことのあるカードか */
    has(id: string): boolean {
      return kept[id] !== undefined;
    },
    /** 覚えた場所をすべて忘れる（アプリを開き直したときと同じ） */
    clear() {
      kept = {};
      sessionStorage.removeItem(key);
    },
    /** 押されたカードの今の場所を覚える */
    keep(id: string) {
      const p = shown.get(id);
      if (p === undefined || !canKeep(p) || kept[id] !== undefined) return;
      kept[id] = p;
      try {
        sessionStorage.setItem(key, JSON.stringify(kept));
      } catch {
        // 保存できなくても、この画面を開いている間は効く
      }
    },
  };
}

/** 一覧の中の1件を、変更後の内容に差し替える */
export function replaceTask(list: TaskView[], updated: TaskView): TaskView[] {
  return list.map((t) => (t.id === updated.id ? updated : t));
}

/** 登録・変更を裏で保存し終えたら知らせる（一覧をすぐ読み直すため） */
const CHANGED_EVENT = 'shipping:changed';
export function notifyChanged(): void {
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

/** 画面が見えている間だけ、一定間隔で読み直す。裏の保存が終わったときもすぐ読み直す。戻り値で止める */
export function autoRefresh(fn: () => void, ms = 30_000): () => void {
  const tick = () => {
    if (document.visibilityState === 'visible') fn();
  };
  const id = window.setInterval(tick, ms);
  const onVisible = () => {
    if (document.visibilityState === 'visible') fn();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener(CHANGED_EVENT, fn);
  return () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener(CHANGED_EVENT, fn);
  };
}

// ---------- 登録・変更の裏での保存 ----------
// 「登録する」を押したら通信を待たずに次の画面へ進み、保存は裏で行う（岡宗さんの指示：通信で画面が止まらないように）。
// 保存に失敗したら、入力した内容を残したまま入力画面に戻してお知らせする。

const savingTasks = new Map<string, Promise<unknown>>();

/** このタスクの保存中なら、終わるまで待つ（詳細画面が古い内容を読まないように） */
export function waitSaving(id: string): Promise<unknown> {
  return savingTasks.get(id)?.catch(() => undefined) ?? Promise.resolve();
}

export function trackSaving(id: string, job: Promise<unknown>): void {
  savingTasks.set(id, job);
  void job
    .catch(() => undefined)
    .finally(() => {
      if (savingTasks.get(id) === job) savingTasks.delete(id);
    });
}
