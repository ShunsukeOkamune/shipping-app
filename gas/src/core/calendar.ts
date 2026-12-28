// 部門ごとの共有カレンダー（果樹・山林・緑化）に載せる予定の中身を決める。GASに依存しない（docs/handoff.md 9章、docs/notes.md）。
import { usesClockTime, workTimeText } from './due';
import { canSee } from './permissions';
import type { Staff, Task, TaskItem } from './types';
import { deliveryText, isClockTime } from './shipping';
import { draftDate, isClosed, isDateString, STATUS_LABELS } from './workflow';

export interface EventSpec {
  title: string;
  /** 終日予定の初日 YYYY-MM-DD */
  start: string;
  /** 終日予定の最終日 YYYY-MM-DD（この日を含む） */
  end: string;
  /** 時刻の位置に出すときの始まりと終わり（HH:MM。終わりは 24:00 もある）。start と end は同じ日。なければ終日 */
  time?: { from: string; to: string };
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

/**
 * calendarEventId の保存形式は「部門ID|予定ID」。部門を変えたら、前の部門のカレンダーから消して新しい方に作るため。
 * 「|」のない古い値は、部門に分ける前の1つのカレンダー（CALENDAR_ID）の予定。
 * 「関係者だけ」は人数分の予定があるので、空白で区切って並べる。
 */
export function parseEventRefs(refs: string): { department: string; eventId: string }[] {
  return (refs || '')
    .split(' ')
    .filter(Boolean)
    .map((ref) => {
      const i = ref.indexOf('|');
      return i < 0 ? { department: '', eventId: ref } : { department: ref.slice(0, i), eventId: ref.slice(i + 1) };
    });
}

export function eventRef(department: string, eventId: string): string {
  return eventId ? `${department}|${eventId}` : '';
}

const SELF = 'self:';

export function selfKey(staffId: string): string {
  return `${SELF}${staffId}`;
}

/**
 * 載せるカレンダー：部門ID か、本人用（「self:担当者ID」）。
 * 「関係者だけ」は、アプリでそのタスクが見える人（登録した人・担当者・管理者）それぞれの本人用（2026-12-28 岡宗さんの指示）
 */
export function calendarKeys(
  t: Pick<Task, 'visibility' | 'department' | 'createdBy' | 'assignees'>,
  staff: Pick<Staff, 'id' | 'role' | 'active'>[],
): string[] {
  if (!t.visibility) return [t.department];
  if (t.visibility === 'self') return [selfKey(t.createdBy)];
  return staff.filter((s) => s.active && canSee(t, s)).map((s) => selfKey(s.id));
}

/** 本人用カレンダーなら担当者ID、部門のカレンダーなら空 */
export function selfStaffId(key: string): string {
  return key.startsWith(SELF) ? key.slice(SELF.length) : '';
}

/** その人の本人用カレンダーに予定があるか */
export function hasSelfRef(refs: string, staffId: string): boolean {
  return parseEventRefs(refs).some((r) => r.department === selfKey(staffId));
}

/** その人の分だけを除く（カレンダーごと消したとき） */
export function dropSelfRef(refs: string, staffId: string): string {
  return parseEventRefs(refs)
    .filter((r) => r.department !== selfKey(staffId))
    .map((r) => (r.department ? eventRef(r.department, r.eventId) : r.eventId))
    .join(' ');
}

/** 時刻が片方しか決まっていないときの、予定の長さ（分） */
const DEFAULT_MINUTES = 60;

/**
 * カレンダーで出す時刻の位置（2026-12-26 岡宗さんの指示）。終日にするものは null
 * - 業務タスク：始まりと終わり。「何時まで」だけなら前の1時間、「何時から」だけなら後の1時間
 * - 引取・配達：時刻の前の1時間。納品日（なければ出荷予定日）に出す
 */
export function eventTime(t: Task): { day: string; from: string; to: string } | null {
  if (t.status === 'draft' || !usesClockTime(t.type, t.shippingMethod)) return null;
  const work = t.type === 'work';
  const s = work ? t.startTime || '' : '';
  const e = t.deliveryTime;
  if ((s && !isClockTime(s)) || (e && !isClockTime(e)) || (!s && !e)) return null;
  const min = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
  const hm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  const from = s ? min(s) : Math.max(0, min(e) - DEFAULT_MINUTES);
  const to = e ? min(e) : Math.min(24 * 60, min(s) + DEFAULT_MINUTES);
  const day = !work && isDateString(t.deliveryDate) ? t.deliveryDate : t.shipDate;
  return from < to && isDateString(day) ? { day, from: hm(from), to: hm(to) } : null;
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
 * 予定の中身。カレンダーに載せないとき（キャンセル・予定日なし）は null。どのカレンダーに載せるかは calendarKeys で決める。
 * - 名前：注文主または件名 品目 数量。終わったものは先頭に「✓」、仮登録は「［仮］」。
 *   種別（社内・業務）は入れない（2026-12-23 岡宗さんの指示）
 *   部門はカレンダーを部門ごとに分けて色で見分けるので、名前には入れない（2026-12-20 岡宗さんの指示）
 * - 出荷系は出荷予定日の終日予定。作業タスクは予定日の終日予定で、作業中にした日が予定日より前なら、その日から予定日まで
 * - 時刻のあるもの（業務タスク・引取・配達）は、終日ではなく時刻の位置に出す（eventTime）
 * - 仮登録は、受注日（なければ登録した日）の終日予定（2026-12-21 岡宗さんの指示）
 * - 説明欄：状態・納品先・出荷方法（納品日・時間指定）・品目・担当・備考・詳細画面へのリンク。金額・住所・電話は載せない
 */
export function eventSpec(task: Task, items: TaskItem[], ctx: EventContext): EventSpec | null {
  if (task.status === 'cancelled') return null;
  const draft = task.status === 'draft';
  const day = draft ? draftDate(task) : task.shipDate;
  if (!isDateString(day)) return null;

  const head = task.type === 'order' ? task.customerName || task.title : task.title || task.customerName;
  const first = items[0] ? itemShortText(items[0]) : '';
  const more = items.length > 1 ? ` 他${items.length - 1}件` : '';
  const done = isClosed(task) ? '✓' : draft ? '［仮］' : '';
  // 片方の時刻しかないときは、予定の長さが仮のものなので、名前の頭に時刻を付ける
  const oneSided = task.type === 'work' && !task.startTime !== !task.deliveryTime ? `${workTimeText(task)} ` : '';
  const title = `${done}${oneSided}${head}${first ? ` ${first}` : ''}${more}`.trim();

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
  if (task.type === 'work' && workTimeText(task)) lines.push(`時間：${workTimeText(task)}`);
  if (items.length) {
    lines.push('品目：');
    for (const i of items) lines.push(`・${itemLongText(i)}`);
  }
  const names = task.assignees.map((id) => ctx.staffName(id) || id);
  if (names.length) lines.push(`担当：${names.join('、')}`);
  if (task.fieldNote) lines.push(`備考：${task.fieldNote}`);
  const url = taskUrl(ctx.appUrl, task.id);
  if (url) lines.push('', `アプリで開く：${url}`);

  const description = lines.join('\n');
  const time = eventTime(task);
  if (time) return { title, start: time.day, end: time.day, time: { from: time.from, to: time.to }, description };
  return { title, start, end: day, description };
}
