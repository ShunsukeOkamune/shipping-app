// 共有カレンダーへの反映（GAS専用）。予定の中身は core/calendar.ts で決める。
import { eventSpec, type EventContext } from '../core/calendar';
import type { Db, TaskHooks } from '../core/deps';
import type { Task, TaskItem } from '../core/types';
import { normalizeStatus } from '../core/workflow';
import { PROP, props } from './platform';

/** YYYY-MM-DD をスクリプトのタイムゾーン（Asia/Tokyo）の0時にする */
function day(s: string, addDays = 0): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d + addDays);
}

function ymd(d: Date | GoogleAppsScript.Base.Date): string {
  return Utilities.formatDate(d as Date, 'Asia/Tokyo', 'yyyy-MM-dd');
}

function eventContext(db: Db): EventContext {
  const depts = new Map(db.departments.all().map((d) => [d.id, d.name]));
  const methods = new Map(db.shippingMethods.all().map((m) => [m.id, m.name]));
  const staff = new Map(db.staff.all().map((s) => [s.id, s.name]));
  return {
    departmentName: (id) => depts.get(id) ?? '',
    shippingMethodName: (id) => methods.get(id) ?? '',
    staffName: (id) => staff.get(id) ?? '',
    appUrl: props().getProperty(PROP.APP_URL) ?? '',
  };
}

function findEvent(cal: GoogleAppsScript.Calendar.Calendar, id: string): GoogleAppsScript.Calendar.CalendarEvent | null {
  if (!id) return null;
  try {
    return cal.getEventById(id);
  } catch {
    return null;
  }
}

/**
 * 1件をカレンダーに合わせる。何度実行しても同じ結果になる。
 * 戻り値は保存すべき calendarEventId（予定を消したら空）。
 */
function syncOne(cal: GoogleAppsScript.Calendar.Calendar, ctx: EventContext, task: Task, items: TaskItem[]): string {
  const spec = eventSpec(task, items, ctx);
  const ev = findEvent(cal, task.calendarEventId);
  if (!spec) {
    if (ev) ev.deleteEvent();
    return '';
  }
  const start = day(spec.start);
  const endExclusive = day(spec.end, 1); // カレンダーの終日予定は「終わりの翌日」を渡す
  if (!ev) {
    return cal.createAllDayEvent(spec.title, start, endExclusive, { description: spec.description }).getId();
  }
  // 変わったところだけ書き換える（呼び出しを減らして速くする）
  if (ev.getTitle() !== spec.title) ev.setTitle(spec.title);
  if (ev.getDescription() !== spec.description) ev.setDescription(spec.description);
  if (
    !ev.isAllDayEvent() ||
    ymd(ev.getAllDayStartDate()) !== spec.start ||
    ymd(ev.getAllDayEndDate()) !== ymd(endExclusive)
  ) {
    ev.setAllDayDates(start, endExclusive);
  }
  return ev.getId();
}

function openCalendar(): GoogleAppsScript.Calendar.Calendar | null {
  const id = props().getProperty(PROP.CALENDAR_ID);
  if (!id) return null;
  const cal = CalendarApp.getCalendarById(id);
  if (!cal) throw new Error('スクリプトプロパティ CALENDAR_ID のカレンダーが見つかりません');
  return cal;
}

/** タスクの作成・変更・状態変更のたびに呼ばれる。CALENDAR_ID が未設定なら何もしない */
export function createCalendarHooks(db: Db): TaskHooks | undefined {
  if (!props().getProperty(PROP.CALENDAR_ID)) return undefined;
  return {
    afterChange(task, items) {
      const cal = openCalendar();
      if (!cal) return;
      return { calendarEventId: syncOne(cal, eventContext(db), task, items) };
    },
  };
}

/**
 * すべてのタスクをカレンダーに合わせ直す（最初の設定時や、予定を手で消してしまったとき用）。
 * 終わってから期間が経ったものは対象外（sinceDays 日より前の予定日）。
 */
export function syncAllTasks(
  db: Db,
  sinceDays = 60,
): { created: number; updated: number; removed: number; failed: string[] } {
  const cal = openCalendar();
  if (!cal) throw new Error('CALENDAR_ID が設定されていません。先に setupCalendar を実行してください');
  const ctx = eventContext(db);
  const since = ymd(new Date(Date.now() - sinceDays * 86_400_000));
  const itemMap = new Map<string, TaskItem[]>();
  for (const it of db.taskItems.all()) {
    const l = itemMap.get(it.taskId);
    if (l) l.push(it);
    else itemMap.set(it.taskId, [it]);
  }
  const r = { created: 0, updated: 0, removed: 0, failed: [] as string[] };
  for (const raw of db.tasks.all()) {
    if (raw.shipDate && raw.shipDate < since) continue;
    const task = { ...raw, status: normalizeStatus(raw.status) };
    let id: string;
    try {
      id = syncOne(cal, ctx, task, itemMap.get(task.id) ?? []);
    } catch (e) {
      // 1件の失敗で全体を止めない
      r.failed.push(`${task.id}（${e instanceof Error ? e.message : String(e)}）`);
      continue;
    }
    if (id !== raw.calendarEventId) {
      db.tasks.update(task.id, { calendarEventId: id });
      if (!id) r.removed++;
      else if (raw.calendarEventId) r.updated++;
      else r.created++;
    }
  }
  return r;
}
