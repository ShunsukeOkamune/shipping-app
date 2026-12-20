// タスクの表示とAPI呼び出しの共通部分。種別・状態の名前と工程のルールは GAS 側と同じものを使う。
import type { TaskItem, TaskStatus, TaskType } from '../../gas/src/core/types';
import {
  canCancel,
  FLOWS,
  isClosed,
  isCompleted,
  nextStatuses,
  selectableStatuses,
  STATUS_LABELS,
  TYPE_LABELS,
} from '../../gas/src/core/workflow';
import { ApiError, call } from './api';
import { deptName, state } from './state';
import { confirmDialog, h, toast } from './ui';

export { canCancel, FLOWS, isClosed, isCompleted, nextStatuses, selectableStatuses, STATUS_LABELS, TYPE_LABELS };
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
  today: string;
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

/** 見出し：受注出荷は取引先、ほかは件名（取引先があれば添える） */
export function taskHeading(t: TaskView): string {
  if (t.type === 'order') return t.customerName || t.title || '（取引先なし）';
  return t.title || t.customerName || '（件名なし）';
}

/** 入り量あり：ミカン 5kg×10（5梱包）／なし：苗木 10本（予備1） */
export function itemText(i: TaskItem): string {
  const amount = i.packSize ? `${i.packSize}${i.unit}×${i.quantity}` : i.quantity ? `${i.quantity}${i.unit}` : i.unit;
  const extra = [i.packageCount ? `${i.packageCount}梱包` : '', i.spare ? `予備${i.spare}` : ''].filter(Boolean).join('・');
  return `${i.itemName}${amount ? ` ${amount}` : ''}${extra ? `（${extra}）` : ''}`;
}

/** ボタンの文言：「梱包済にする」など */
export function advanceLabel(to: TaskStatus): string {
  return `${STATUS_LABELS[to]}にする`;
}

export function statusPill(s: TaskStatus): HTMLElement {
  return h('span', { class: `pill st-${s}` }, STATUS_LABELS[s]);
}

export function typeBadge(t: TaskType): HTMLElement | null {
  return t === 'order' ? null : h('span', { class: `badge type-${t}` }, t === 'own' ? '自社出荷' : '作業');
}

export function deptBadge(id: string): HTMLElement {
  return h('span', { class: 'dept', style: `--dept:${deptColor(id)}` }, deptName(id));
}

// ---------- 「自分の部門だけ」の切り替え（端末に記憶） ----------

const MINE_KEY = 'shipping.mineOnly';

export function mineOnly(): boolean {
  return localStorage.getItem(MINE_KEY) === '1';
}

export function setMineOnly(v: boolean): void {
  localStorage.setItem(MINE_KEY, v ? '1' : '0');
}

/** 自分の部門だけにするときの絞り込み（兼務の人は複数部門） */
export function filterMine(tasks: TaskView[]): TaskView[] {
  if (!mineOnly()) return tasks;
  const mine = state.me?.departments ?? [];
  return tasks.filter((t) => mine.includes(t.department));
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

/** 保存中の状態（自動更新で古い表示に戻らないように、一覧の表示に重ねる） */
const pending = new Map<string, TaskStatus>();
const queues = new Map<string, Promise<void>>();

/** 終わりにした直後で、次に描くときに「済」のハンコを押す動きを付けるタスク */
const justStamped = new Set<string>();

/** 保存中の状態を重ねた一覧 */
export function applyPending(list: TaskView[]): TaskView[] {
  return list.map((t) => {
    const s = pending.get(t.id);
    return s ? { ...t, status: s } : t;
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
/** 「元に戻す」付きのお知らせ */
export function toastUndo(message: string, undo: () => void, ms = 10_000): void {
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

// ---------- 一覧の1件 ----------

export function taskCard(t: TaskView, today: string, onChanged: OnChanged): HTMLElement {
  const late = !isClosed(t) && t.shipDate < today;
  const meta = [
    t.shipToName ? `送り先：${t.shipToName}` : '',
    t.shippingMethod ? methodName(t.shippingMethod) : '',
    t.assignees.length ? `担当：${t.assignees.map(staffName).join('・')}` : '',
  ].filter(Boolean);
  return h(
    'article',
    {
      class: `task-card${isClosed(t) ? ' is-closed' : ''}${late ? ' is-late' : ''}`,
      style: `--dept:${deptColor(t.department)}`,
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
        h('span', { class: `task-date${late ? ' late' : ''}` }, late ? `${fmtDate(t.shipDate)} 遅れ` : fmtDate(t.shipDate)),
      ),
      statusPill(t.status),
    ),
    h('h3', { class: 'task-title' }, taskHeading(t)),
    t.items.length ? h('ul', { class: 'task-items' }, t.items.map((i) => h('li', {}, itemText(i)))) : null,
    meta.length ? h('p', { class: 'task-meta' }, meta.join('　')) : null,
    t.fieldNote ? h('p', { class: 'task-note' }, t.fieldNote) : null,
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
 */
export function stickyPlaces(name: string) {
  const key = `shipping.sticky.${name}`;
  const shown = new Map<string, string>();
  let kept: Record<string, string> = {};
  try {
    kept = JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, string>;
  } catch {
    kept = {};
  }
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
    /** 押されたカードの今の場所を覚える */
    keep(id: string) {
      const p = shown.get(id);
      if (p === undefined || kept[id] !== undefined) return;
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

/** 画面が見えている間だけ、一定間隔で読み直す。戻り値で止める */
export function autoRefresh(fn: () => void, ms = 30_000): () => void {
  const tick = () => {
    if (document.visibilityState === 'visible') fn();
  };
  const id = window.setInterval(tick, ms);
  const onVisible = () => {
    if (document.visibilityState === 'visible') fn();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
