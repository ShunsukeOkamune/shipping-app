// だれに何を知らせるかを決める（docs/handoff.md 10章）。GASに依存しない。
// - 担当者に割り当てられた → 割り当てられた人
// - 出荷予定日・内容が変わった → 担当者
// - 状態が変わった（作業中・作業完了・処理済・戻し・キャンセル） → 担当者・その部門の主担当・登録者
// 自分の操作は自分に知らせない。見られないタスク（共有範囲）のことも知らせない。
import { itemShortText } from './calendar';
import type { PushConfig } from './deps';
import { canSee, hasRole } from './permissions';
import { md } from './shipping';
import type { Staff, Task, TaskItem } from './types';
import { FLOWS, STATUS_LABELS } from './workflow';

export type NoticeKind = 'assigned' | 'changed' | 'status';

/** お知らせ1件（1人分）。Notices シートの1行 */
export interface Notice {
  id: string;
  staffId: string;
  taskId: string;
  kind: string;
  title: string;
  body: string;
  at: string;
  /** 確認した日時。空なら未確認 */
  readAt: string;
}

export interface NoticeDraft {
  staffId: string;
  kind: NoticeKind;
  title: string;
  body: string;
}

export interface TaskChange {
  /** 新しく登録したときは null */
  before: Task | null;
  after: Task;
  items: TaskItem[];
  itemsChanged?: boolean;
  /** 操作した人（現場モニターなら端末） */
  actor: { id: string; name: string };
}

/** 変わったら担当者に知らせる項目。担当者・共有範囲・受付経路・元資料リンクだけの変更では知らせない */
const CHANGE_LABELS: Partial<Record<keyof Task, string>> = {
  shipDate: '予定日',
  deliveryDate: '納品日',
  deliveryTime: '時間',
  startTime: '時間',
  shippingMethod: '出荷方法',
  title: '名前',
  customerName: '名前',
  shipToName: '納品先',
  department: '部門',
  fieldNote: '備考',
};

/** 「山田商店 ミカン 5kg×10 他1件」。住所・電話・備考は入れない（スマホのロック画面に出るため） */
function summary(t: Task, items: TaskItem[]): string {
  const head = t.type === 'order' ? t.customerName || t.title : t.title || t.customerName;
  const first = items[0] ? ` ${itemShortText(items[0])}` : '';
  return `${head}${first}${items.length > 1 ? ` 他${items.length - 1}件` : ''}`;
}

const dateText = (d: string) => (d ? md(d) : '未定');

function changedText(before: Task, after: Task, itemsChanged: boolean): string {
  const parts: string[] = [];
  if (before.shipDate !== after.shipDate) parts.push(`予定日 ${dateText(before.shipDate)}→${dateText(after.shipDate)}`);
  const others = (Object.keys(CHANGE_LABELS) as (keyof Task)[])
    .filter((k) => k !== 'shipDate' && (before[k] ?? '') !== (after[k] ?? ''))
    .map((k) => CHANGE_LABELS[k]!);
  if (itemsChanged) others.push('品目');
  if (others.length) parts.push(`${Array.from(new Set(others)).join('・')}を変更`);
  return parts.join('、');
}

/**
 * Firebaseの画面に出る設定（firebaseConfig）を読む。
 * コピーした形（項目名に引用符がない、前後に const や注釈がある）のままでも読めるようにする。
 */
export function parseWebConfig(raw: string): PushConfig['firebase'] | null {
  const get = (k: string) => new RegExp(`["']?\\b${k}["']?\\s*:\\s*["']([^"']+)["']`).exec(raw)?.[1] ?? '';
  const c = { apiKey: get('apiKey'), projectId: get('projectId'), messagingSenderId: get('messagingSenderId'), appId: get('appId') };
  return Object.values(c).every(Boolean) ? c : null;
}

export function planNotices(c: TaskChange, staff: Staff[]): NoticeDraft[] {
  const { before, after, items, actor } = c;
  const out = new Map<string, NoticeDraft>();
  const name = summary(after, items);
  const can = new Map(staff.filter((s) => s.active && s.id !== actor.id && canSee(after, s)).map((s) => [s.id, s]));
  const add = (ids: string[], kind: NoticeKind, title: string, body: string) => {
    // 1回の操作で、同じ人には1件だけ（先に決めたものを優先）
    for (const id of ids) if (can.has(id) && !out.has(id)) out.set(id, { staffId: id, kind, title, body: `${body}（${actor.name}）` });
  };
  // その部門の主担当。管理者も、その部門に入っていれば主担当として扱う
  const leads = () => staff.filter((s) => hasRole(s.role, 'lead') && s.departments.includes(after.department)).map((s) => s.id);

  // 仮登録からの本登録は、状態の変化としては知らせない
  if (before && before.status !== after.status && before.status !== 'draft') {
    const label = STATUS_LABELS[after.status];
    const flow = FLOWS[after.type];
    const back = after.status !== 'cancelled' && (before.status === 'cancelled' || flow.indexOf(after.status) < flow.indexOf(before.status));
    add([...after.assignees, ...leads(), after.createdBy], 'status', `${back ? `${label}に戻りました` : label}：${name}`, `予定日 ${dateText(after.shipDate)}`);
  }
  const old = before?.assignees ?? [];
  add(
    after.assignees.filter((id) => !old.includes(id)),
    'assigned',
    `担当になりました：${name}`,
    `予定日 ${dateText(after.shipDate)}`,
  );
  if (before) {
    const text = changedText(before, after, !!c.itemsChanged);
    if (text) add(after.assignees, 'changed', `変更：${name}`, text);
  }
  return Array.from(out.values());
}
