// 共有カレンダー「出荷予定」に載せる予定の中身を決める。GASに依存しない（docs/handoff.md 9章）。
import type { Task, TaskItem } from './types';
import { isClosed, isDateString, STATUS_LABELS, TYPE_LABELS } from './workflow';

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

/** 入り量あり：ミカン 5kg×10／なし：苗木 10本 */
export function itemShortText(i: TaskItem): string {
  const amount = i.packSize ? `${i.packSize}${i.unit}×${i.quantity}` : i.quantity ? `${i.quantity}${i.unit}` : i.unit;
  return `${i.itemName}${amount ? ` ${amount}` : ''}`;
}

function itemLongText(i: TaskItem): string {
  const extra = [i.packageCount ? `${i.packageCount}梱包` : '', i.spare ? `予備${i.spare}` : ''].filter(Boolean).join('・');
  return `${itemShortText(i)}${extra ? `（${extra}）` : ''}`;
}

/** 詳細画面のURL */
export function taskUrl(appUrl: string, id: string): string {
  if (!appUrl) return '';
  return `${appUrl.replace(/#.*$/, '').replace(/\/?$/, '/')}#/task/${encodeURIComponent(id)}`;
}

/**
 * 予定の中身。カレンダーに載せないとき（キャンセル・予定日なし）は null。
 * - 名前：［種別］［部門］取引先または件名 品目 数量（受注出荷は種別を省く）。終わったものは先頭に「✓」
 * - 出荷系は出荷予定日の終日予定。作業タスクは予定日の終日予定で、作業中にした日が予定日より前なら、その日から予定日まで
 * - 説明欄：状態・送り先名・出荷方法・品目・担当・詳細画面へのリンク。金額・住所・電話は載せない
 */
export function eventSpec(task: Task, items: TaskItem[], ctx: EventContext): EventSpec | null {
  if (task.status === 'cancelled' || !isDateString(task.shipDate)) return null;

  const type = task.type === 'order' ? '' : `［${TYPE_LABELS[task.type]}］`;
  const dept = `［${ctx.departmentName(task.department) || task.department}］`;
  const head = task.type === 'order' ? task.customerName || task.title : task.title || task.customerName;
  const first = items[0] ? itemShortText(items[0]) : '';
  const more = items.length > 1 ? ` 他${items.length - 1}件` : '';
  const done = isClosed(task) ? '✓' : '';
  const title = `${done}${type}${dept}${head}${first ? ` ${first}` : ''}${more}`.trim();

  let start = task.shipDate;
  if (task.type === 'work' && task.status !== 'todo' && isDateString(task.startDate) && task.startDate < task.shipDate) {
    start = task.startDate;
  }

  const lines: string[] = [`状態：${STATUS_LABELS[task.status]}`];
  if (task.type === 'order' && task.title) lines.push(`件名：${task.title}`);
  if (task.shipToName) lines.push(`送り先：${task.shipToName}`);
  if (task.shippingMethod) lines.push(`出荷方法：${ctx.shippingMethodName(task.shippingMethod) || task.shippingMethod}`);
  if (task.type === 'order' && task.deliveryDate) lines.push(`納品日：${task.deliveryDate}`);
  if (items.length) {
    lines.push('品目：');
    for (const i of items) lines.push(`・${itemLongText(i)}`);
  }
  const names = task.assignees.map((id) => ctx.staffName(id) || id);
  if (names.length) lines.push(`担当：${names.join('、')}`);
  const url = taskUrl(ctx.appUrl, task.id);
  if (url) lines.push('', `アプリで開く：${url}`);

  return { title, start, end: task.shipDate, description: lines.join('\n') };
}
