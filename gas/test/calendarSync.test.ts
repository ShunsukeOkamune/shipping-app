// カレンダーへの反映（GASのカレンダーをまねたもので確かめる）。削除したのに予定が残る不具合の再発防止
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/core/deps';
import type { Task } from '../src/core/types';
import { createCalendarHooks, removeLeftovers } from '../src/gas/calendar';

type Fake = { id: string; title: string; desc: string; start: Date; end: Date };
let cals: Record<string, Fake[]>;
let failFind = 0;
let failDelete = false;
let seq = 0;

const wrap = (list: Fake[], e: Fake) => ({
  getId: () => e.id,
  getTitle: () => e.title,
  getDescription: () => e.desc,
  setTitle: (t: string) => void (e.title = t),
  setDescription: (d: string) => void (e.desc = d),
  isAllDayEvent: () => true,
  getAllDayStartDate: () => e.start,
  getAllDayEndDate: () => e.end,
  setAllDayDates: (s: Date, x: Date) => void ((e.start = s), (e.end = x)),
  deleteEvent: () => {
    if (failDelete || !list.includes(e)) throw new Error('delete failed');
    list.splice(list.indexOf(e), 1);
  },
});
const calendar = (list: Fake[]) => ({
  getEventById: (id: string) => {
    if (failFind-- > 0) throw new Error('service error');
    const e = list.find((x) => x.id === id);
    return e ? wrap(list, e) : null;
  },
  getEvents: (a: Date, b: Date) => list.filter((e) => e.start < b && e.end > a).map((e) => wrap(list, e)),
  createAllDayEvent: (title: string, start: Date, end: Date, o: { description: string }) => {
    const e = { id: `ev${++seq}@google.com`, title, desc: o.description, start, end };
    list.push(e);
    return wrap(list, e);
  },
});

const iso = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
const task = (p: Partial<Task> = {}): Task =>
  ({ id: 'T00012', type: 'order', title: '', department: 'kaju', status: 'todo', shipDate: iso(new Date()), startDate: '', deliveryDate: '', orderDate: '', customerName: 'テスト', shipToName: '', shippingMethod: '', deliveryTime: '', assignees: [], fieldNote: '', calendarEventId: '', createdAt: new Date().toISOString(), ...p }) as Task;
const db = (tasks: Task[] = [], auditLog: object[] = []) =>
  Object.fromEntries(Object.entries({ departments: [], shippingMethods: [], staff: [], tasks, auditLog }).map(([k, v]) => [k, { all: () => v }])) as unknown as Db;

beforeEach(() => {
  cals = { ck: [], cs: [] };
  failFind = 0;
  failDelete = false;
  const p: Record<string, string> = { CALENDAR_IDS: '{"kaju":"ck","sanrin":"cs"}', APP_URL: 'https://example.github.io/shipping-app/' };
  vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (k: string) => p[k] ?? null }) });
  vi.stubGlobal('CalendarApp', { getCalendarById: (id: string) => (cals[id] ? calendar(cals[id]) : null) });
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
