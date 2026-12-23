// 「共通」の部門：だれでも登録でき、状態の通知は「共通」の主担当に届く。
import { expect, it } from 'vitest';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

it('共通のタスクを登録でき、知らせる主担当は「共通」に入っている人だけ', () => {
  const { deps } = makeDeps();
  const platform = makePlatform();
  let n = 0;
  const call = (token: string, action: string, payload: unknown) => {
    const r = handle(JSON.stringify({ action, payload, token, clientRequestId: `c${++n}` }), deps, platform) as any;
    expect(r.error).toBeUndefined();
    return r.data;
  };
  const add = (name: string, departments: string[], role: string) => createStaff(deps, null, { name, departments, role });
  const maker = add('登録者', ['kaju'], 'staff');
  const common = add('共通の主担当', ['sanrin', 'common'], 'lead');
  add('果樹の主担当', ['kaju'], 'lead');
  const token = call('', 'auth.login', { staffId: maker.staff.id, pin: maker.pin }).token;
  expect(call(token, 'masters.get', {}).departments.map((d: any) => d.name)).toEqual(['果樹', '山林', '緑化', '共通']);
  const t = call(token, 'tasks.create', { type: 'work', department: 'common', title: '大掃除', shipDate: '2026-12-28' });
  call(token, 'tasks.transition', { id: t.id, action: 'set', to: 'done', from: 'todo' });
  expect(deps.outbox!.map((x) => x.staffId)).toEqual([common.staff.id]);
});
