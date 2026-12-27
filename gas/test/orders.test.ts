// 2026-12-21 の見直し：仮登録・時間指定・並べ替え・出荷方法の1行（docs/notes.md）。
import { beforeEach, describe, expect, it } from 'vitest';
import { autoDeliveryDate, circled, deliveryText, isDirect, isValidTime, timeKind } from '../src/core/shipping';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

let env: ReturnType<typeof makeDeps>;
let platform: ReturnType<typeof makePlatform>;
let token: string;
let n = 0;

function call(action: string, payload?: unknown, t = token) {
  return handle(JSON.stringify({ action, payload, token: t, clientRequestId: `r${++n}` }), env.deps, platform) as any;
}
function ok(action: string, payload?: unknown, t = token) {
  const r = call(action, payload, t);
  if (!r.ok) throw new Error(`${action}: ${r.error.message}`);
  return r.data;
}
function err(action: string, payload?: unknown) {
  const r = call(action, payload);
  expect(r.ok).toBe(false);
  return r.error.message as string;
}

const base = {
  type: 'order',
  department: 'kaju',
  customerName: '山田商店',
  shipDate: '2026-12-19',
  items: [{ itemName: 'ミカン', packSize: 5, unit: 'kg', quantity: 10 }],
};

beforeEach(() => {
  env = makeDeps(); // 2026-12-19 09:00 JST
  platform = makePlatform();
  const a = createStaff(env.deps, null, { name: '岡宗', departments: ['kaju', 'sanrin', 'ryokka'], role: 'admin' });
  token = call('auth.login', { staffId: a.staff.id, pin: a.pin }).data.token;
});

describe('仮登録', () => {
  it('注文主だけで仮登録でき、出荷予定日・品目は未定でよい。状態のボタンでは進められない', () => {
    const t = ok('tasks.create', { type: 'order', department: 'kaju', customerName: '森林組合', draft: true });
    expect(t.status).toBe('draft');
    expect(t.shipDate).toBe('');
    expect(t.items).toEqual([]);
    expect(err('tasks.transition', { id: t.id, action: 'set', to: 'doing', from: 'draft' })).toContain('仮登録');
  });

  it('ふつうの登録は出荷予定日と品目が必須', () => {
    expect(err('tasks.create', { ...base, shipDate: '' })).toContain('仮登録');
    expect(err('tasks.create', { ...base, items: [] })).toContain('品目');
  });

  it('出荷予定日が未定なら納品日も未定になる', () => {
    const t = ok('tasks.create', { ...base, draft: true, shipDate: '', deliveryDate: '2026-12-20' });
    expect(t.deliveryDate).toBe('');
  });

  it('本登録すると未着手になり、そのとき出荷予定日と品目が要る', () => {
    const t = ok('tasks.create', { type: 'own', department: 'kaju', title: '店舗客注', draft: true });
    expect(err('tasks.update', { ...t, register: true })).toContain('出荷予定日');
    const r = ok('tasks.update', { ...t, register: true, shipDate: '2026-12-20', items: base.items });
    expect(r.status).toBe('todo');
    // 本登録のあとは、注文主または件名と品目だけの変更でも仮登録には戻らない
    const r2 = ok('tasks.update', { ...r, fieldNote: '箱は2L' });
    expect(r2.status).toBe('todo');
  });

  it('受注日（なければ登録した日）から、本登録するまで毎日「本日」に出る', () => {
    const t = ok('tasks.create', { type: 'order', department: 'kaju', customerName: '道の駅', draft: true, orderDate: '2026-12-20' });
    const ids = () => ok('tasks.list', { scope: 'today' }).tasks.map((x: any) => x.id);
    expect(ids()).not.toContain(t.id); // 受注日の前日
    env.advance(86_400_000);
    expect(ids()).toContain(t.id);
    env.advance(3 * 86_400_000);
    expect(ids()).toContain(t.id);
    ok('tasks.update', { ...t, register: true, shipDate: '2026-12-30', items: base.items });
    expect(ids()).not.toContain(t.id);
  });

  it('仮登録はキャンセルでき、取り消すと仮登録に戻る', () => {
    const t = ok('tasks.create', { type: 'order', department: 'kaju', customerName: '道の駅', draft: true });
    const c = ok('tasks.transition', { id: t.id, action: 'cancel', from: 'draft' });
    expect(c.status).toBe('cancelled');
    const b = ok('tasks.transition', { id: t.id, action: 'back', from: 'cancelled' });
    expect(b.status).toBe('draft');
  });

  it('一覧では仮登録が先頭に来る', () => {
    ok('tasks.create', base);
    const d = ok('tasks.create', { type: 'order', department: 'kaju', customerName: '道の駅', draft: true });
    expect(ok('tasks.list', { scope: 'open' }).tasks[0].id).toBe(d.id);
  });
});

