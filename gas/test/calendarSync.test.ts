// カレンダーへの反映（GASのカレンダーをまねたもので確かめる）。削除したのに予定が残る不具合の再発防止
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/core/deps';
import type { Task } from '../src/core/types';
import { createCalendarHooks, createSelfCalendars, removeLeftovers } from '../src/gas/calendar';

type Fake = { id: string; title: string; desc: string; start: Date; end: Date; timed?: boolean };
let cals: Record<string, Fake[]>;
let failFind = 0;
let failDelete = false;
let seq = 0;
let p: Record<string, string>;
let acl: Record<string, { id: string; role: string; scope: { type: string; value: string } }[]>;
let names: string[] = [];
let failShare = false;
let failCreate = '';
let calNames: Record<string, string> = {};

const wrap = (list: Fake[], e: Fake) => ({
  getId: () => e.id,
  getTitle: () => e.title,
  getDescription: () => e.desc,
  setTitle: (t: string) => void (e.title = t),
  setDescription: (d: string) => void (e.desc = d),
  isAllDayEvent: () => !e.timed,
  getStartTime: () => e.start,
  getEndTime: () => e.end,
  setTime: (s: Date, x: Date) => void ((e.start = s), (e.end = x)),
  getAllDayStartDate: () => e.start,
  getAllDayEndDate: () => e.end,
  setAllDayDates: (s: Date, x: Date) => void ((e.start = s), (e.end = x)),
  deleteEvent: () => {
    if (failDelete || !list.includes(e)) throw new Error('delete failed');
    list.splice(list.indexOf(e), 1);
  },
});
const calendar = (list: Fake[], id = '') => ({
  getId: () => id,
  getName: () => calNames[id] ?? '',
  setName: (n: string) => void (calNames[id] = n),
  setSelected() {
    return this;
  },
  setHidden() {
    return this;
  },
  deleteCalendar: () => void delete cals[id],
  createEvent: (title: string, start: Date, end: Date, o: { description: string }) => {
    const e = { id: `ev${++seq}@google.com`, title, desc: o.description, start, end, timed: true };
    list.push(e);
    return wrap(list, e);
  },
  getEventById: (id: string) => {
    if (failFind-- > 0) throw new Error('service error');
    const e = list.find((x) => x.id === id);
    return e ? wrap(list, e) : null;
  },
  getEvents: (a: Date, b: Date) => list.filter((e) => e.start < b && e.end > a).map((e) => wrap(list, e)),
  createAllDayEvent: (title: string, start: Date, end: Date, o: { description: string }) => {
    if (failCreate && id === failCreate) throw new Error('create failed');
    const e = { id: `ev${++seq}@google.com`, title, desc: o.description, start, end };
    list.push(e);
    return wrap(list, e);
  },
});

const iso = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
const task = (p: Partial<Task> = {}): Task =>
  ({ id: 'T00012', type: 'order', title: '', department: 'kaju', status: 'todo', shipDate: iso(new Date()), startDate: '', deliveryDate: '', orderDate: '', customerName: 'テスト', shipToName: '', shippingMethod: '', deliveryTime: '', assignees: [], fieldNote: '', calendarEventId: '', createdAt: new Date().toISOString(), ...p }) as Task;
const db = (tasks: Task[] = [], auditLog: object[] = [], staff: object[] = []) =>
  Object.fromEntries(Object.entries({ departments: [], shippingMethods: [], staff, tasks, auditLog }).map(([k, v]) => [k, { all: () => v }])) as unknown as Db;

beforeEach(() => {
  cals = { ck: [], cs: [] };
  failFind = 0;
  failDelete = false;
  acl = {};
  names = [];
  failShare = false;
  failCreate = '';
  calNames = {};
  p = { CALENDAR_IDS: '{"kaju":"ck","sanrin":"cs"}', APP_URL: 'https://example.github.io/shipping-app/' };
  vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (k: string) => p[k] ?? null, setProperty: (k: string, v: string) => void (p[k] = v) }) });
  vi.stubGlobal('CalendarApp', {
    getCalendarById: (id: string) => (cals[id] ? calendar(cals[id], id) : null),
    createCalendar: (name: string) => {
      const id = `c${++seq}`;
      names.push(name);
      calNames[id] = name;
      cals[id] = [];
      acl[id] = [{ id: 'user:owner@example.com', role: 'owner', scope: { type: 'user', value: 'owner@example.com' } }];
      return calendar(cals[id], id);
    },
  });
  vi.stubGlobal('Calendar', {
    Acl: {
      list: (id: string) => ({ items: acl[id].slice() }),
      remove: (id: string, rule: string) => void (acl[id] = acl[id].filter((r) => r.id !== rule)),
      insert: (r: { role: string; scope: { type: string; value: string } }, id: string) => {
        if (failShare) throw new Error(`cannot share with ${r.scope.value}`);
        acl[id].push({ ...r, id: `user:${r.scope.value}` });
      },
    },
  });
  vi.stubGlobal('Utilities', { sleep: () => {}, formatDate: iso });
});
afterEach(() => vi.unstubAllGlobals());

