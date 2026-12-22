// 部門ごとの共有カレンダー（果樹・山林・緑化）に載せる予定の中身を決める。GASに依存しない（docs/handoff.md 9章、docs/notes.md）。
import type { Task, TaskItem } from './types';
import { deliveryText } from './shipping';
import { draftDate, isClosed, isDateString, STATUS_LABELS } from './workflow';

export interface EventSpec {
  title: string;
  /** 終日予定の初日 YYYY-MM-DD */
  start: string;
  /** 終日予定の最終日 YYYY-MM-DD（この日を含む） */
  end: string;
  description: string;
}

export interface EventContext {
  departmentName: (id: string) => string;
  shippingMethodName: (id: string) => string;
  staffName: (id: string) => string;
  /** アプリのURL（末尾の / あり・なしどちらでもよい）。空なら説明欄にリンクを入れない */
  appUrl: string;
}

/**
 * 入り量あり：ミカン 5kg×10／なし：苗木 10本。入り量・単位・数量はどれも空でもよい（品名だけの品目もある）。
 * 画面の品目の表示（web/src/tasks.ts の itemText）もこれを使う
 */
export function itemShortText(i: Pick<TaskItem, 'itemName' | 'packSize' | 'unit' | 'quantity'>): string {
  const q = i.quantity ? String(i.quantity) : '';
  const amount = i.packSize ? `${i.packSize}${i.unit}${q ? `×${q}` : ''}` : q ? `${q}${i.unit}` : i.unit;
  return `${i.itemName}${amount ? ` ${amount}` : ''}`;
}

function itemLongText(i: TaskItem): string {
  const extra = [i.packageCount ? `${i.packageCount}梱包` : '', i.spare ? `予備${i.spare}` : ''].filter(Boolean).join('・');
  return `${itemShortText(i)}${extra ? `（${extra}）` : ''}`;
}

/** 予定の名前に付ける短い種別（受注は付けない） */
const SHORT_TYPE: Record<Task['type'], string> = { order: '', own: '社内', work: '業務' };

/**
 * calendarEventId の保存形式は「部門ID|予定ID」。部門を変えたら、前の部門のカレンダーから消して新しい方に作るため。
 * 「|」のない古い値は、部門に分ける前の1つのカレンダー（CALENDAR_ID）の予定。
 */
export function parseEventRef(ref: string): { department: string; eventId: string } | null {
  if (!ref) return null;
  const i = ref.indexOf('|');
  return i < 0 ? { department: '', eventId: ref } : { department: ref.slice(0, i), eventId: ref.slice(i + 1) };
}

export function eventRef(department: string, eventId: string): string {
  return eventId ? `${department}|${eventId}` : '';
}

/** 予定の説明欄のリンクから、どのタスクの予定かを読む（備考に別のリンクがあっても、最後の「アプリで開く」だけを見る） */
export function taskIdOf(description: string): string {
  return Array.from(description.matchAll(/アプリで開く：.*?#\/task\/(T\d+)/g)).pop()?.[1] ?? '';
}

/** 詳細画面のURL */
export function taskUrl(appUrl: string, id: string): string {
  if (!appUrl) return '';
  return `${appUrl.replace(/#.*$/, '').replace(/\/?$/, '/')}#/task/${encodeURIComponent(id)}`;
}

/**
 * 予定の中身。カレンダーに載せないとき（キャンセル・予定日なし・関係者だけのタスク）は null。
 * - 名前：［種別］注文主または件名 品目 数量（受注は種別を省く）。終わったものは先頭に「✓」、仮登録は「［仮］」。
 *   部門はカレンダーを部門ごとに分けて色で見分けるので、名前には入れない（2026-12-20 岡宗さんの指示）
 * - 出荷系は出荷予定日の終日予定。作業タスクは予定日の終日予定で、作業中にした日が予定日より前なら、その日から予定日まで
 * - 仮登録は、受注日（なければ登録した日）の終日予定（2026-12-21 岡宗さんの指示）
 * - 説明欄：状態・納品先・出荷方法（納品日・時間指定）・品目・担当・備考・詳細画面へのリンク。金額・住所・電話は載せない
 */
export function eventSpec(task: Task, items: TaskItem[], ctx: EventContext): EventSpec | null {
  if (task.status === 'cancelled' || task.visibility === 'private') return null;
  const draft = task.status === 'draft';
  const day = draft ? draftDate(task) : task.shipDate;
  if (!isDateString(day)) return null;

  const type = SHORT_TYPE[task.type] ? `［${SHORT_TYPE[task.type]}］` : '';
  const head = task.type === 'order' ? task.customerName || task.title : task.title || task.customerName;
  const first = items[0] ? itemShortText(items[0]) : '';
  const more = items.length > 1 ? ` 他${items.length - 1}件` : '';
  const done = isClosed(task) ? '✓' : draft ? '［仮］' : '';
  const title = `${done}${type}${head}${first ? ` ${first}` : ''}${more}`.trim();

  let start = day;
  if (task.type === 'work' && task.status !== 'todo' && isDateString(task.startDate) && task.startDate < task.shipDate) {
    start = task.startDate;
  }

  const lines: string[] = [`状態：${STATUS_LABELS[task.status]}`];
  if (task.type === 'order' && task.title) lines.push(`件名：${task.title}`);
  if (draft) lines.push(`出荷予定日：${task.shipDate || '未定'}`);
  if (task.shipToName) lines.push(`納品先：${task.shipToName}`);
  if (task.shippingMethod || task.deliveryDate) {
    const name = task.shippingMethod ? ctx.shippingMethodName(task.shippingMethod) || task.shippingMethod : '';
    lines.push(`出荷方法：${deliveryText(task, name)}`);
  }
  if (task.type === 'work' && task.deliveryTime) lines.push(`時間：${task.deliveryTime}`);
  if (items.length) {
    lines.push('品目：');
    for (const i of items) lines.push(`・${itemLongText(i)}`);
  }
  const names = task.assignees.map((id) => ctx.staffName(id) || id);
  if (names.length) lines.push(`担当：${names.join('、')}`);
  if (task.fieldNote) lines.push(`備考：${task.fieldNote}`);
  const url = taskUrl(ctx.appUrl, task.id);
  if (url) lines.push('', `アプリで開く：${url}`);

  return { title, start, end: day, description: lines.join('\n') };
}
