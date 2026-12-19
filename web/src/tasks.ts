// タスクの表示とAPI呼び出しの共通部分。種別・状態の名前と工程のルールは GAS 側と同じものを使う。
import type { TaskItem, TaskStatus, TaskType } from '../../gas/src/core/types';
import {
  canCancel,
  FLOWS,
  isClosed,
  nextStatuses,
  STATUS_LABELS,
  TYPE_LABELS,
} from '../../gas/src/core/workflow';
import { ApiError, call } from './api';
import { deptName, state } from './state';
import { confirmDialog, h, toast } from './ui';

export { canCancel, FLOWS, isClosed, nextStatuses, STATUS_LABELS, TYPE_LABELS };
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
  shipTo: string;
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

/** ゆず 10kg（梱包2・予備1） */
export function itemText(i: TaskItem): string {
  const qty = i.quantity ? `${i.quantity}${i.unit}` : i.unit;
  const extra = [i.packageCount ? `梱包${i.packageCount}` : '', i.spare ? `予備${i.spare}` : ''].filter(Boolean).join('・');
  return `${i.itemName}${qty ? ` ${qty}` : ''}${extra ? `（${extra}）` : ''}`;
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

export type TransitionAction = 'advance' | 'back' | 'cancel';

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
 * 進めるボタン。押すとすぐ進め、数秒間「元に戻す」を出す（押し間違いに備える）。
 * onChanged は一覧の読み直しなどに使う。
 */
export function advanceButtons(t: TaskView, onChanged: () => void, opts: { big?: boolean } = {}): HTMLElement | null {
  const options = nextStatuses(t.type, t.status);
  if (!options.length) return null;
  return h(
    'div',
    { class: 'advance' },
    options.map((to, i) =>
      h(
        'button',
        {
          type: 'button',
          class: `btn ${i === 0 ? 'primary' : ''} ${opts.big ? 'big' : ''} st-btn-${to}`,
          onclick: async (ev: Event) => {
            ev.stopPropagation();
            const btn = ev.currentTarget as HTMLButtonElement;
            btn.disabled = true;
            const r = await transition(t, 'advance', to);
            btn.disabled = false;
            if (r) {
              toastUndo(`${taskHeading(t)}：${STATUS_LABELS[to]}にしました`, r, onChanged);
            }
            onChanged();
          },
        },
        advanceLabel(to),
      ),
    ),
  );
}

let undoTimer = 0;
/** 「元に戻す」付きのお知らせ */
export function toastUndo(message: string, changed: TaskView, onChanged: () => void): void {
  document.getElementById('undo-bar')?.remove();
  const bar = h(
    'div',
    { id: 'undo-bar', class: 'undo-bar', role: 'status' },
    h('span', {}, message),
    h(
      'button',
      {
        class: 'btn small',
        onclick: async () => {
          bar.remove();
          const r = await transition(changed, 'back');
          if (r) toast(`${STATUS_LABELS[r.status]}に戻しました`);
          onChanged();
        },
      },
      '元に戻す',
    ),
  );
  document.body.append(bar);
  clearTimeout(undoTimer);
  undoTimer = window.setTimeout(() => bar.remove(), 10_000);
}

/** キャンセルの確認つき操作 */
export async function cancelTask(t: TaskView): Promise<TaskView | null> {
  const ok = await confirmDialog(
    `「${taskHeading(t)}」をキャンセルにしますか？\n間違えた場合は詳細画面の「1段戻す」で元に戻せます。`,
    'キャンセルにする',
    true,
  );
  if (!ok) return null;
  return transition(t, 'cancel');
}

// ---------- 一覧の1件 ----------

export function taskCard(t: TaskView, today: string, onChanged: () => void): HTMLElement {
  const late = !isClosed(t.status) && t.shipDate < today;
  const meta = [
    t.shippingMethod ? methodName(t.shippingMethod) : '',
    t.assignees.length ? `担当：${t.assignees.map(staffName).join('・')}` : '',
  ].filter(Boolean);
  return h(
    'article',
    {
      class: `task-card${isClosed(t.status) ? ' is-closed' : ''}${late ? ' is-late' : ''}`,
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
    advanceButtons(t, onChanged),
  );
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