/** 登録して「出荷済み」にしたタスク */
function shipped(): Task {
  const hooks = createCalendarHooks(db())!;
  let t = task();
  t = { ...t, ...hooks.afterChange!(t, []) };
  t = { ...t, status: 'shipped' };
  return { ...t, ...hooks.afterChange!(t, []) };
}

describe('カレンダーの予定を消す', () => {
  it('出荷済みのタスクを削除すると予定が消え、ほかのタスクの予定は残る', () => {
    const t = shipped();
    expect(cals.ck[0].title).toBe('✓テスト');
    const hooks = createCalendarHooks(db())!;
    hooks.afterChange!(task({ id: 'T00120' }), []);
    hooks.beforeDelete!(t);
    expect(cals.ck.map((e) => e.desc.slice(-6))).toEqual(['T00120']);
  });
  it('二重にできた予定や、別の部門に残った予定も消す', () => {
    const t = shipped();
    cals.ck.push({ ...cals.ck[0], id: 'old1' });
    cals.cs.push({ ...cals.ck[0], id: 'old2' });
    createCalendarHooks(db())!.beforeDelete!(t);
    expect([...cals.ck, ...cals.cs]).toEqual([]);
  });
  it('探すときの一時的なエラーで、予定を二重に作らない', () => {
    const t = shipped();
    failFind = 1;
    createCalendarHooks(db())!.afterChange!(t, []);
    failFind = 2;
    expect(() => createCalendarHooks(db())!.afterChange!(t, [])).toThrow();
    expect(cals.ck).toHaveLength(1);
  });
  it('予定を消せなければエラーにする。手で消してあれば、そのまま進む', () => {
    const t = shipped();
    failDelete = true;
    expect(() => createCalendarHooks(db())!.beforeDelete!(t)).toThrow();
    cals.ck = [];
    expect(() => createCalendarHooks(db())!.beforeDelete!(t)).not.toThrow();
  });
  it('片付け：削除済みのタスクの予定と二重の予定だけを消す', () => {
    const t = shipped();
    const base = cals.ck[0];
    const other = (id: string, no: string) => ({ ...base, id, desc: base.desc.replace('T00012', no) });
    cals.ck.push({ ...base, id: 'dup' }, other('gone', 'T00013'), other('what', 'T00014'), { ...base, id: 'hand', desc: '手で入れた予定' });
    const log = [{ action: 'task.delete', taskId: 'T00013', before: JSON.stringify({ calendarEventId: 'kaju|gone' }) }];
    const r = removeLeftovers(db([t], log));
    expect(cals.ck.map((e) => e.id)).toEqual([base.id, 'what', 'hand']);
    expect(r.removed).toHaveLength(2);
    expect(r.unknown).toEqual(['T00014']);
  });
});

