// 時刻のあるもの（引取・配達・業務タスク）の並び順と「4時間を切った」の判定（2026-12-23 岡宗さんの指示）。
import { beforeEach, describe, expect, it } from 'vitest';
import { byOrder, dueAt, isDueSoon } from '../src/core/due';
import { eventSpec } from '../src/core/calendar';
import { parseVoice } from '../src/core/voice';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

const t = (o: object) => ({
  type: 'order' as const, shipDate: '2026-12-23', deliveryDate: '2026-12-23', shippingMethod: 'pickup', deliveryTime: '', createdAt: '2026-12-20T00:00:00.000Z', ...o,
});

describe('期限の時刻', () => {
  it('引取・配達・業務タスクだけ。ヤマト・佐川の時間帯は対象外', () => {
    expect(dueAt(t({ deliveryTime: '09:00' }))).toBe('2026-12-23T09:00');
    expect(dueAt(t({ shippingMethod: 'delivery', deliveryDate: '2026-12-24', deliveryTime: '09:00' }))).toBe('2026-12-24T09:00');
    expect(dueAt(t({ deliveryDate: '', deliveryTime: '09:00' }))).toBe('2026-12-23T09:00');
    expect(dueAt(t({ type: 'work', shippingMethod: '', deliveryDate: '', deliveryTime: '15:30' }))).toBe('2026-12-23T15:30');
    expect(dueAt(t({ shippingMethod: 'yamato', deliveryTime: 'AM' }))).toBe('');
    expect(dueAt(t({}))).toBe('');
    expect(dueAt(t({ shipDate: '', deliveryDate: '', deliveryTime: '09:00' }))).toBe('');
  });

  it('4時間ちょうどはまだ。切ったら・過ぎたら赤', () => {
    const x = t({ deliveryTime: '15:00' });
    expect(isDueSoon(x, new Date('2026-12-23T11:00:00+09:00'))).toBe(false);
    expect(isDueSoon(x, new Date('2026-12-23T11:00:01+09:00'))).toBe(true);
    expect(isDueSoon(x, new Date('2026-12-23T16:00:00+09:00'))).toBe(true);
    expect(isDueSoon(t({}), new Date('2026-12-23T16:00:00+09:00'))).toBe(false);
  });

  it('時刻の早い順が上。手で並べた順より優先し、時刻なしは並べた順のまま', () => {
    const list = [
      t({ id: 'a', sortKey: 1, shippingMethod: 'yamato', deliveryTime: 'AM' }),
      t({ id: 'b', sortKey: 2, deliveryTime: '15:00' }),
      t({ id: 'c', sortKey: 3 }),
      t({ id: 'd', sortKey: 4, type: 'work', shippingMethod: '', deliveryTime: '09:00' }),
      t({ id: 'e', sortKey: 5, shippingMethod: 'delivery', deliveryTime: '15:00' }),
    ];
    expect(list.sort(byOrder).map((x: any) => x.id)).toEqual(['d', 'b', 'e', 'a', 'c']);
  });
});

describe('業務タスクの時間', () => {
  let env: ReturnType<typeof makeDeps>;
  let token = '';
  let n = 0;
  const platform = makePlatform();
  const call = (action: string, payload?: unknown) =>
    handle(JSON.stringify({ action, payload, token, clientRequestId: `due${++n}` }), env.deps, platform) as any;
  beforeEach(() => {
    env = makeDeps();
    token = '';
    const r = createStaff(env.deps, null, { name: '管理', departments: ['kaju'], role: 'admin' });
    token = call('auth.login', { staffId: r.staff.id, pin: r.pin }).data.token;
  });
  const work = { type: 'work', department: 'kaju', title: '剪定', shipDate: '2026-12-19' };

  it('保存でき、一覧で上に並び、カレンダーの説明にも出る', () => {
    const a = call('tasks.create', work).data;
    const b = call('tasks.create', { ...work, deliveryTime: '14:30' }).data;
    expect(a.deliveryTime).toBe('');
    expect(b.deliveryTime).toBe('14:30');
    expect(call('tasks.list', { scope: 'open' }).data.tasks.map((x: any) => x.id)).toEqual([b.id, a.id]);
    const spec = eventSpec(b, [], { departmentName: String, shippingMethodName: String, staffName: String, appUrl: '' });
    expect(spec?.description).toContain('時間：14:30');
    expect(call('tasks.update', { ...b, deliveryTime: '' }).data.deliveryTime).toBe('');
  });

  it('時刻でないものは保存しない', () => {
    expect(call('tasks.create', { ...work, deliveryTime: 'AM' }).error.message).toContain('時間は');
    expect(call('tasks.create', { ...work, deliveryTime: '25:00' }).ok).toBe(false);
  });

  it('音声でも時間を読む', () => {
    const r = parseVoice('件名は剪定、時間は15時', { today: '2026-12-19', shipping: false, departments: [], methods: [], staff: [], channels: [] } as never);
    expect(r.time?.from).toBe('15:00');
  });
});
