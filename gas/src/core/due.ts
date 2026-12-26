// 期限の時刻（引取・配達の時間指定、業務タスクの時間）と、それを使った並び順。GASに依存しない。
// 2026-12-23 岡宗さんの指示：時刻のあるものを早い順に上へ。ヤマト・佐川の時間帯は着く時間なので対象外。
import { FREE_TIME_METHODS, isClockTime } from './shipping';
import type { TaskType } from './types';
import { isDateString, orderKey } from './workflow';

export interface DueLike {
  type: TaskType;
  shipDate: string;
  deliveryDate: string;
  shippingMethod: string;
  deliveryTime: string;
  /** 業務タスクの「何時から」 */
  startTime?: string;
}

/** 期限まで残りこの時間を切ったら、カードを赤くする */
export const SOON_MS = 4 * 3_600_000;

/** 時刻（HH:MM）を期限として扱うもの：業務タスクと、出荷方法が引取・配達のもの */
export function usesClockTime(type: TaskType, method: string): boolean {
  return type === 'work' || FREE_TIME_METHODS.includes(method);
}

/**
 * 期限の日時（日本時間の YYYY-MM-DDTHH:MM）。時刻か日付が決まっていなければ空。
 * 引取・配達は納品日（なければ出荷予定日）、業務タスクは予定日の時刻。
 * 業務タスクに「何時から」があれば、始める時刻で見る（始めるのに間に合うように。2026-12-26）
 */
export function dueAt(t: DueLike): string {
  const time = (t.type === 'work' && t.startTime) || t.deliveryTime;
  if (!usesClockTime(t.type, t.shippingMethod) || !isClockTime(time)) return '';
  const day = t.type !== 'work' && isDateString(t.deliveryDate) ? t.deliveryDate : t.shipDate;
  return isDateString(day) ? `${day}T${time}` : '';
}

/** 業務タスクの時間の書き方：「15:00まで」「13:00から」「13:00〜15:00」。なければ空 */
export function workTimeText(t: { startTime?: string; deliveryTime: string }): string {
  if (t.startTime) return t.deliveryTime ? `${t.startTime}〜${t.deliveryTime}` : `${t.startTime}から`;
  return t.deliveryTime ? `${t.deliveryTime}まで` : '';
}

/** 期限まで4時間を切っているか（過ぎたものも含む） */
export function isDueSoon(t: DueLike, now: Date): boolean {
  const due = dueAt(t);
  return !!due && Date.parse(`${due}:00+09:00`) - now.getTime() < SOON_MS;
}

type Sortable = DueLike & { sortKey?: number; createdAt: string };

/** まとまりの中の並び：期限の時刻があるものを早い順に上へ。ほか（と同じ時刻）は並べ替えた順・登録した順 */
export function byOrder(a: Sortable, b: Sortable): number {
  const x = dueAt(a);
  const y = dueAt(b);
  if (x !== y) return !x ? 1 : !y ? -1 : x < y ? -1 : 1;
  return orderKey(a) - orderKey(b) || a.createdAt.localeCompare(b.createdAt);
}
