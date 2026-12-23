// 2026-12-21：部門ごとの出荷方法の初期値と、出荷方法の重複のまとめ。
import { beforeEach, describe, expect, it } from 'vitest';
import { createStaff } from '../src/handlers/admin';
import { mergeDuplicateMethods } from '../src/handlers/devices';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

let env: ReturnType<typeof makeDeps>;
let platform: ReturnType<typeof makePlatform>;
let admin: string;
let lead: string;
let staff: string;
let n = 0;

function call(action: string, payload: unknown, token: string) {
  return handle(JSON.stringify({ action, payload, token, clientRequestId: `s${++n}` }), env.deps, platform) as any;
}

beforeEach(() => {
  env = makeDeps();
  platform = makePlatform();
  const login = (name: string, departments: string[], role: 'admin' | 'lead' | 'staff') => {
    const s = createStaff(env.deps, null, { name, departments, role });
    return call('auth.login', { staffId: s.staff.id, pin: s.pin }, '').data.token as string;
  };
  admin = login('岡宗', ['kaju', 'sanrin', 'ryokka'], 'admin');
  lead = login('山林 花子', ['sanrin'], 'lead');
  staff = login('果樹 太郎', ['kaju'], 'staff');
});

describe('出荷方法の初期値（部門ごと）', () => {
  it('管理者はどの部門も、主担当は自分の部門だけ変えられ、スタッフは変えられない', () => {
    expect(call('settings.defaultShippingMethod', { department: 'kaju', shippingMethod: 'yamato' }, admin).ok).toBe(true);
    expect(call('settings.defaultShippingMethod', { department: 'sanrin', shippingMethod: 'sagawa' }, lead).ok).toBe(true);
    expect(call('settings.defaultShippingMethod', { department: 'kaju', shippingMethod: '' }, lead).error.code).toBe('FORBIDDEN');
    expect(call('settings.defaultShippingMethod', { department: 'kaju', shippingMethod: '' }, staff).error.code).toBe('FORBIDDEN');
    const m = call('masters.get', undefined, staff).data;
    expect(m.departments.map((d: any) => [d.id, d.defaultShippingMethod])).toEqual([
      ['kaju', 'yamato'],
      ['sanrin', 'sagawa'],
      ['ryokka', ''],
      ['common', ''],
    ]);
  });

  it('使っていない出荷方法は初期値にできない', () => {
    env.db.shippingMethods.update('pickup', { active: false });
    expect(call('settings.defaultShippingMethod', { department: 'kaju', shippingMethod: 'pickup' }, admin).ok).toBe(false);
  });
});

describe('出荷方法の重複のまとめ', () => {
  it('管理画面で足した同じ名前の方法を初期値の方にまとめ、タスクも付け替える', () => {
    env.db.shippingMethods.insert({ id: 'm1', name: '配達', sort: 9, active: true });
    env.db.tasks.insert({ id: 'T00001', shippingMethod: 'm1' } as any);
    env.db.departments.update('kaju', { defaultShippingMethod: 'm1' });
    const log = mergeDuplicateMethods(env.db);
    expect(log).toHaveLength(1);
    expect(env.db.shippingMethods.rows.filter((m: any) => m.name === '配達').map((m: any) => m.id)).toEqual(['delivery']);
    expect(env.db.tasks.rows[0].shippingMethod).toBe('delivery');
    expect(env.db.departments.rows.find((d: any) => d.id === 'kaju').defaultShippingMethod).toBe('delivery');
    expect(mergeDuplicateMethods(env.db)).toEqual([]); // 2回目は何もしない
  });
});
