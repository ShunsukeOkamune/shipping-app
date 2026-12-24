// ヘルプの「不具合・要望」：送る・読める範囲・管理者の返事・お知らせ。
import { beforeEach, expect, it } from 'vitest';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

let env: ReturnType<typeof makeDeps>;
let platform: ReturnType<typeof makePlatform>;
let n = 0;
const tok: Record<string, string> = {};
const id: Record<string, string> = {};
const call = (who: string, action: string, payload?: unknown) =>
  handle(JSON.stringify({ action, payload, token: tok[who] ?? '', clientRequestId: `f${++n}` }), env.deps, platform) as any;
const ok = (who: string, action: string, payload?: unknown) => {
  const r = call(who, action, payload);
  expect(r.error).toBeUndefined();
  return r.data;
};
const sent = () => env.deps.outbox!.splice(0).map((x) => [x.staffId, x.title]);

beforeEach(() => {
  env = makeDeps();
  platform = makePlatform();
  for (const [k, role] of [['admin', 'admin'], ['admin2', 'admin'], ['a', 'staff'], ['b', 'lead']] as const) {
    const r = createStaff(env.deps, null, { name: k, departments: ['kaju'], role });
    id[k] = r.staff.id;
    tok[k] = ok('', 'auth.login', { staffId: r.staff.id, pin: r.pin }).token;
  }
});

it('送ると管理者に知らせる。通知に内容は入れない', () => {
  const f = ok('a', 'feedback.create', { kind: 'bug', body: ' ボタンが押せない ', device: 'iPhone' });
  expect(f).toMatchObject({ id: 'F0001', kind: 'bug', body: 'ボタンが押せない', status: 'open', staffName: 'a', device: 'iPhone' });
  expect(JSON.stringify(env.deps.outbox)).not.toContain('ボタン');
  expect(sent()).toEqual([[id.admin, '不具合報告が届きました'], [id.admin2, '不具合報告が届きました']]);
  expect(ok('admin', 'notices.list')).toMatchObject({ unread: 1, notices: [{ kind: 'feedback', taskId: 'F0001' }] });
  expect(ok('admin', 'notices.read', { feedback: true }).unread).toBe(0);
  expect(ok('admin2', 'notices.list').unread).toBe(1);
  // 自分で送った管理者には知らせない
  ok('admin', 'feedback.create', { kind: 'other', body: 'メモ' });
  expect(sent().map((x) => x[0])).toEqual([id.admin2]);
});

it('種類と内容は必須', () => {
  expect(call('a', 'feedback.create', { kind: 'toString', body: 'x' }).error.message).toBe('種類を選んでください');
  expect(call('a', 'feedback.create', { kind: 'bug', body: '  ' }).error.message).toBe('内容を入力してください');
  expect(call('a', 'feedback.create', { kind: 'bug', body: 'あ'.repeat(2001) }).error.message).toContain('2000文字まで');
  expect(env.db.feedback.all()).toEqual([]);
});

it('読めるのは送った本人と管理者だけ。返事は管理者だけが入れられ、本人に知らせる', () => {
  ok('a', 'feedback.create', { kind: 'request', body: '検索がほしい' });
  sent();
  expect(ok('a', 'feedback.list').items).toHaveLength(1);
  expect(ok('b', 'feedback.list').items).toEqual([]);
  expect(ok('admin', 'feedback.list').items).toHaveLength(1);
  expect(call('b', 'feedback.update', { id: 'F0001', status: 'done' }).error.code).toBe('FORBIDDEN');
  expect(call('', 'feedback.list').ok).toBe(false);

  ok('admin', 'feedback.update', { id: 'F0001', status: 'doing', reply: '' });
  expect(sent()).toEqual([[id.a, '機能追加希望：対応中になりました']]);
  ok('admin', 'feedback.update', { id: 'F0001', status: 'done', reply: '入れました' });
  expect(sent()).toEqual([[id.a, '機能追加希望に返事が届きました']]);
  ok('admin', 'feedback.update', { id: 'F0001', status: 'done', reply: '入れました' });
  expect(sent()).toEqual([]);
  expect(ok('a', 'feedback.list').items[0]).toMatchObject({ status: 'done', reply: '入れました' });
});
