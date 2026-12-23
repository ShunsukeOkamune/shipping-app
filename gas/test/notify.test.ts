// お知らせ：だれに何を知らせるか、未確認の数、通知を受け取る端末の登録（docs/handoff.md 10章）。
import { beforeEach, describe, expect, it } from 'vitest';
import { parseWebConfig } from '../src/core/notify';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

let env: ReturnType<typeof makeDeps>;
let platform: ReturnType<typeof makePlatform>;
let n = 0;
const tok: Record<string, string> = {};
const id: Record<string, string> = {};
const call = (who: string, action: string, payload?: unknown) =>
  handle(JSON.stringify({ action, payload, token: tok[who] ?? '', clientRequestId: `n${++n}` }), env.deps, platform) as any;
const ok = (who: string, action: string, payload?: unknown) => {
  const r = call(who, action, payload);
  expect(r.error).toBeUndefined();
  return r.data;
};
/** 直前の操作でスマホに送るもの：{ 名前: 種類 } */
function sent(): Record<string, string> {
  const names = Object.fromEntries(Object.entries(id).map(([k, v]) => [v, k]));
  const out = Object.fromEntries(env.deps.outbox!.map((x) => [names[x.staffId], x.kind]));
  env.deps.outbox!.length = 0;
  return out;
}
const order = (o: object = {}) => ({
  type: 'order',
  department: 'kaju',
  customerName: '山田商店',
  shipToName: '山田 太郎',
  shipDate: '2026-12-25',
  fieldNote: '電話は090',
  items: [{ itemName: 'ミカン', packSize: 5, unit: 'kg', quantity: 10 }],
  ...o,
});

beforeEach(() => {
  env = makeDeps();
  platform = makePlatform();
  const people = [
    ['admin', 'admin', ['sanrin']],
    ['maker', 'staff', ['kaju']],
    ['worker', 'staff', ['kaju']],
    ['other', 'staff', ['kaju']],
    ['lead', 'lead', ['kaju']],
    ['otherLead', 'lead', ['sanrin']],
  ] as const;
  for (const [k, role, departments] of people) {
    const r = createStaff(env.deps, null, { name: k, departments: [...departments], role });
    id[k] = r.staff.id;
    tok[k] = ok('', 'auth.login', { staffId: r.staff.id, pin: r.pin }).token;
  }
  tok.monitor = ok('', 'auth.monitor', { key: ok('admin', 'admin.devices.create', { name: '加工場', department: 'kaju' }).key }).token;
});

describe('だれに知らせるか', () => {
  it('割り当て：新しく担当になった人だけ。自分で自分を担当にしても知らせない', () => {
    const t = ok('maker', 'tasks.create', order({ assignees: [id.worker, id.maker] }));
    expect(env.deps.outbox![0]).toMatchObject({ title: '担当になりました：山田商店 ミカン 5kg×10', body: '予定日 12/25（maker）' });
    expect(sent()).toEqual({ worker: 'assigned' });
    ok('maker', 'tasks.update', { ...t, assignees: [id.worker, id.maker, id.other] });
    expect(sent()).toEqual({ other: 'assigned' });
  });

  it('変更：担当者に、何が変わったかを知らせる。受付経路だけなら知らせない', () => {
    const t = ok('maker', 'tasks.create', order({ assignees: [id.worker] }));
    sent();
    const u = ok('lead', 'tasks.update', { ...t, shipDate: '2026-12-26', items: [{ itemName: 'ゆず' }] });
    expect(env.deps.outbox![0].body).toBe('予定日 12/25→12/26、品目を変更（lead）');
    expect(sent()).toEqual({ worker: 'changed' });
    ok('lead', 'tasks.update', { ...u, channel: 'phone' });
    expect(sent()).toEqual({});
  });

  it('状態：進めても戻しても、担当者・その部門の主担当・登録者に知らせる。操作した人には知らせない', () => {
    const t = ok('maker', 'tasks.create', order({ assignees: [id.worker] }));
    sent();
    const move = (who: string, from: string, to: string) => {
      ok(who, 'tasks.transition', { id: t.id, action: 'set', to, from });
      const title = env.deps.outbox![0].title.split('：')[0];
      return [title, Object.keys(sent()).sort()];
    };
    expect(move('worker', 'todo', 'doing')).toEqual(['作業中', ['lead', 'maker']]);
    expect(move('worker', 'doing', 'done')).toEqual(['作業完了', ['lead', 'maker']]);
    expect(move('monitor', 'done', 'shipped')).toEqual(['処理済', ['lead', 'maker', 'worker']]);
    expect(move('lead', 'shipped', 'doing')).toEqual(['作業中に戻りました', ['maker', 'worker']]);
    // まだ見ていない状態のお知らせは、最新の1件だけ残る
    expect(ok('maker', 'notices.list').notices.map((x: any) => x.title)).toEqual(['作業中に戻りました：山田商店 ミカン 5kg×10']);
    expect(ok('lead', 'notices.list').notices).toEqual([]);
    expect(ok('worker', 'notices.list').notices.map((x: any) => x.kind).sort()).toEqual(['assigned', 'status']);
  });

  it('キャンセルと、その取り消しも知らせる', () => {
    const t = ok('maker', 'tasks.create', order({ assignees: [id.worker] }));
    sent();
    ok('maker', 'tasks.transition', { id: t.id, action: 'cancel', from: 'todo' });
    expect(env.deps.outbox![0].title).toMatch(/^キャンセル：/);
    expect(sent()).toEqual({ worker: 'status', lead: 'status' });
    ok('maker', 'tasks.transition', { id: t.id, action: 'back', from: 'cancelled' });
    expect(env.deps.outbox![0].title).toMatch(/^未着手に戻りました：/);
  });

  it('関係者だけ・自分だけのタスクのことは、見られない人に知らせない', () => {
    const base = { type: 'work', department: 'kaju', title: '面談', shipDate: '2026-12-19' };
    for (const [visibility, assignees] of [['private', [id.worker]], ['self', []]] as const) {
      const t = ok('maker', 'tasks.create', { ...base, visibility, assignees });
      sent();
      ok('maker', 'tasks.transition', { id: t.id, action: 'set', to: 'done', from: 'todo' });
      // 「関係者だけ」は担当者にだけ届き、主担当には届かない
      expect(sent()).toEqual(visibility === 'private' ? { worker: 'status' } : {});
    }
  });

  it('納品先・備考は通知に入れない（ロック画面に出るため）', () => {
    ok('maker', 'tasks.create', order({ assignees: [id.worker] }));
    const s = JSON.stringify(env.deps.outbox);
    expect(s).not.toContain('太郎');
    expect(s).not.toContain('090');
  });

  it('お知らせを残せなくても、タスクの登録は成功する', () => {
    env.db.notices.insertMany = () => {
      throw new Error('x');
    };
    expect(call('maker', 'tasks.create', order({ assignees: [id.worker] })).ok).toBe(true);
  });
});

