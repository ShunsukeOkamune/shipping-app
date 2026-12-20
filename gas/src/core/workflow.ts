// 種別ごとの工程と、状態を変える・1段戻す・キャンセルするときのルール。GASに依存しない。
// 2026-12-20 岡宗さんの確認で、状態は「未着手→作業中→完了→出荷済み」に統一した（docs/notes.md）。
import type { TaskStatus, TaskType } from './types';

/** 種別の名前（2026-12-21 岡宗さんの指示で「受注・社内注文・業務タスク」に変更） */
export const TYPE_LABELS: Record<TaskType, string> = {
  order: '受注',
  own: '社内注文',
  work: '業務タスク',
};

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: '未着手',
  doing: '作業中',
  done: '完了',
  shipped: '出荷済み',
  cancelled: 'キャンセル',
  draft: '仮登録',
};

/** 種別ごとの工程の並び（キャンセルは含まない）。作業タスクは出荷しないので「完了」まで */
export const FLOWS: Record<TaskType, TaskStatus[]> = {
  order: ['todo', 'doing', 'done', 'shipped'],
  own: ['todo', 'doing', 'done', 'shipped'],
  work: ['todo', 'doing', 'done'],
};

/** 登録したときの最初の状態 */
export const INITIAL_STATUS: Record<TaskType, TaskStatus> = {
  order: 'todo',
  own: 'todo',
  work: 'todo',
};

/** 以前の状態名（段階2前半）を今の状態に読み替える */
const LEGACY: Record<string, TaskStatus> = {
  review: 'todo',
  confirmed: 'todo',
  preparing: 'doing',
  packed: 'done',
};

export function normalizeStatus(s: string): TaskStatus {
  return LEGACY[s] ?? (s as TaskStatus);
}

export function isTaskType(v: unknown): v is TaskType {
  return v === 'order' || v === 'own' || v === 'work';
}

export function isStatus(v: unknown): v is TaskStatus {
  return typeof v === 'string' && v in STATUS_LABELS;
}

type TaskLike = { type: TaskType; status: TaskStatus };

/** 工程の最後の状態（出荷は「出荷済み」、作業は「完了」） */
export function finalStatus(type: TaskType): TaskStatus {
  const flow = FLOWS[type];
  return flow[flow.length - 1];
}

/** 完了扱い（完了者・完了日時を記録する状態）：工程の最後 */
export function isCompleted(t: TaskLike): boolean {
  return t.status === finalStatus(t.type);
}

/** 終わったもの：工程の最後か、キャンセル */
export function isClosed(t: TaskLike): boolean {
  return t.status === 'cancelled' || isCompleted(t);
}

/** 選べる状態（工程の中ならどれでも選べる。キャンセル中・仮登録は選べない） */
export function selectableStatuses(t: TaskLike): TaskStatus[] {
  return t.status === 'cancelled' || t.status === 'draft' ? [] : FLOWS[t.type];
}

/** 次の状態の候補（現場モニターの「〇〇にする」ボタン） */
export function nextStatuses(type: TaskType, status: TaskStatus): TaskStatus[] {
  const flow = FLOWS[type];
  const i = flow.indexOf(status);
  if (i < 0 || i === flow.length - 1) return [];
  return [flow[i + 1]];
}

export function canCancel(t: TaskLike): boolean {
  return t.status === 'draft' || (FLOWS[t.type].includes(t.status) && !isCompleted(t));
}

/**
 * 1段戻したときの状態。戻せなければ null。
 * キャンセルは、キャンセルする前の状態（cancelledFrom）に戻す。
 */
export function previousStatus(t: TaskLike, opts: { cancelledFrom?: TaskStatus | null } = {}): TaskStatus | null {
  if (t.status === 'cancelled') {
    const from = opts.cancelledFrom;
    return from && (FLOWS[t.type].includes(from) || from === 'draft') ? from : null;
  }
  const flow = FLOWS[t.type];
  const i = flow.indexOf(t.status);
  return i > 0 ? flow[i - 1] : null;
}

/**
 * 仮登録を出す日：受注日、なければ登録した日（日本時間）。
 * この日のカレンダーに載せ、この日から本登録するまで毎日「本日」に出す
 */
export function draftDate(t: { orderDate: string; createdAt: string }): string {
  if (isDateString(t.orderDate)) return t.orderDate;
  return t.createdAt ? jstDate(new Date(t.createdAt)) : '';
}

/** 予定日を過ぎて終わっていないもの（仮登録は含めない） */
export function isLate(t: TaskLike & { shipDate: string }, today: string): boolean {
  return t.status !== 'draft' && !isClosed(t) && !!t.shipDate && t.shipDate < today;
}

/**
 * 並び順の値。手で並べ替えたものは 1, 2, 3…、まだ並べ替えていないものは登録した時刻（ミリ秒）なので、
 * 新しく登録したものは同じ日付のまとまりの一番下に入る（2026-12-21 岡宗さんの指示）
 */
export function orderKey(t: { sortKey?: number; createdAt: string }): number {
  if (t.sortKey) return t.sortKey;
  const ms = Date.parse(t.createdAt);
  return Number.isNaN(ms) ? 0 : ms;
}

export function byOrder(a: { sortKey?: number; createdAt: string }, b: { sortKey?: number; createdAt: string }): number {
  return orderKey(a) - orderKey(b) || a.createdAt.localeCompare(b.createdAt);
}

/** 日本時間の日付（YYYY-MM-DD） */
export function jstDate(d: Date): string {
  const t = new Date(d.getTime() + 9 * 3_600_000);
  return t.toISOString().slice(0, 10);
}

export function isDateString(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
