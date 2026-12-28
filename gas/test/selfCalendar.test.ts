// 本人用カレンダーの設定（calendar.self / setSelf / clearSelf）
import { beforeEach, describe, expect, it } from 'vitest';
import { calendarKeys, parseEventRefs } from '../src/core/calendar';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

let env: ReturnType<typeof makeDeps>;
let n = 0;
const tok: Record<string, string> = {};
const id: Record<string, string> = {};
let shared: Record<string, string>;
const platform = makePlatform();
const call = (who: string, action: string, payload?: unknown) =>
  handle(JSON.stringify({ action, payload, token: tok[who] ?? '', clientRequestId: `s${++n}` }), env.deps, platform) as any;

beforeEach(() => {
  env = makeDeps();
  shared = {};
  for (const k of ['maker', 'other'] as const) {
    const r = createStaff(env.deps, null, { name: k, departments: ['kaju'], role: k === 'other' ? 'admin' : 'staff' });
    id[k] = r.staff.id;
    tok[k] = call('', 'auth.login', { staffId: r.staff.id, pin: r.pin }).data.token;
  }
  env.deps.selfCalendars = { find: (s) => (shared[s] ? `cal-${s}` : ''), share: (s, e) => void (shared[s.id] = e), remove: (s) => void delete shared[s] };
  env.deps.hooks = {
    afterChange: (t, _items, only) => {
      const mine = (k: string) => !only || k === `self:${only}`;
      const keep = parseEventRefs(t.calendarEventId).filter((r) => !mine(r.department)).map((r) => `${r.department}|${r.eventId}`);
      const add = calendarKeys(t, env.db.staff.all()).filter((k) => mine(k) && shared[k.slice(5)]).map((k) => `${k}|e${t.id}`);
      return { calendarEventId: [...keep, ...add].join(' ') };
    },
  };
});

describe('本人用カレンダー', () => {
  it('設定すると、今ある自分の「自分だけ」のタスクだけを載せる。やめると外れる', () => {
    const work = { type: 'work', department: 'kaju', title: 'x', shipDate: '2026-12-20', visibility: 'self' };
    const mine = call('maker', 'tasks.create', work).data;
    const theirs = call('other', 'tasks.create', work).data;
    const ref = (t: string) => env.db.tasks.find((x: any) => x.id === t)!.calendarEventId;
    expect(call('maker', 'calendar.self').data).toEqual({ available: true, email: '', url: '' });
    const r = call('maker', 'calendar.setSelf', { email: ' Taro＠Example.com ' }).data;
    expect(r.email).toBe('taro@example.com');
    expect(r.url).toContain(`cid=cal-${id.maker}`);
    expect([ref(mine.id), ref(theirs.id)]).toEqual([`self:${id.maker}|e${mine.id}`, '']);
    expect(call('maker', 'calendar.clearSelf').data.email).toBe('');
    expect([ref(mine.id), shared]).toEqual(['', {}]);
  });

  it('「関係者だけ」は設定した人の分だけ載り、役割の変更・無効・やめるで、その人の分だけ外れる', () => {
    const third = createStaff(env.deps, null, { name: 'third', departments: ['kaju'], role: 'admin' }).staff.id;
    const t = call('maker', 'tasks.create', { type: 'work', department: 'kaju', title: 'x', shipDate: '2026-12-20', visibility: 'private' }).data;
    const who = () => parseEventRefs(env.db.tasks.find((x: any) => x.id === t.id)!.calendarEventId).map((r) => r.department.slice(5)).sort();
    shared[third] = 'c@example.com';
    call('other', 'calendar.setSelf', { email: 'b@example.com' });
    expect(who()).toEqual([id.other]);
    call('maker', 'calendar.setSelf', { email: 'a@example.com' });
    const staff = (action: string, p: object) => {
      const s = env.db.staff.find((x: any) => x.id === third)!;
      const r = call('other', action, { id: third, version: s.version, name: s.name, departments: s.departments, ...p });
      expect(r.ok).toBe(true);
    };
    const all = [id.maker, id.other, third].sort();
    const two = [id.maker, id.other].sort();
    staff('admin.staff.update', { role: 'staff' });
    expect(who()).toEqual(two);
    staff('admin.staff.update', { role: 'admin' });
    expect(who()).toEqual(all);
    staff('admin.staff.setActive', { active: false });
    expect(who()).toEqual(two);
    staff('admin.staff.setActive', { active: true });
    expect(who()).toEqual(all);
    call('maker', 'calendar.clearSelf');
    expect(who()).toEqual([id.other, third].sort());
  });

  it('アドレスは本人の画面にだけ出す（管理者の一覧・名前の一覧・履歴には出さない）', () => {
    call('maker', 'calendar.setSelf', { email: 'taro@example.com' });
    for (const a of ['admin.staff.list', 'auth.staffList', 'masters.get', 'calendar.self', 'auth.me']) {
      const r = call('other', a);
      expect(r.ok, a).toBe(true);
      expect(JSON.stringify(r), a).not.toContain('taro@');
    }
    expect(JSON.stringify(env.db.auditLog.all())).not.toContain('taro@');
  });

  it('形の正しくないアドレスと、準備前は受け付けない', () => {
    for (const email of ['', 'taro', 'a@b', 'a b@example.com', 'a@example.com,b@example.com', 5]) {
      expect(call('maker', 'calendar.setSelf', { email }).error.code).toBe('VALIDATION');
    }
    env.deps.selfCalendars = null;
    expect(call('maker', 'calendar.setSelf', { email: 'taro@example.com' }).error.code).toBe('VALIDATION');
    expect(call('maker', 'calendar.self').data.available).toBe(false);
  });
});