describe('アプリ内のお知らせ', () => {
  it('未確認の数を一覧と一緒に返し、確認すると減る。ほかの人の分は変わらない', () => {
    const t = ok('maker', 'tasks.create', order({ assignees: [id.worker, id.other] }));
    ok('maker', 'tasks.create', order({ assignees: [id.worker] }));
    expect(ok('worker', 'tasks.list', {}).unread).toBe(2);
    expect(ok('monitor', 'tasks.list', {}).unread).toBeUndefined();
    expect(ok('worker', 'notices.read', { taskId: t.id }).unread).toBe(1);
    expect(ok('worker', 'notices.read', { all: true }).unread).toBe(0);
    expect(ok('worker', 'notices.list').notices.map((x: any) => x.read)).toEqual([true, true]);
    expect(ok('other', 'notices.list').unread).toBe(1);
  });

  it('あとから見られなくなったタスク・削除したタスクの分は出さない。30日で消える', () => {
    const w = ok('maker', 'tasks.create', { type: 'work', department: 'kaju', title: '面談', shipDate: '2026-12-19', assignees: [id.worker] });
    ok('maker', 'tasks.update', { ...w, visibility: 'self' });
    expect(ok('worker', 'notices.list')).toEqual({ unread: 0, notices: [] });
    const t = ok('maker', 'tasks.create', order({ assignees: [id.worker] }));
    ok('admin', 'tasks.delete', { id: t.id, version: 1 });
    expect(env.db.notices.all().some((x) => x.taskId === t.id)).toBe(false);
    env.advance(29 * 86_400_000);
    ok('maker', 'tasks.create', order({ assignees: [id.other] }));
    expect(env.db.notices.all().length).toBe(2);
    env.db.sessions.rows.forEach((s) => (s.expiresAt = '2099-01-01T00:00:00Z'));
    env.advance(2 * 86_400_000);
    ok('maker', 'tasks.create', order({ assignees: [id.other] }));
    expect(env.db.notices.all().length).toBe(2);
  });
});

it('Firebaseの設定は、画面からコピーした形のままでも読める', () => {
  const want = { apiKey: 'AIza-x_1', projectId: 'okamune-task', messagingSenderId: '123', appId: '1:123:web:ab' };
  expect(parseWebConfig(`// 注釈\nconst firebaseConfig = {\n  apiKey: "AIza-x_1",\n  authDomain: "okamune-task.firebaseapp.com",\n  projectId: "okamune-task",\n  messagingSenderId: "123",\n  appId: "1:123:web:ab"\n};`)).toEqual(want);
  expect(parseWebConfig(JSON.stringify(want))).toEqual(want);
  expect(parseWebConfig('')).toBeNull();
});

describe('通知を受け取る端末', () => {
  const token = 'a'.repeat(100);
  const owners = () => env.db.pushTokens.all().map((t) => t.staffId);

  it('登録・付け替え・解除。無効にした人とPINを再発行した人の分は消える', () => {
    ok('worker', 'push.register', { token, label: 'iPhone' });
    ok('worker', 'push.register', { token, label: 'iPhone' });
    expect(owners()).toEqual([id.worker]);
    ok('other', 'push.register', { token });
    expect(owners()).toEqual([id.other]);
    ok('other', 'push.unregister', { token });
    expect(owners()).toEqual([]);
    ok('worker', 'push.register', { token });
    ok('other', 'push.register', { token: 'b'.repeat(100) });
    ok('admin', 'admin.staff.setActive', { id: id.worker, active: false });
    ok('admin', 'admin.staff.resetPin', { id: id.other });
    expect(owners()).toEqual([]);
  });

  it('1人5台まで。古いものから外れる', () => {
    for (let i = 0; i < 6; i++) {
      env.advance(1000);
      ok('worker', 'push.register', { token: String(i).repeat(100) });
    }
    expect(owners().length).toBe(5);
    expect(env.db.pushTokens.find((t) => t.fcmToken === '0'.repeat(100))).toBeUndefined();
  });

  it('試しの通知は、端末があるときだけ。一覧には残さない', () => {
    expect(call('worker', 'push.test').error.code).toBe('VALIDATION');
    ok('worker', 'push.register', { token });
    ok('worker', 'push.test');
    expect(sent()).toEqual({ worker: 'test' });
    expect(ok('worker', 'notices.list').notices).toEqual([]);
    expect(call('monitor', 'push.register', { token }).error.code).toBe('FORBIDDEN');
  });
});
