// API全体の流れ（ログイン、権限、無効化、二重送信）をメモリ上で試す。
import { beforeEach, describe, expect, it } from 'vitest';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

let env: ReturnType<typeof makeDeps>;
let platform: ReturnType<typeof makePlatform>;
let adminId: string;
let adminPin: string;

function call(action: string, payload?: unknown, token?: string, clientRequestId?: string) {
  return handle(JSON.stringify({ action, payload, token, clientRequestId }), env.deps, platform) as any;
}

function login(staffId: string, pin: string) {
  return call('auth.login', { staffId, pin });
}

beforeEach(() => {
  env = makeDeps();
  platform = makePlatform();
  const r = createStaff(env.deps, null, { name: '岡宗', departments: ['kaju', 'sanrin', 'ryokka'], role: 'admin' });
  adminId = r.staff.id;
  adminPin = r.pin;
});

describe('ログイン', () => {
  it('正しいPINでトークンが返り、そのトークンで自分の情報が取れる', () => {
    const r = login(adminId, adminPin);
    expect(r.ok).toBe(true);
    expect(r.data.token).toMatch(/^[0-9a-f]{64}$/);
    expect(r.data.staff).toMatchObject({ id: adminId, name: '岡宗', role: 'admin' });
    expect(r.data.staff.pinHash).toBeUndefined();
    const me = call('auth.me', undefined, r.data.token);
    expect(me.ok).toBe(true);
    expect(me.data.staff.id).toBe(adminId);
  });

  it('トークンそのものはシートに保存しない', () => {
    const r = login(adminId, adminPin);
    expect(env.db.sessions.rows).toHaveLength(1);
    expect(JSON.stringify(env.db.sessions.rows)).not.toContain(r.data.token);
  });

  it('PINは平文で保存しない', () => {
    expect(JSON.stringify(env.db.staff.rows)).not.toContain(`"${adminPin}"`);
  });

  it('PINを間違えると失敗し、5回目でロックされ、正しいPINでも15分は入れない', () => {
    const wrong = adminPin === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect(login(adminId, wrong).error.code).toBe('AUTH_FAILED');
    expect(login(adminId, wrong).error.code).toBe('LOCKED');
    expect(login(adminId, adminPin).error.code).toBe('LOCKED');
    env.advance(15 * 60_000 + 1);
    expect(login(adminId, adminPin).ok).toBe(true);
  });

  it('ログインに成功すると失敗回数が0に戻る', () => {
    const wrong = adminPin === '000000' ? '111111' : '000000';
    login(adminId, wrong);
    login(adminId, wrong);
    login(adminId, adminPin);
    expect(env.db.staff.rows[0].failedCount).toBe(0);
  });

  it('トークンは30日で期限切れになる', () => {
    const t = login(adminId, adminPin).data.token;
    env.advance(29 * 86_400_000);
    expect(call('auth.me', undefined, t).ok).toBe(true);
    env.advance(1 * 86_400_000);
    expect(call('auth.me', undefined, t).error.code).toBe('AUTH_REQUIRED');
  });

  it('ログアウトするとトークンが使えなくなる', () => {
    const t = login(adminId, adminPin).data.token;
    call('auth.logout', undefined, t);
    expect(call('auth.me', undefined, t).error.code).toBe('AUTH_REQUIRED');
  });

  it('ログイン前の名前一覧には有効な人だけが出て、PINの情報は含まない', () => {
    const r = call('auth.staffList');
    expect(r.ok).toBe(true);
    expect(r.data).toEqual([{ id: adminId, name: '岡宗', departments: ['kaju', 'sanrin', 'ryokka'] }]);
  });
});

