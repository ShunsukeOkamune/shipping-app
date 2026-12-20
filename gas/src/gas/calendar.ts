// 部門ごとの共有カレンダーへの反映（GAS専用）。予定の中身は core/calendar.ts で決める。
// カレンダーIDはスクリプトプロパティ CALENDAR_IDS に {"kaju":"…","sanrin":"…",…} の形で持つ。
import { eventRef, eventSpec, parseEventRef, type EventContext } from '../core/calendar';
import type { Db, TaskHooks } from '../core/deps';
import type { Task, TaskItem } from '../core/types';
import { normalizeStatus } from '../core/workflow';
import { PROP, props } from './platform';

type Cal = GoogleAppsScript.Calendar.Calendar;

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

/** 部門ID → カレンダーID */
export function calendarIds(): Record<string, string> {
  const raw = props().getProperty(PROP.CALENDAR_IDS);
  if (!raw) return {};
  try {
    const o = JSON.parse(raw) as Record<string, string>;
    return o && typeof o === 'object' ? o : {};
  } catch {
    throw new Error('スクリプトプロパティ CALENDAR_IDS の形式が正しくありません');
  }
}

/** 開いたカレンダーを1回の処理の中で使い回す */
class Calendars {
  private cache = new Map<string, Cal | null>();
  constructor(private ids: Record<string, string>) {}

  /** 部門のカレンダー。department が空なら、部門に分ける前の1つのカレンダー */
  get(department: string): Cal | null {
    const id = department ? this.ids[department] : props().getProperty(PROP.CALENDAR_ID);
    if (!id) return null;
    if (!this.cache.has(id)) this.cache.set(id, CalendarApp.getCalendarById(id));
    return this.cache.get(id) ?? null;
  }
}

function findEvent(cal: Cal | null, id: string): GoogleAppsScript.Calendar.CalendarEvent | null {
  if (!cal || !id) return null;
  try {
    return cal.getEventById(id);
  } catch {
    return null;
  }
}

/**
 * 1件をカレンダーに合わせる。何度実行しても同じ結果になる。
 * 戻り値は保存すべき calendarEventId（「部門ID|予定ID」。予定を消したら空）。
 */
function syncOne(cals: Calendars, ctx: EventContext, task: Task, items: TaskItem[]): string {
  const spec = eventSpec(task, items, ctx);
  const ref = parseEventRef(task.calendarEventId);
  const target = cals.get(task.department);
  let ev = ref ? findEvent(cals.get(ref.department), ref.eventId) : null;

  // 部門が変わった・部門に分ける前の予定・載せないもの → 前の予定を消す
  if (ev && (!spec || !ref || ref.department !== task.department)) {
    ev.deleteEvent();
    ev = null;
  }
  if (!spec) return '';
  if (!target) throw new Error(`部門「${task.department}」のカレンダーがありません。setupCalendar を実行してください`);

  const start = day(spec.start);
  const endExclusive = day(spec.end, 1); // カレンダーの終日予定は「終わりの翌日」を渡す
  if (!ev) {
    const created = target.createAllDayEvent(spec.title, start, endExclusive, { description: spec.description });
    return eventRef(task.department, created.getId());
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
  return eventRef(task.department, ev.getId());
}

/** タスクの作成・変更・状態変更のたびに呼ばれる。CALENDAR_IDS が未設定なら何もしない */
export function createCalendarHooks(db: Db): TaskHooks | undefined {
  if (!props().getProperty(PROP.CALENDAR_IDS)) return undefined;
  return {
    afterChange(task, items) {
      return { calendarEventId: syncOne(new Calendars(calendarIds()), eventContext(db), task, items) };
    },
  };
}

/**
 * すべてのタスクをカレンダーに合わせ直す（最初の設定時や、予定を手で消してしまったとき用）。
 * 予定日が sinceDays 日より前のものは対象外。
 */
export function syncAllTasks(
  db: Db,
  sinceDays = 60,
): { created: number; updated: number; removed: number; failed: string[] } {
  const ids = calendarIds();
  if (!Object.keys(ids).length) throw new Error('CALENDAR_IDS が設定されていません。先に setupCalendar を実行してください');
  const cals = new Calendars(ids);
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
    if (raw.shipDate && raw.shipDate < since && !raw.calendarEventId) continue;
    const task = { ...raw, status: normalizeStatus(raw.status) };
    let id: string;
    try {
      id = syncOne(cals, ctx, task, itemMap.get(task.id) ?? []);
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
