// タスクの登録・変更・工程・一覧・現場モニターを API 経由で試す。
import { beforeEach, describe, expect, it } from 'vitest';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

let env: ReturnType<typeof makeDeps>;
let platform: ReturnType<typeof makePlatform>;
let admin: string;
let staff: string;
let staffId: string;

function call(action: string, payload?: unknown, token?: string, clientRequestId?: string) {
  return handle(JSON.stringify({ action, payload, token, clientRequestId }), env.deps, platform) as any;
}
function ok(action: string, payload: unknown, token: string) {
  const r = call(action, payload, token);
  if (!r.ok) throw new Error(`${action}: ${r.error.message}`);
  return r.data;
}

const orderInput = {
  type: 'order',
  department: 'kaju',
  shipDate: '2026-12-19',
  customerName: '山田商店',
  shipToName: '安芸青果 様',
  shippingMethod: 'yamato',
  channel: 'phone',
  items: [
    { itemName: 'ミカン', packSize: 5, unit: 'kg', quantity: 10, packageCount: 5 },
    { itemName: '', packSize: '', unit: '', quantity: '' }, // 空行は無視される
  ],
};

beforeEach(() => {
  env = makeDeps(); // 2026-12-19 09:00 JST
  platform = makePlatform();
  const a = createStaff(env.deps, null, { name: '岡宗', departments: ['kaju', 'sanrin', 'ryokka'], role: 'admin' });
  const s = createStaff(env.deps, null, { name: '果樹 太郎', departments: ['kaju'], role: 'staff' });
  staffId = s.staff.id;
  admin = call('auth.login', { staffId: a.staff.id, pin: a.pin }).data.token;
  staff = call('auth.login', { staffId: s.staff.id, pin: s.pin }).data.token;
});

describe('登録', () => {
  it('受注出荷は「未着手」で作られ、品目の空行は捨てられる', () => {
    const t = ok('tasks.create', orderInput, staff);
    expect(t).toMatchObject({ id: 'T00001', type: 'order', status: 'todo', createdBy: staffId, version: 1 });
    expect(t.items).toHaveLength(1);
    expect(t.items[0]).toMatchObject({ itemName: 'ミカン', packSize: 5, unit: 'kg', quantity: 10, packageCount: 5 });
    expect(t.shipToName).toBe('安芸青果 様');
    expect(env.db.taskItems.rows).toHaveLength(1);
  });
  it('自社出荷・作業タスクも「未着手」で作られ、作業タスクは品目を持たない', () => {
    const own = ok('tasks.create', { ...orderInput, type: 'own', title: 'サンプル送付' }, staff);
    expect(own.status).toBe('todo');
    const work = ok('tasks.create', { type: 'work', title: '剪定', department: 'sanrin', shipDate: '2026-12-25', items: [{ itemName: 'x' }] }, staff);
    expect(work.status).toBe('todo');
    expect(work.items).toEqual([]);
    expect(work.customerName).toBe('');
  });
  it('必須項目が足りないと日本語のエラーになる', () => {
    expect(call('tasks.create', { ...orderInput, customerName: '' }, staff).error.message).toBe('注文主または件名を入力してください');
    expect(call('tasks.create', { ...orderInput, shipDate: '' }, staff).error.message).toContain('出荷予定日を入れてください');
    expect(call('tasks.create', { ...orderInput, items: [] }, staff).error.message).toBe('品目を1つ以上入れてください');
    expect(call('tasks.create', { ...orderInput, items: [{ quantity: 3 }] }, staff).error.message).toBe('品目1行目の品名を入力してください');
    expect(call('tasks.create', { type: 'work', department: 'kaju', shipDate: '2026-12-20' }, staff).error.message).toBe('件名を入力してください');
    expect(call('tasks.create', { ...orderInput, department: 'xxx' }, staff).error.message).toBe('部門を選んでください');
  });
  it('同じ clientRequestId で再送しても1件しかできない', () => {
    call('tasks.create', orderInput, staff, 'req-1');
    call('tasks.create', orderInput, staff, 'req-1');
    expect(env.db.tasks.rows).toHaveLength(1);
  });
  it('品目は品名だけあればよい（入り量・単位・数量は任意。果樹も同じ）', () => {
    const t = ok('tasks.create', { ...orderInput, department: 'sanrin', items: [{ itemName: '苗木', unit: '本', quantity: 10 }] }, staff);
    expect(t.items[0]).toMatchObject({ itemName: '苗木', packSize: 0, unit: '本', quantity: 10, packageCount: 0 });
    const k = ok('tasks.create', { ...orderInput, department: 'kaju', items: [{ itemName: 'ミカン（量は後で）' }] }, staff);
    expect(k.items[0]).toMatchObject({ itemName: 'ミカン（量は後で）', packSize: 0, unit: '', quantity: 0 });
  });
  it('自社出荷は件名と送り先名を持ち、取引先は持たない', () => {
    const own = ok('tasks.create', { ...orderInput, type: 'own', title: 'お詫びの品', customerName: 'x' }, staff);
    expect(own).toMatchObject({ title: 'お詫びの品', customerName: '', shipToName: '安芸青果 様' });
  });
});