describe('担当者の管理', () => {
  let adminToken: string;
  beforeEach(() => {
    adminToken = login(adminId, adminPin).data.token;
  });

  function addStaff(name = '山田', role = 'staff', departments = ['sanrin']) {
    return call('admin.staff.create', { name, role, departments }, adminToken, `c-${name}`);
  }

  it('担当者を追加すると6桁のPINが返り、そのPINでログインできる', () => {
    const r = addStaff();
    expect(r.ok).toBe(true);
    expect(r.data.pin).toMatch(/^[0-9]{6}$/);
    expect(r.data.staff.id).toBe('S002');
    expect(login(r.data.staff.id, r.data.pin).ok).toBe(true);
  });

  it('無効にした担当者はすぐに使えなくなる（ログイン中のトークンも、新しいログインも）', () => {
    const s = addStaff().data;
    const t = login(s.staff.id, s.pin).data.token;
    expect(call('auth.me', undefined, t).ok).toBe(true);

    const r = call('admin.staff.setActive', { id: s.staff.id, active: false }, adminToken, 'c-off');
    expect(r.ok).toBe(true);
    expect(r.data.revoked).toBe(1);

    expect(call('auth.me', undefined, t).error.code).toBe('AUTH_REQUIRED');
    expect(login(s.staff.id, s.pin).error.code).toBe('AUTH_FAILED');
    expect(call('auth.staffList').data.map((x: any) => x.id)).not.toContain(s.staff.id);
  });

  it('有効に戻すと、またログインできる', () => {
    const s = addStaff().data;
    call('admin.staff.setActive', { id: s.staff.id, active: false }, adminToken, 'c-off');
    call('admin.staff.setActive', { id: s.staff.id, active: true }, adminToken, 'c-on');
    expect(login(s.staff.id, s.pin).ok).toBe(true);
  });

  it('PINを再発行すると古いPINは使えず、新しいPINで入れる。ロックも解除される', () => {
    const s = addStaff().data;
    const wrong = s.pin === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) login(s.staff.id, wrong);
    expect(login(s.staff.id, s.pin).error.code).toBe('LOCKED');

    const r = call('admin.staff.resetPin', { id: s.staff.id }, adminToken, 'c-reset');
    expect(r.ok).toBe(true);
    if (r.data.pin !== s.pin) expect(login(s.staff.id, s.pin).error.code).toBe('AUTH_FAILED');
    expect(login(s.staff.id, r.data.pin).ok).toBe(true);
  });

  it('スタッフや主担当は管理の操作ができない', () => {
    const lead = addStaff('佐藤', 'lead').data;
    const t = login(lead.staff.id, lead.pin).data.token;
    expect(call('admin.staff.list', undefined, t).error.code).toBe('FORBIDDEN');
    expect(call('admin.staff.create', { name: 'x', role: 'staff', departments: [] }, t).error.code).toBe('FORBIDDEN');
    expect(call('masters.get', undefined, t).ok).toBe(true);
  });

  it('ログインしていないと何もできない', () => {
    expect(call('admin.staff.list').error.code).toBe('AUTH_REQUIRED');
    expect(call('masters.get', undefined, 'でたらめ').error.code).toBe('AUTH_REQUIRED');
  });

  it('自分自身は無効にできず、管理者権限も外せない', () => {
    expect(call('admin.staff.setActive', { id: adminId, active: false }, adminToken).error.code).toBe('VALIDATION');
    expect(
      call('admin.staff.update', { id: adminId, name: '岡宗', role: 'staff', departments: ['kaju'] }, adminToken).error.code,
    ).toBe('VALIDATION');
  });

  it('古い版での更新は競合エラーになる', () => {
    const s = addStaff().data;
    const list = call('admin.staff.list', undefined, adminToken).data;
    const v = list.find((x: any) => x.id === s.staff.id).version;
    expect(
      call('admin.staff.update', { id: s.staff.id, version: v, name: '山田太郎', role: 'staff', departments: ['sanrin'] }, adminToken).ok,
    ).toBe(true);
    expect(
      call('admin.staff.update', { id: s.staff.id, version: v, name: '山田次郎', role: 'staff', departments: ['sanrin'] }, adminToken).error.code,
    ).toBe('CONFLICT');
  });

  it('入力の誤りは分かりやすいエラーになる', () => {
    expect(call('admin.staff.create', { name: '', role: 'staff', departments: [] }, adminToken).error.code).toBe('VALIDATION');
    expect(call('admin.staff.create', { name: 'a', role: 'boss', departments: [] }, adminToken).error.code).toBe('VALIDATION');
    expect(call('admin.staff.create', { name: 'a', role: 'staff', departments: ['nai'] }, adminToken).error.code).toBe('VALIDATION');
    expect(addStaff('岡宗').error.code).toBe('VALIDATION');
  });

  it('同じ clientRequestId で再送しても、担当者は1人しか増えない', () => {
    const a = call('admin.staff.create', { name: '田中', role: 'staff', departments: ['kaju'] }, adminToken, 'same-id');
    const b = call('admin.staff.create', { name: '田中', role: 'staff', departments: ['kaju'] }, adminToken, 'same-id');
    expect(a.ok).toBe(true);
    expect(b).toEqual(a);
    expect(env.db.staff.rows.filter((s: any) => s.name === '田中')).toHaveLength(1);
  });

  it('管理の操作は履歴に残る', () => {
    const s = addStaff().data;
    call('admin.staff.setActive', { id: s.staff.id, active: false }, adminToken, 'c-off');
    expect(env.db.auditLog.rows.map((r: any) => r.action)).toEqual(['admin.staff.create', 'admin.staff.disable']);
  });
});

describe('候補とエラー処理', () => {
  it('候補には部門・有効な担当者・出荷方法が入る', () => {
    const t = login(adminId, adminPin).data.token;
    const r = call('masters.get', undefined, t);
    expect(r.data.departments.map((d: any) => d.name)).toEqual(['果樹', '山林', '緑化', '共通']);
    expect(r.data.shippingMethods.map((d: any) => d.name)).toEqual(['ヤマト', '佐川', '引取', '配達', 'ヤマト産直', '佐川産直']);
    expect(r.data.staff).toHaveLength(1);
  });

  it('壊れた送信内容や不明な操作はエラーを返す', () => {
    expect((handle('{', env.deps, platform) as any).error.code).toBe('BAD_REQUEST');
    expect(call('nai.action').error.code).toBe('UNKNOWN_ACTION');
  });
});
