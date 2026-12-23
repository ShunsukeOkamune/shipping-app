// 管理者がPINを忘れたときの作り直し（GASのエディタから実行する）。
import { expect, it } from 'vitest';
import { createStaff, recoverAdminPin } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

it('管理者が1人ならそのまま、2人以上なら名前で選んでPINを作り直す', () => {
  const { deps } = makeDeps();
  const platform = makePlatform();
  let n = 0;
  const login = (staffId: string, pin: string) =>
    handle(JSON.stringify({ action: 'auth.login', payload: { staffId, pin }, clientRequestId: `r${++n}` }), deps, platform) as any;
  const a = createStaff(deps, null, { name: '甲', departments: ['kaju'], role: 'admin' });
  createStaff(deps, null, { name: '乙', departments: ['kaju'], role: 'staff' });
  expect(login(a.staff.id, a.pin).ok).toBe(true);

  const r = recoverAdminPin(deps, '').result!;
  expect(r.staff.id).toBe(a.staff.id);
  expect(deps.db.sessions.all().filter((s) => s.staffId === a.staff.id)).toEqual([]);
  if (r.pin !== a.pin) expect(login(a.staff.id, a.pin).ok).toBe(false);
  expect(login(a.staff.id, r.pin).ok).toBe(true);

  createStaff(deps, null, { name: '丙', departments: ['kaju'], role: 'admin' });
  expect(recoverAdminPin(deps, '')).toEqual({ names: ['甲', '丙'] });
  expect(recoverAdminPin(deps, '乙').result).toBeUndefined();
  expect(recoverAdminPin(deps, '丙').result!.staff.name).toBe('丙');
});