describe('時刻の位置と、本人用のカレンダー', () => {
  const work = (o: Partial<Task> = {}) => task({ type: 'work', customerName: '', title: '会議', createdBy: 'S002', ...o });
  const run = (t: Task): Task => ({ ...t, ...createCalendarHooks(db())!.afterChange!(t, []) });
  const hm = (d: Date) => `${d.getHours()}:${d.getMinutes()}`;

  it('終日と時刻つきを切り替えても、予定は1つのまま', () => {
    let t = run(work());
    expect(cals.ck[0].timed).toBeFalsy();
    t = run({ ...t, startTime: '08:00', deliveryTime: '09:00' });
    expect(cals.ck.map((e) => [e.timed, hm(e.start), hm(e.end)])).toEqual([[true, '8:0', '9:0']]);
    const id = t.calendarEventId;
    t = run({ ...t, deliveryTime: '10:30' });
    expect(t.calendarEventId).toBe(id);
    expect(cals.ck.map((e) => hm(e.end))).toEqual(['10:30']);
    run({ ...t, startTime: '', deliveryTime: '' });
    expect(cals.ck.map((e) => !!e.timed)).toEqual([false]);
  });

  it('「自分だけ」は本人用にだけ載り、部門のカレンダーには出ない。設定していない人の分は載せない', () => {
    createSelfCalendars()!.share({ id: 'S002', name: '果樹 太郎' }, 'taro@example.com');
    expect(names).toEqual(['果樹 太郎 タスク管理（開発用）']);
    const own = createSelfCalendars()!.find('S002');
    let t = run(work());
    t = run({ ...t, visibility: 'self' });
    expect([cals.ck.length, cals[own].length]).toEqual([0, 1]);
    expect(t.calendarEventId.startsWith('self:S002|')).toBe(true);
    expect(run(work({ id: 'T00013', visibility: 'self', createdBy: 'S003' })).calendarEventId).toBe('');
    t = run({ ...t, visibility: '' });
    expect([cals.ck.length, cals[own].length]).toEqual([1, 0]);
    t = run({ ...t, visibility: 'self' });
    createCalendarHooks(db())!.beforeDelete!(t);
    expect([cals.ck.length, cals.cs.length, cals[own].length]).toEqual([0, 0, 0]);
  });

  describe('関係者だけ', () => {
    const staff = [
      { id: 'S001', name: '管理者', role: 'admin', active: true },
      { id: 'S002', name: '登録', role: 'staff', active: true },
      { id: 'S003', name: '担当', role: 'staff', active: true },
      { id: 'S004', name: '別の人', role: 'staff', active: true },
      { id: 'S005', name: '未設定', role: 'staff', active: true },
    ];
    const go = (t: Task, only?: string, list: object[] = staff): Task => ({ ...t, ...createCalendarHooks(db([], [], list))!.afterChange!(t, [], only) });
    const count = () => ['S001', 'S002', 'S003', 'S004'].map((s) => cals[createSelfCalendars()!.find(s)].length);
    beforeEach(() => ['S001', 'S002', 'S003', 'S004'].forEach((id) => createSelfCalendars()!.share({ id, name: id }, `${id}@example.com`)));

    it('見える人のカレンダーに1つずつ載り、担当を外すと消える。範囲を変えても残らない', () => {
      let t = go(work({ visibility: 'private', assignees: ['S003', 'S005'] }));
      expect([cals.ck.length, ...count()]).toEqual([0, 1, 1, 1, 0]);
      const before = t.calendarEventId;
      t = go({ ...t, title: '会議2' });
      expect(t.calendarEventId).toBe(before);
      expect(cals[createSelfCalendars()!.find('S003')][0].title).toBe('会議2');
      t = go({ ...t, assignees: ['S004'] });
      expect(count()).toEqual([1, 1, 0, 1]);
      t = go({ ...t, visibility: '' });
      expect([cals.ck.length, ...count()]).toEqual([1, 0, 0, 0, 0]);
      t = go({ ...t, visibility: 'private' });
      expect([cals.ck.length, ...count()]).toEqual([0, 1, 1, 0, 1]);
      expect(go({ ...t, status: 'cancelled' }).calendarEventId).toBe('');
      expect(count()).toEqual([0, 0, 0, 0]);
    });

    it('1人だけを合わせるときは、ほかの人の予定に触らない', () => {
      let t = go(work({ visibility: 'private', assignees: ['S003'] }), 'S003');
      expect(count()).toEqual([0, 0, 1, 0]);
      t = go(t);
      t = go(t, 'S001', staff.map((s) => (s.id === 'S001' ? { ...s, role: 'staff' } : s)));
      expect(count()).toEqual([0, 1, 1, 0]);
      expect(t.calendarEventId.split(' ')).toHaveLength(2);
    });

    it('1人分で失敗しても、ほかの人の分は載り、やり直しても二重にならない', () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      failCreate = createSelfCalendars()!.find('S002');
      let t = go(work({ visibility: 'private', assignees: ['S003'] }));
      expect(count()).toEqual([1, 0, 1, 0]);
      failCreate = '';
      t = go(t);
      expect(count()).toEqual([1, 1, 1, 0]);
      // 片付けで、正しい予定を消さない
      expect(removeLeftovers(db([t], [], staff)).removed).toEqual([]);
      createCalendarHooks(db([], [], staff))!.beforeDelete!(t);
      expect(count()).toEqual([0, 0, 0, 0]);
      log.mockRestore();
    });
  });

  it('共有は本人の1人だけ。アドレスを変えると前の人は外れ、やめるとカレンダーごと消える', () => {
    const s = createSelfCalendars()!;
    const me = { id: 'S002', name: '太郎' };
    const readers = () => acl[s.find('S002')].filter((r) => r.role !== 'owner').map((r) => `${r.role}:${r.scope.value}`);
    s.share(me, 'a@example.com');
    s.share(me, 'a@example.com');
    expect(readers()).toEqual(['reader:a@example.com']);
    s.share(me, 'b@example.com');
    expect(readers()).toEqual(['reader:b@example.com']);
    expect(names).toHaveLength(1);
    const id = s.find('S002');
    // 前の形の名前は、保存し直すと直る。手で付けた名前は変えない
    for (const [from, to] of [['タスク管理_太郎(個人)', '太郎 タスク管理（開発用）'], ['わたしの予定', 'わたしの予定']]) {
      calNames[id] = from;
      s.share(me, 'b@example.com');
      expect(calNames[id]).toBe(to);
    }
    s.remove('S002');
    expect([s.find('S002'), cals[id]]).toEqual(['', undefined]);
  });

  it('共有に失敗したら、作ったカレンダーを残さず、アドレスをログに出さない', () => {
    failShare = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => createSelfCalendars()!.share({ id: 'S002', name: '太郎' }, 'a@example.com')).toThrow('共有できませんでした');
    expect(Object.keys(cals)).toEqual(['ck', 'cs']);
    expect(createSelfCalendars()!.find('S002')).toBe('');
    expect(log.mock.calls.join()).not.toContain('a@example.com');
    log.mockRestore();
  });
});