describe('変更', () => {
  it('版が一致すれば変更でき、古い版だと CONFLICT になる', () => {
    const t = ok('tasks.create', orderInput, staff);
    const u = ok('tasks.update', { ...orderInput, id: t.id, version: 1, shipDate: '2026-12-20' }, staff);
    expect(u.shipDate).toBe('2026-12-20');
    expect(u.version).toBe(2);
    const r = call('tasks.update', { ...orderInput, id: t.id, version: 1 }, staff);
    expect(r.error.code).toBe('CONFLICT');
  });
  it('変わった項目だけを履歴に残す', () => {
    const t = ok('tasks.create', orderInput, staff);
    ok('tasks.update', { ...orderInput, id: t.id, version: 1, shipDate: '2026-12-21' }, staff);
    const last = env.db.auditLog.rows[env.db.auditLog.rows.length - 1];
    expect(last.action).toBe('task.update');
    expect(JSON.parse(last.after)).toEqual({ shipDate: '2026-12-21' });
  });
});

describe('工程の変更', () => {
  it('出荷済みにすると完了者・完了日時が入り、1段戻すと消える', () => {
    const t = ok('tasks.create', orderInput, staff);
    let s = ok('tasks.transition', { id: t.id, action: 'advance', from: 'todo' }, staff);
    s = ok('tasks.transition', { id: t.id, action: 'advance', from: s.status }, staff);
    expect(s.status).toBe('done');
    expect(s.completedAt).toBe(''); // 出荷の「完了」はまだ終わりではない
    s = ok('tasks.transition', { id: t.id, action: 'advance', from: s.status }, staff);
    expect(s.status).toBe('shipped');
    expect(s.completedBy).toBe(staffId);
    expect(s.completedAt).toBe('2026-12-19T00:00:00.000Z');
    const b = ok('tasks.transition', { id: t.id, action: 'back', from: 'shipped' }, staff);
    expect(b.status).toBe('done');
    expect(b.completedBy).toBe('');
  });
  it('横並びのボタン：工程の中のどの状態にもできる（飛ばす・戻す）', () => {
    const t = ok('tasks.create', orderInput, staff);
    const s = ok('tasks.transition', { id: t.id, action: 'set', to: 'shipped', from: 'todo' }, staff);
    expect(s).toMatchObject({ status: 'shipped', completedBy: staffId });
    const back = ok('tasks.transition', { id: t.id, action: 'set', to: 'doing', from: 'shipped' }, staff);
    expect(back).toMatchObject({ status: 'doing', completedBy: '', startDate: '2026-12-19' });
    expect(call('tasks.transition', { id: t.id, action: 'set', to: 'cancelled', from: 'doing' }, staff).error.code).toBe('VALIDATION');
    const w = ok('tasks.create', { type: 'work', title: '剪定', department: 'sanrin', shipDate: '2026-12-25' }, staff);
    expect(call('tasks.transition', { id: w.id, action: 'set', to: 'shipped', from: 'todo' }, staff).error.message).toBe('その状態にはできません');
  });
  it('画面の状態が古いと CONFLICT になり、二重に進まない', () => {
    const t = ok('tasks.create', orderInput, staff);
    ok('tasks.transition', { id: t.id, action: 'advance', from: 'todo' }, staff);
    const r = call('tasks.transition', { id: t.id, action: 'set', to: 'done', from: 'todo' }, admin);
    expect(r.error.code).toBe('CONFLICT');
    expect(r.error.message).toContain('作業中');
    expect(env.db.tasks.rows[0].status).toBe('doing');
  });
  it('作業タスクを作業中にすると開始日が入り、未着手に戻すと消える。完了で終わる', () => {
    const w = ok('tasks.create', { type: 'work', title: '剪定', department: 'sanrin', shipDate: '2026-12-25' }, staff);
    const d = ok('tasks.transition', { id: w.id, action: 'set', to: 'doing', from: 'todo' }, staff);
    expect(d.startDate).toBe('2026-12-19');
    const back = ok('tasks.transition', { id: w.id, action: 'back', from: 'doing' }, staff);
    expect(back.startDate).toBe('');
    const done = ok('tasks.transition', { id: w.id, action: 'set', to: 'done', from: 'todo' }, staff);
    expect(done).toMatchObject({ status: 'done', completedBy: staffId });
  });
  it('キャンセルして1段戻すと、キャンセル前の状態に戻る', () => {
    const t = ok('tasks.create', orderInput, staff);
    ok('tasks.transition', { id: t.id, action: 'advance', from: 'todo' }, staff);
    ok('tasks.transition', { id: t.id, action: 'cancel', from: 'doing' }, staff);
    const b = ok('tasks.transition', { id: t.id, action: 'back', from: 'cancelled' }, staff);
    expect(b.status).toBe('doing');
  });
  it('未着手より前には戻せない', () => {
    const t = ok('tasks.create', orderInput, staff);
    expect(call('tasks.transition', { id: t.id, action: 'back', from: 'todo' }, staff).error.message).toBe('これより前には戻せません');
  });
  it('以前の状態名で保存された行も読み替えて扱える', () => {
    const t = ok('tasks.create', orderInput, staff);
    env.db.tasks.update(t.id, { status: 'packed' as any });
    expect(ok('tasks.get', { id: t.id }, staff).task.status).toBe('done');
    expect(ok('tasks.transition', { id: t.id, action: 'advance', from: 'done' }, staff).status).toBe('shipped');
  });
});