describe('時間指定', () => {
  it('ヤマト・佐川は決まった時間帯、引取・配達は24時間の時刻、産直は時間指定なし', () => {
    expect(ok('tasks.create', { ...base, shippingMethod: 'yamato', deliveryTime: '14-16' }).deliveryTime).toBe('14-16');
    expect(err('tasks.create', { ...base, shippingMethod: 'yamato', deliveryTime: '12-14' })).toContain('時間指定');
    expect(ok('tasks.create', { ...base, shippingMethod: 'sagawa', deliveryTime: '12-14' }).deliveryTime).toBe('12-14');
    expect(ok('tasks.create', { ...base, shippingMethod: 'pickup', deliveryTime: '09:30' }).deliveryTime).toBe('09:30');
    expect(err('tasks.create', { ...base, shippingMethod: 'delivery', deliveryTime: '9時' })).toContain('24時間');
    expect(ok('tasks.create', { ...base, shippingMethod: 'yamato_direct', deliveryTime: 'AM' }).deliveryTime).toBe('');
  });

  it('受注・社内注文とも、受注日・納品日・受付経路・元資料を持てる', () => {
    const t = ok('tasks.create', {
      type: 'own',
      department: 'kaju',
      title: 'オンライン注文',
      shipDate: '2026-12-19',
      orderDate: '2026-12-18',
      deliveryDate: '2026-12-21',
      channel: 'mail',
      sourceLink: 'https://example.com/a',
      items: base.items,
    });
    expect([t.orderDate, t.deliveryDate, t.channel, t.sourceLink]).toEqual(['2026-12-18', '2026-12-21', 'mail', 'https://example.com/a']);
  });

  it('出荷方法の1行', () => {
    expect(deliveryText({ shippingMethod: 'yamato', deliveryDate: '2026-12-22', deliveryTime: '14-16' }, 'ヤマト')).toBe('ヤマト 12/22 14-16着');
    expect(deliveryText({ shippingMethod: 'yamato', deliveryDate: '2026-12-22', deliveryTime: 'AM' }, 'ヤマト')).toBe('ヤマト 12/22 午前中着');
    expect(deliveryText({ shippingMethod: 'pickup', deliveryDate: '2026-12-22', deliveryTime: '10:30' }, '引取')).toBe('引取 12/22 10:30');
    expect(deliveryText({ shippingMethod: '', deliveryDate: '', deliveryTime: '' }, '')).toBe('未定');
    expect([timeKind('sagawa'), timeKind('delivery'), timeKind('sagawa_direct')]).toEqual(['slots', 'free', 'none']);
    expect(isValidTime('pickup', '24:00')).toBe(false);
    expect([circled(1), circled(21), circled(50), circled(51)]).toEqual(['①', '㉑', '㊿', '(51)']);
  });
});

describe('納品日の自動入力', () => {
  it('ヤマト・佐川は翌日、引取・配達は同日', () => {
    for (const m of ['yamato', 'sagawa']) expect(autoDeliveryDate(m, '2026-12-22')).toBe('2026-12-23');
    for (const m of ['pickup', 'delivery']) expect(autoDeliveryDate(m, '2026-12-22')).toBe('2026-12-22');
  });
  it('産直は入れず、空白のまま登録でき、カードにも日付を出さない', () => {
    for (const m of ['yamato_direct', 'sagawa_direct']) {
      expect([isDirect(m), autoDeliveryDate(m, '2026-12-22')]).toEqual([true, '']);
      const t = ok('tasks.create', { ...base, shippingMethod: m, deliveryDate: '', deliveryTime: '' });
      expect(t.deliveryDate).toBe('');
      expect(deliveryText(t, 'ヤマト産直')).toBe('ヤマト産直');
    }
    expect(isDirect('yamato')).toBe(false);
  });
  it('月末・年末をまたぐ', () => {
    expect(autoDeliveryDate('yamato', '2026-12-31')).toBe('2027-01-01');
    expect(autoDeliveryDate('sagawa', '2028-02-28')).toBe('2028-02-29');
  });
  it('未定・あとから足した方法・日付なしは決めない', () => {
    expect(autoDeliveryDate('', '2026-12-22')).toBe('');
    expect(autoDeliveryDate('SM123', '2026-12-22')).toBe('');
    expect(autoDeliveryDate('yamato', '')).toBe('');
  });
});

describe('並べ替え', () => {
  it('並べ替えた順は全員の一覧で同じになり、あとから登録したものは一番下に入る', () => {
    const a = ok('tasks.create', base);
    env.advance(1000);
    const b = ok('tasks.create', base);
    env.advance(1000);
    const c = ok('tasks.create', base);
    ok('tasks.reorder', { ids: [c.id, a.id, b.id] });
    env.advance(1000);
    const d = ok('tasks.create', base);
    const ids = ok('tasks.list', { scope: 'today' }).tasks.map((x: any) => x.id);
    expect(ids).toEqual([c.id, a.id, b.id, d.id]);
  });

  it('並べ替えでは version が上がらない（編集中の人とぶつからない）', () => {
    const a = ok('tasks.create', base);
    const b = ok('tasks.create', base);
    ok('tasks.reorder', { ids: [b.id, a.id] });
    expect(ok('tasks.update', { ...a, fieldNote: 'x' }).version).toBe(2);
  });

  it('出荷予定日を変えたら、新しい日付のまとまりの一番下に入る', () => {
    const a = ok('tasks.create', { ...base, shipDate: '2026-12-20' });
    env.advance(1000);
    const b = ok('tasks.create', { ...base, shipDate: '2026-12-20' });
    env.advance(1000);
    const c = ok('tasks.create', base);
    ok('tasks.reorder', { ids: [b.id, a.id] });
    env.advance(1000);
    ok('tasks.update', { ...c, shipDate: '2026-12-20' });
    const ids = ok('tasks.list', { scope: 'open' }).tasks.map((x: any) => x.id);
    expect(ids).toEqual([b.id, a.id, c.id]);
  });

  it('モニターは自分の部門のタスクだけ並べ替えられる', () => {
    const k = ok('tasks.create', base);
    const s = ok('tasks.create', { ...base, department: 'sanrin' });
    const dev = ok('admin.devices.create', { name: '加工場', department: 'kaju' });
    const m = call('auth.monitor', { key: dev.key }, '').data.token;
    expect(call('tasks.reorder', { ids: [k.id] }, m).ok).toBe(true);
    expect(call('tasks.reorder', { ids: [k.id, s.id] }, m).error.code).toBe('FORBIDDEN');
  });
});
