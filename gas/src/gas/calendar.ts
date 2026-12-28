// 部門ごとの共有カレンダーへの反映（GAS専用）。予定の中身は core/calendar.ts で決める。
// カレンダーIDはスクリプトプロパティ CALENDAR_IDS に {"kaju":"…","sanrin":"…",…} の形で持つ。
import { calendarKeys, eventRef, eventSpec, parseEventRefs, selfKey, selfStaffId, taskIdOf, type EventContext, type EventSpec } from '../core/calendar';
import type { Db, SelfCalendars, TaskHooks } from '../core/deps';
import { AppError, type Staff, type Task, type TaskItem } from '../core/types';
import { normalizeStatus } from '../core/workflow';
import { PROP, props } from './platform';

type Cal = GoogleAppsScript.Calendar.Calendar;
type Ev = GoogleAppsScript.Calendar.CalendarEvent;

/** YYYY-MM-DD をスクリプトのタイムゾーン（Asia/Tokyo）の0時にする */
function day(s: string, addDays = 0): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d + addDays);
}

/** その日の HH:MM（24:00 は翌日の0時） */
function at(s: string, time: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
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

/** 担当者ID → 本人用カレンダーのID */
function selfCalendarIds(): Record<string, string> {
  try {
    const o = JSON.parse(props().getProperty(PROP.SELF_CALENDAR_IDS) || '{}') as Record<string, string>;
    return o && typeof o === 'object' ? o : {};
  } catch {
    throw new Error('スクリプトプロパティ SELF_CALENDAR_IDS の形式が正しくありません');
  }
}

/** 開いたカレンダーを1回の処理の中で使い回す */
class Calendars {
  private cache = new Map<string, Cal | null>();
  private selfIds = selfCalendarIds();
  constructor(private ids: Record<string, string>) {}

  /** 本人用カレンダー。手で消されて開けないものは飛ばす。keys（「self:担当者ID」）を渡すとその分だけ */
  selfs(keys?: string[]): Cal[] {
    return Object.keys(this.selfIds)
      .map(selfKey)
      .filter((k) => !keys || keys.includes(k))
      .map((k) => this.get(k))
      .filter((c): c is Cal => !!c);
  }

  /** 部門のカレンダーすべて。開けないものがあればエラー（予定が残っていても気付けないため） */
  all(): Cal[] {
    return Object.keys(this.ids).map((d) => {
      const cal = this.get(d);
      if (!cal) throw new Error(`部門「${d}」のカレンダーを開けません`);
      return cal;
    });
  }

  /** 部門のカレンダー（「self:担当者ID」なら本人用）。department が空なら、部門に分ける前の1つのカレンダー */
  get(department: string): Cal | null {
    const self = selfStaffId(department);
    const id = self ? this.selfIds[self] : department ? this.ids[department] : props().getProperty(PROP.CALENDAR_ID);
    if (!id) return null;
    if (!this.cache.has(id)) this.cache.set(id, CalendarApp.getCalendarById(id));
    return this.cache.get(id) ?? null;
  }
}

/**
 * 予定を探す。なければ null。Google側のエラーは「ない」とみなさず、1回やり直してだめなら投げる
 * （ないとみなすと、予定が二重にできたり、消したつもりの予定が残ったりする）
 */
function findEvent(cal: Cal | null, id: string): Ev | null {
  if (!cal || !id) return null;
  try {
    return cal.getEventById(id);
  } catch {
    Utilities.sleep(500);
    return cal.getEventById(id);
  }
}

/**
 * 完全に削除するタスクの予定を消す。覚えている予定IDだけでなく、説明欄のリンクがこのタスクのものを
 * 全部門と、載せているはずの本人用のカレンダーから探して消す（二重にできた予定も残さない）。消せなければエラーを投げる。
 */
function removeTaskEvents(cals: Calendars, task: Task, staff: Staff[]): void {
  const refs = parseEventRefs(task.calendarEventId);
  const selfs = [...refs.map((r) => r.department), ...calendarKeys(task, staff), selfKey(task.createdBy)];
  const dates = [task.createdAt.slice(0, 10), task.orderDate, task.startDate, task.shipDate, ymd(new Date())].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const from = day(dates[0], -31);
  const to = day(dates[dates.length - 1], 400);
  const linked = new Map<string, Ev>();
  for (const cal of [...cals.all(), ...cals.selfs(selfs)]) {
    for (const ev of cal.getEvents(from, to)) if (taskIdOf(ev.getDescription()) === task.id) linked.set(ev.getId(), ev);
  }
  linked.forEach((ev) => ev.deleteEvent());

  for (const ref of refs) {
    if (linked.has(ref.eventId)) continue;
    const ev = findEvent(cals.get(ref.department), ref.eventId);
    if (!ev) continue;
    try {
      ev.deleteEvent();
    } catch (e) {
      // 手で消した予定も getEventById で返ることがあり、もう一度消すとエラーになる。
      // リンク付きの予定なのに上の検索で見つからなかったなら、もう消えている
      if (taskIdOf(ev.getDescription()) !== task.id) throw e;
    }
  }
}

function createEvent(cal: Cal, spec: EventSpec): Ev {
  const o = { description: spec.description };
  if (spec.time) return cal.createEvent(spec.title, at(spec.start, spec.time.from), at(spec.start, spec.time.to), o);
  // カレンダーの終日予定は「終わりの翌日」を渡す
  return cal.createAllDayEvent(spec.title, day(spec.start), day(spec.end, 1), o);
}

/**
 * 1件をカレンダーに合わせる。何度実行しても同じ結果になる。「関係者だけ」は、見える人それぞれのカレンダーに1つずつ載せる。
 * ref は保存すべき calendarEventId（「部門ID|予定ID」を空白区切り。予定がなければ空）。
 * 1つのカレンダーで失敗しても、ほかは進める（作った予定を忘れて二重にしないため、できた分は必ず ref に残す）。
 */
function syncOne(cals: Calendars, ctx: EventContext, task: Task, items: TaskItem[], staff: Staff[], onlyStaff?: string): { ref: string; error?: Error } {
  const refs = parseEventRefs(task.calendarEventId);
  const inScope = (key: string) => !onlyStaff || key === selfKey(onlyStaff);
  const raw = (r: { department: string; eventId: string }) => (r.department ? eventRef(r.department, r.eventId) : r.eventId);
  const out: string[] = [];
  let error: Error | undefined;
  const attempt = (old: (typeof refs)[number] | undefined, run: () => string) => {
    let ref: string;
    try {
      ref = run();
    } catch (e) {
      error = error ?? (e instanceof Error ? e : new Error(String(e)));
      ref = old ? raw(old) : '';
    }
    if (ref) out.push(ref);
  };

  const spec = eventSpec(task, items, ctx);
  // 本人用は、その人がカレンダーを設定しているときだけ載せる
  const keys = spec ? calendarKeys(task, staff).filter((k) => inScope(k) && (!selfStaffId(k) || cals.get(k))) : [];

  // 部門が変わった・見えなくなった人の分・部門に分ける前の予定・載せないもの → 前の予定を消す
  for (const r of refs) {
    if (!inScope(r.department)) out.push(raw(r));
    else if (!keys.includes(r.department)) {
      attempt(r, () => {
        findEvent(cals.get(r.department), r.eventId)?.deleteEvent();
        return '';
      });
    }
  }
  for (const key of keys) {
    const target = cals.get(key);
    const old = refs.find((r) => r.department === key);
    attempt(old, () => {
      if (!target) throw new Error(`部門「${task.department}」のカレンダーがありません。setupCalendar を実行してください`);
      return putEvent(target, key, old ? findEvent(target, old.eventId) : null, spec!);
    });
  }
  return { ref: out.join(' '), error };
}

/** 1つのカレンダーに予定を作るか、今の予定を直す */
function putEvent(target: Cal, key: string, ev: Ev | null, spec: EventSpec): string {
  // 新しい予定か、終日と時刻つきが入れ替わったとき（確実に切り替わるよう、作り直して前のものを消す）
  if (!ev || ev.isAllDayEvent() !== !spec.time) {
    const created = createEvent(target, spec);
    ev?.deleteEvent();
    return eventRef(key, created.getId());
  }
  // 変わったところだけ書き換える（呼び出しを減らして速くする）
  if (ev.getTitle() !== spec.title) ev.setTitle(spec.title);
  if (ev.getDescription() !== spec.description) ev.setDescription(spec.description);
  if (spec.time) {
    const from = at(spec.start, spec.time.from);
    const to = at(spec.start, spec.time.to);
    if (ev.getStartTime().getTime() !== from.getTime() || ev.getEndTime().getTime() !== to.getTime()) ev.setTime(from, to);
  } else {
    const endExclusive = day(spec.end, 1);
    if (ymd(ev.getAllDayStartDate()) !== spec.start || ymd(ev.getAllDayEndDate()) !== ymd(endExclusive)) {
      ev.setAllDayDates(day(spec.start), endExclusive);
    }
  }
  return eventRef(key, ev.getId());
}

/** 本人用カレンダーの用意と共有。部門のカレンダーの準備（setupCalendar）がまだなら null */
export function createSelfCalendars(): SelfCalendars | null {
  if (!props().getProperty(PROP.CALENDAR_IDS)) return null;
  const save = (ids: Record<string, string>) => void props().setProperty(PROP.SELF_CALENDAR_IDS, JSON.stringify(ids));
  return {
    find: (staffId) => selfCalendarIds()[staffId] ?? '',
    share(staff, email) {
      const ids = selfCalendarIds();
      let cal = ids[staff.id] ? CalendarApp.getCalendarById(ids[staff.id]) : null;
      const isNew = !cal;
      // 部門のカレンダー（「果樹 タスク管理」など）と名前の形をそろえる（2026-12-28 岡宗さんの指示）
      const name = `${staff.name} タスク管理${props().getProperty(PROP.ENV) !== 'prod' ? '（開発用）' : ''}`;
      if (!cal) {
        cal = CalendarApp.createCalendar(name, {
          timeZone: 'Asia/Tokyo',
          summary: '「自分だけ」と、自分に見える「関係者だけ」の業務タスクの予定。タスク管理アプリが自動で書き込みます。',
        });
      }
      const id = cal.getId();
      try {
        const rules = Calendar.Acl!.list(id).items ?? [];
        const users = rules.filter((r) => r.scope?.type === 'user');
        const owner = users.some((r) => r.role === 'owner' && r.scope?.value?.toLowerCase() === email);
        // 先に前の共有先を外す（新しい方で失敗しても、前の人に見え続けないように）
        for (const r of users) if (r.role !== 'owner' && r.scope?.value?.toLowerCase() !== email) Calendar.Acl!.remove(id, r.id!);
        if (!owner && !users.some((r) => r.scope?.value?.toLowerCase() === email)) {
          Calendar.Acl!.insert({ role: 'reader', scope: { type: 'user', value: email } }, id);
        }
        // 会社のアカウントのカレンダー一覧に、ほかの人の予定を並べない
        if (isNew && !owner) cal.setSelected(false).setHidden(true);
      } catch (e) {
        if (isNew) cal.deleteCalendar();
        // アドレスはログに出さない
        console.error(`本人用カレンダーを共有できませんでした（${staff.id}）: ${(e instanceof Error ? e.message : String(e)).split(email).join('***')}`);
        throw new AppError('VALIDATION', 'カレンダーを共有できませんでした。Googleで使っているメールアドレスか確かめてください。正しいのに失敗するときは、管理者に連絡してください');
      }
      if (isNew) save({ ...ids, [staff.id]: id });
      else if (cal.getName().startsWith('タスク管理_')) {
        // 前の形の名前なら、設定を保存し直したときに直す。直せなくても設定は成功のまま
        try {
          cal.setName(name);
        } catch (e) {
          console.error(`カレンダーの名前を直せませんでした（${staff.id}）: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    },
    remove(staffId) {
      const ids = selfCalendarIds();
      if (!ids[staffId]) return;
      CalendarApp.getCalendarById(ids[staffId])?.deleteCalendar();
      delete ids[staffId];
      save(ids);
    },
  };
}

/** タスクの作成・変更・状態変更のたびに呼ばれる。CALENDAR_IDS が未設定なら何もしない */
export function createCalendarHooks(db: Db): TaskHooks | undefined {
  if (!props().getProperty(PROP.CALENDAR_IDS)) return undefined;
  return {
    afterChange(task, items, onlyStaff) {
      const r = syncOne(new Calendars(calendarIds()), eventContext(db), task, items, db.staff.all(), onlyStaff);
      if (r.error) {
        if (r.ref === task.calendarEventId) throw r.error;
        // できた分の番号は残し、できなかった分だけ記録する
        console.error(`カレンダーの一部に反映できませんでした（${task.id}）: ${r.error.message}`);
      }
      return { calendarEventId: r.ref };
    },
    beforeDelete(task) {
      removeTaskEvents(new Calendars(calendarIds()), task, db.staff.all());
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
  const staff = db.staff.all();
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
    const { ref: id, error } = syncOne(cals, ctx, task, itemMap.get(task.id) ?? [], staff);
    // 1件の失敗で全体を止めない
    if (error) r.failed.push(`${task.id}（${error.message}）`);
    if (id !== raw.calendarEventId) {
      db.tasks.update(task.id, { calendarEventId: id });
      if (!id) r.removed++;
      else if (raw.calendarEventId) r.updated++;
      else r.created++;
    }
  }
  return r;
}

/**
 * 残ってしまった予定を消す（resyncCalendar から呼ぶ）。
 * 対象は、このアプリのリンクが付いた予定のうち、完全に削除したタスクのものと、二重にできたもの。
 * 削除の記録がないのにタスクが見つからない予定は、消さずに数だけ知らせる。
 */
export function removeLeftovers(db: Db, sinceDays = 60): { removed: string[]; unknown: string[] } {
  const current = new Map(db.tasks.all().map((t) => [t.id, parseEventRefs(t.calendarEventId).map((x) => x.eventId)]));
  const deleted = new Map<string, string[]>();
  for (const e of db.auditLog.all()) {
    if (e.action !== 'task.delete') continue;
    let ref = '';
    try {
      ref = (JSON.parse(e.before) as Partial<Task>).calendarEventId ?? '';
    } catch {
      // 読めなくても、削除したことは分かる
    }
    deleted.set(e.taskId, parseEventRefs(ref).map((x) => x.eventId));
  }
  const r = { removed: [] as string[], unknown: [] as string[] };
  const today = ymd(new Date());
  const cals = new Calendars(calendarIds());
  for (const cal of [...cals.all(), ...cals.selfs()]) {
    for (const ev of cal.getEvents(day(today, -sinceDays), day(today, 400))) {
      const id = taskIdOf(ev.getDescription());
      if (!id) continue;
      if (current.has(id)) {
        // 今の予定が分からないタスクは、どれが正しいか決められないので触らない
        if (!current.get(id)!.length || current.get(id)!.includes(ev.getId())) continue;
        ev.deleteEvent();
        r.removed.push(`${id}：二重の予定`);
      } else if (deleted.has(id)) {
        const same = deleted.get(id)!.includes(ev.getId());
        ev.deleteEvent();
        r.removed.push(`${id}：削除済みのタスク（${same ? '覚えていた予定が消えていなかった' : '二重にできていた予定'}）`);
      } else {
        r.unknown.push(id);
      }
    }
  }
  return r;
}