describe('一覧', () => {
  beforeEach(() => {
    ok('tasks.create', { ...orderInput, shipDate: '2026-12-18', customerName: '遅れ商店' }, staff); // 昨日・未完了
    ok('tasks.create', { ...orderInput, shipDate: '2026-12-19', customerName: '今日商店' }, staff);
    ok('tasks.create', { ...orderInput, shipDate: '2026-12-22', customerName: '来週商店', department: 'sanrin' }, staff);
    ok('tasks.create', { type: 'work', title: '草刈り', department: 'ryokka', shipDate: '2026-12-19' }, staff);
  });
  it('本日：予定日が今日のものと、予定日を過ぎて終わっていないもの', () => {
    const r = ok('tasks.list', { scope: 'today' }, staff);
    expect(r.today).toBe('2026-12-19');
    expect(r.tasks.map((t: any) => t.customerName || t.title)).toEqual(['遅れ商店', '今日商店', '草刈り']);
  });
  it('本日：予定日を過ぎたものを今日発送すると、終わったものとして本日に残る', () => {
    const late = env.db.tasks.rows.find((x: any) => x.customerName === '遅れ商店');
    for (const from of ['todo', 'doing', 'done']) ok('tasks.transition', { id: late.id, action: 'advance', from }, staff);
    const r = ok('tasks.list', { scope: 'today' }, staff);
    expect(r.tasks.find((t: any) => t.id === late.id)?.status).toBe('shipped');
    env.advance(86_400_000); // 翌日には出ない
    expect(ok('tasks.list', { scope: 'today' }, staff).tasks.find((t: any) => t.id === late.id)).toBeUndefined();
  });
  it('本日：tomorrow を付けると、明日の分も一緒に返す（付けなければ今までどおり）', () => {
    ok('tasks.create', { ...orderInput, shipDate: '2026-12-20', customerName: '明日商店' }, staff);
    const names = (r: any) => r.tasks.map((t: any) => t.customerName || t.title);
    const plain = ok('tasks.list', { scope: 'today' }, staff);
    expect(names(plain)).not.toContain('明日商店');
    expect(plain.tomorrow).toBeUndefined();
    const r = ok('tasks.list', { scope: 'today', tomorrow: true }, staff);
    expect(r.tomorrow).toBe('2026-12-20');
    expect(names(r)).toEqual(['遅れ商店', '今日商店', '草刈り', '明日商店']);
  });
  it('部門と種別で絞り込める', () => {
    expect(ok('tasks.list', { scope: 'open', department: 'sanrin' }, staff).tasks).toHaveLength(1);
    expect(ok('tasks.list', { scope: 'open', types: ['work'] }, staff).tasks).toHaveLength(1);
  });
  it('履歴：終わったものだけを、取引先や品目で探せる', () => {
    const t = env.db.tasks.rows.find((x: any) => x.customerName === '今日商店');
    ok('tasks.transition', { id: t.id, action: 'cancel', from: 'todo' }, staff);
    expect(ok('tasks.list', { scope: 'open' }, staff).tasks).toHaveLength(3);
    expect(ok('tasks.list', { scope: 'closed' }, staff).tasks).toHaveLength(1);
    expect(ok('tasks.list', { scope: 'closed', q: 'ミカン' }, staff).tasks).toHaveLength(1);
    expect(ok('tasks.list', { scope: 'closed', q: '安芸青果' }, staff).tasks).toHaveLength(1);
    expect(ok('tasks.list', { scope: 'closed', q: 'ゆず' }, staff).tasks).toHaveLength(0);
    expect(ok('tasks.list', { scope: 'closed', from: '2026-12-20' }, staff).tasks).toHaveLength(0);
  });
  it('詳細で変更履歴と操作した人の名前が見られる', () => {
    const t = env.db.tasks.rows[0];
    ok('tasks.transition', { id: t.id, action: 'advance', from: 'todo' }, staff);
    const d = ok('tasks.get', { id: t.id }, admin);
    expect(d.history[0]).toMatchObject({ action: 'task.transition', whoName: '果樹 太郎' });
    expect(d.canBack).toBe(true);
  });
});

