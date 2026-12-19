// 種別ごとの工程と、状態を進める・1段戻す・キャンセルするときのルール。GASに依存しない。
import type { TaskStatus, TaskType } from './types';

export const TYPE_LABELS: Record<TaskType, string> = {
  order: '受注出荷',
  own: '自社出荷',
  work: '作業タスク',
};

export const STATUS_LABELS: Record<TaskStatus, string> = {
  review: '要確認',
  confirmed: '受注確定',
  preparing: '準備中',
  packed: '梱包済',
  shipped: '発送済',
  todo: '未着手',
  doing: '作業中',
  done: '完了',
  cancelled: 'キャンセル',
};

/** 種別ごとの工程の並び（キャンセルは含まない） */
export const FLOWS: Record<TaskType, TaskStatus[]> = {
  order: ['review', 'confirmed', 'preparing', 'packed', 'shipped'],
  own: ['preparing', 'packed', 'shipped'],
  work: ['todo', 'doing', 'done'],
};

/** 手入力で登録したときの最初の状態（要確認は段階5の自動取り込みで使う） */
export const INITIAL_STATUS: Record<TaskType, TaskStatus> = {
  order: 'confirmed',
  own: 'preparing',
  work: 'todo',
};

export function isTaskType(v: unknown): v is TaskType {
  return v === 'order' || v === 'own' || v === 'work';
}

export function isStatus(v: unknown): v is TaskStatus {
  return typeof v === 'string' && v in STATUS_LABELS;
}

/** 発送済・完了・キャンセル（それ以上進まない状態） */
export function isClosed(status: TaskStatus): boolean {
  return status === 'shipped' || status === 'done' || status === 'cancelled';
}

/** 完了扱い（完了者・完了日時を記録する状態） */
export function isCompleted(status: TaskStatus): boolean {
  return status === 'shipped' || status === 'done';
}

/** 次の状態の候補。作業タスクの未着手からは、作業中を飛ばして完了にもできる */
export function nextStatuses(type: TaskType, status: TaskStatus): TaskStatus[] {
  const flow = FLOWS[type];
  const i = flow.indexOf(status);
  if (i < 0 || i === flow.length - 1) return [];
  if (type === 'work' && status === 'todo') return ['doing', 'done'];
  return [flow[i + 1]];
}

export function canCancel(type: TaskType, status: TaskStatus): boolean {
  return FLOWS[type].includes(status) && !isCompleted(status);
}

/**
 * 1段戻したときの状態。戻せなければ null。
 * - キャンセルは、キャンセルする前の状態（cancelledFrom）に戻す
 * - 作業タスクの完了は、作業中を経ていれば（開始日があれば）作業中、なければ未着手に戻す
 * - 手入力の受注出荷は受注確定から始まるので、受注確定より前（要確認）には戻さない
 */
export function previousStatus(
  type: TaskType,
  status: TaskStatus,
  opts: { startDate?: string; cancelledFrom?: TaskStatus | null } = {},
): TaskStatus | null {
  if (status === 'cancelled') {
    const from = opts.cancelledFrom;
    return from && FLOWS[type].includes(from) && !isCompleted(from) ? from : null;
  }
  if (type === 'work' && status === 'done') return opts.startDate ? 'doing' : 'todo';
  const flow = FLOWS[type];
  const i = flow.indexOf(status);
  if (i <= 0) return null;
  const prev = flow[i - 1];
  if (prev === 'review') return null;
  return prev;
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
