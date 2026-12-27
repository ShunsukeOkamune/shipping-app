// 出荷方法ごとの時間指定と、カードに出す「出荷方法」の1行。GASに依存しない。
// 2026-12-21 岡宗さんの指示：ヤマト・佐川は決まった時間帯から選ぶ、引取・配達は時刻を入れる、産直は時間指定なし。

import { isDateString } from './workflow';

export interface TimeSlot {
  value: string;
  label: string;
}

const AM: TimeSlot = { value: 'AM', label: '午前中' };
const slot = (v: string): TimeSlot => ({ value: v, label: v });

/** 出荷方法（id）ごとの時間帯。ここにない方法は時間指定なし（引取・配達は FREE_TIME_METHODS） */
export const TIME_SLOTS: Record<string, TimeSlot[]> = {
  yamato: [AM, slot('14-16'), slot('16-18'), slot('18-20'), slot('19-21')],
  sagawa: [AM, slot('12-14'), slot('14-16'), slot('16-18'), slot('18-20'), slot('18-21'), slot('19-21')],
};

/** 時刻（24時間・HH:MM）を入れる出荷方法 */
export const FREE_TIME_METHODS = ['pickup', 'delivery'];

/** 「着」を付けない出荷方法（引取は相手が取りに来る時刻なので） */
const NO_ARRIVAL_MARK = ['pickup'];

export type TimeKind = 'slots' | 'free' | 'none';

export function timeKind(methodId: string): TimeKind {
  if (TIME_SLOTS[methodId]) return 'slots';
  if (FREE_TIME_METHODS.includes(methodId)) return 'free';
  return 'none';
}

export function isClockTime(v: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}

/** 時間指定として正しいか。方法が時間指定なしなら空だけ正しい */
export function isValidTime(methodId: string, v: string): boolean {
  if (!v) return true;
  const kind = timeKind(methodId);
  if (kind === 'slots') return TIME_SLOTS[methodId].some((s) => s.value === v);
  if (kind === 'free') return isClockTime(v);
  return false;
}

export function timeLabel(methodId: string, v: string): string {
  if (!v) return '';
  return TIME_SLOTS[methodId]?.find((s) => s.value === v)?.label ?? v;
}

/** 産直：配達日はこちらで管理しないので、納品日は空白を基本にする（2026-12-27 岡宗さんの指示） */
export function isDirect(methodId: string): boolean {
  return methodId === 'yamato_direct' || methodId === 'sagawa_direct';
}

/** 納品日が「出荷予定日＋何日」になるか。ここにない方法（産直・未定・あとから足した方法）は自動で入れない */
const DELIVERY_DAYS: Record<string, number> = {
  yamato: 1,
  sagawa: 1,
  pickup: 0,
  delivery: 0,
};

/** 出荷方法と出荷予定日から決まる納品日。決められないときは空（2026-12-22 岡宗さんの指示） */
export function autoDeliveryDate(methodId: string, shipDate: string): string {
  const days = DELIVERY_DAYS[methodId];
  if (days === undefined || !isDateString(shipDate)) return '';
  const d = new Date(`${shipDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 2026-12-22 → 12/22 */
export function md(d: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(d);
  return m ? `${Number(m[1])}/${Number(m[2])}` : '';
}

type DeliveryLike = { shippingMethod: string; deliveryDate: string; deliveryTime: string };

/** 納品日・時間を分けて大きく出すとき用（現場モニター）。mark は「着」か空 */
export function deliveryParts(t: DeliveryLike): { date: string; time: string; mark: string } {
  const date = md(t.deliveryDate);
  const time = timeLabel(t.shippingMethod, t.deliveryTime);
  return { date, time, mark: (date || time) && !NO_ARRIVAL_MARK.includes(t.shippingMethod) ? '着' : '' };
}

/**
 * 出荷方法の1行の中身。例：「ヤマト 12/22 14-16着」「引取 12/22 10:30」「未定」
 * methodName は出荷方法の名前（未定なら空）
 */
export function deliveryText(t: DeliveryLike, methodName: string): string {
  const { date, time, mark } = deliveryParts(t);
  const when = [date, time].filter(Boolean).join(' ');
  return [methodName || '未定', when ? `${when}${mark}` : ''].filter(Boolean).join(' ');
}

const CIRCLED = [
  ...Array.from({ length: 20 }, (_, i) => String.fromCharCode(0x2460 + i)), // ①〜⑳
  ...Array.from({ length: 15 }, (_, i) => String.fromCharCode(0x3251 + i)), // ㉑〜㉟
  ...Array.from({ length: 15 }, (_, i) => String.fromCharCode(0x32b1 + i)), // ㊱〜㊿
];

/** 品目の頭に付ける丸数字（1 → ①）。50を超えたら (51) */
export function circled(n: number): string {
  return CIRCLED[n - 1] ?? `(${n})`;
}