describe('現場モニター', () => {
  let key: string;
  let deviceToken: string;
  beforeEach(() => {
    const r = ok('admin.devices.create', { name: '選果場1', department: 'kaju' }, admin);
    key = r.key;
    deviceToken = call('auth.monitor', { key }).data.token;
    ok('tasks.create', { ...orderInput, customerName: '果樹の店' }, staff);
    ok('tasks.create', { ...orderInput, customerName: '山林の店', department: 'sanrin' }, staff);
  });
  it('鍵でログインでき、自分の部門の本日分だけが見え、取引先・送り先名は見えて受付経路は見えない', () => {
    const r = ok('tasks.list', {}, deviceToken);
    expect(r.tasks).toHaveLength(1);
    expect(r.tasks[0].customerName).toBe('果樹の店');
    expect(r.tasks[0].shipToName).toBe('安芸青果 様');
    expect(r.tasks[0].channel).toBe('');
  });
  it('これからの予定と履歴も、自分の部門の分だけ見られる（ほかの部門を指定しても自分の部門）', () => {
    ok('tasks.create', { ...orderInput, customerName: '来週の店', shipDate: '2026-12-28' }, staff);
    const open = ok('tasks.list', { scope: 'open', department: 'sanrin' }, deviceToken);
    expect(open.tasks.map((t: any) => t.customerName)).toHaveLength(2);
    expect(open.tasks.every((t: any) => t.department === 'kaju')).toBe(true);
    expect(open.tasks.every((t: any) => t.channel === '')).toBe(true);
    const t = env.db.tasks.rows.find((x: any) => x.customerName === '果樹の店');
    ok('tasks.transition', { id: t.id, action: 'set', to: 'shipped', from: 'todo' }, deviceToken);
    ok('tasks.transition', {
      id: env.db.tasks.rows.find((x: any) => x.customerName === '山林の店').id,
      action: 'set',
      to: 'shipped',
      from: 'todo',
    }, staff);
    const closed = ok('tasks.list', { scope: 'closed' }, deviceToken);
    expect(closed.tasks.map((x: any) => x.customerName)).toEqual(['果樹の店']);
  });
  it('工程は進められるが、登録・キャンセル・管理はできない', () => {
    const t = env.db.tasks.rows[0];
    const s = ok('tasks.transition', { id: t.id, action: 'advance', from: 'todo' }, deviceToken);
    expect(s.status).toBe('doing');
    expect(env.db.auditLog.rows.at(-1).who).toBe('D01');
    expect(call('tasks.transition', { id: t.id, action: 'cancel', from: 'doing' }, deviceToken).error.code).toBe('FORBIDDEN');
    expect(call('tasks.create', orderInput, deviceToken).error.code).toBe('FORBIDDEN');
    expect(call('admin.staff.list', undefined, deviceToken).error.code).toBe('FORBIDDEN');
  });
  it('ほかの部門のタスクは進められない', () => {
    const t = env.db.tasks.rows.find((x: any) => x.department === 'sanrin');
    expect(call('tasks.transition', { id: t.id, action: 'advance', from: 'todo' }, deviceToken).error.code).toBe('FORBIDDEN');
  });
  it('端末を無効にすると、すぐに使えなくなる。鍵を作り直すと古い鍵は使えない', () => {
    ok('admin.devices.setActive', { id: 'D01', active: false }, admin);
    expect(call('tasks.list', {}, deviceToken).error.code).toBe('AUTH_REQUIRED');
    ok('admin.devices.setActive', { id: 'D01', active: true }, admin);
    const r = ok('admin.devices.resetKey', { id: 'D01' }, admin);
    expect(call('auth.monitor', { key }).ok).toBe(false);
    expect(call('auth.monitor', { key: r.key }).ok).toBe(true);
  });
  it('鍵はシートに平文で保存しない', () => {
    expect(JSON.stringify(env.db.devices.rows)).not.toContain(key);
  });
});

describe('外への反映（カレンダー）', () => {
  it('作成・変更のたびに呼ばれ、予定IDが保存される。失敗しても操作は成功する', () => {
    const calls: string[] = [];
    env.deps.hooks = {
      afterChange: (t) => {
        calls.push(t.status);
        return { calendarEventId: 'ev-1' };
      },
    };
    const t = ok('tasks.create', orderInput, staff);
    expect(t.calendarEventId).toBe('ev-1');
    expect(env.db.tasks.rows[0].calendarEventId).toBe('ev-1');
    env.deps.hooks = {
      afterChange: () => {
        throw new Error('calendar down');
      },
    };
    const s = call('tasks.transition', { id: t.id, action: 'advance', from: 'todo' }, staff);
    expect(s.ok).toBe(true);
    expect(calls).toEqual(['todo']);
  });
});

describe('完全に削除', () => {
  const lead = (departments: string[]) => {
    const s = createStaff(env.deps, null, { name: `主担当${departments}`, departments, role: 'lead' });
    return call('auth.login', { staffId: s.staff.id, pin: s.pin }).data.token as string;
  };
  it('タスクと品目が消え、消した記録が残り、番号は使い回さない', () => {
    ok('tasks.create', orderInput, staff);
    const t = ok('tasks.create', orderInput, staff);
    const seen: string[] = [];
    env.deps.hooks = { beforeDelete: (x) => void seen.push(x.id) };
    expect(ok('tasks.delete', { id: t.id, version: t.version }, admin)).toEqual({ id: 'T00002' });
    expect(seen).toEqual(['T00002']); // カレンダーの予定を消す合図
    expect(env.db.tasks.rows.map((x) => x.id)).toEqual(['T00001']);
    expect(env.db.taskItems.rows.map((x) => x.taskId)).toEqual(['T00001']);
    expect(call('tasks.get', { id: t.id }, admin).error.code).toBe('NOT_FOUND');
    const log = env.db.auditLog.rows.find((x) => x.action === 'task.delete');
    expect(JSON.parse(log.before)).toMatchObject({ id: 'T00002', customerName: '山田商店', items: [{ itemName: 'ミカン' }] });
    expect(ok('tasks.create', orderInput, staff).id).toBe('T00003');
  });
  it('スタッフは消せず、主担当は自分の部門だけ', () => {
    const t = ok('tasks.create', orderInput, staff);
    const p = { id: t.id, version: t.version };
    expect(call('tasks.delete', p, staff).error.code).toBe('FORBIDDEN');
    expect(call('tasks.delete', p, lead(['sanrin'])).error.code).toBe('FORBIDDEN');
    expect(call('tasks.delete', p, lead(['kaju'])).ok).toBe(true);
  });
  it('ほかの人が変えたあとや、カレンダーの予定を消せないときは消さない', () => {
    const t = ok('tasks.create', orderInput, staff);
    expect(call('tasks.delete', { id: t.id, version: 99 }, admin).error.code).toBe('CONFLICT');
    env.deps.hooks = { beforeDelete: () => { throw new Error('calendar down'); } };
    expect(call('tasks.delete', { id: t.id, version: t.version }, admin).ok).toBe(false);
    expect(env.db.tasks.rows).toHaveLength(1);
    expect(env.db.auditLog.rows.some((x) => x.action === 'task.delete')).toBe(false);
  });
});
