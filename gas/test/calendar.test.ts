import { describe, expect, it } from 'vitest';
import { eventRef, eventSpec, parseEventRefs, taskUrl, type EventContext } from '../src/core/calendar';
import type { Task, TaskItem } from '../src/core/types';

function task(p: Partial<Task> = {}): Task {
  return {
    id: 'T00001',
    type: 'order',
    title: '',
    department: 'kaju',
    status: 'todo',
    shipDate: '2026-12-24',
    startDate: '',
    deliveryDate: '',
    orderDate: '',
    customerName: '山田商店',
    shipToName: '山田商店 安芸店',
    shippingMethod: 'yamato',
    deliveryTime: '',
    sortKey: 0,
    assignees: ['S002'],
    channel: '',
    sourceLink: '',
    fieldNote: '',
    freeeOrderId: '',
    freeeDeliveryId: '',
    freeeSyncStatus: '',
    calendarEventId: '',
    createdBy: 'S001',
    createdAt: '',
    completedBy: '',
    completedAt: '',
    updatedAt: '',
    version: 1,
    ...p,
  };
}

function item(p: Partial<TaskItem> = {}): TaskItem {
  return {
    id: 'T00001-1',
    taskId: 'T00001',
    itemName: 'ミカン',
    packSize: 5,
    unit: 'kg',
    quantity: 10,
    packageCount: 10,
    spare: 0,
    freeeOrderLineId: '',
    ...p,
  };
}

const ctx: EventContext = {
  departmentName: (id) => ({ kaju: '果樹', sanrin: '山林' })[id] ?? '',
  shippingMethodName: (id) => ({ yamato: 'ヤマト運輸' })[id] ?? '',
  staffName: (id) => ({ S002: '岡宗花子' })[id] ?? '',
  appUrl: 'https://example.github.io/shipping-app/',
};

describe('eventSpec', () => {
  it('受注出荷は種別も部門も付けず、取引先・1つ目の品目を名前にする', () => {
    const s = eventSpec(task(), [item(), item({ id: 'T00001-2', itemName: 'ユズ' })], ctx)!;
    expect(s.title).toBe('山田商店 ミカン 5kg×10 他1件');
    expect(s.start).toBe('2026-12-24');
    expect(s.end).toBe('2026-12-24');
    expect(s.description).toContain('状態：未着手');
    expect(s.description).toContain('納品先：山田商店 安芸店');
    expect(s.description).toContain('出荷方法：ヤマト運輸');
    expect(s.description).toContain('・ミカン 5kg×10（10梱包）');
    expect(s.description).toContain('担当：岡宗花子');
    expect(s.description).toContain('https://example.github.io/shipping-app/#/task/T00001');
  });

  it('社内注文・業務タスクも種別を付けず、件名を使う', () => {
    const own = eventSpec(task({ type: 'own', title: '直売所へ', customerName: '' }), [item({ packSize: 0, unit: '本', quantity: 20 })], ctx)!;
    expect(own.title).toBe('直売所へ ミカン 20本');
    const work = eventSpec(task({ type: 'work', title: '剪定', department: 'sanrin', customerName: '', shipToName: '', shippingMethod: '' }), [], ctx)!;
    expect(work.title).toBe('剪定');
    expect(work.description).not.toContain('送り先');
  });

  it('作業中の作業タスクは、始めた日から予定日までの期間にする', () => {
    const t = task({ type: 'work', title: '剪定', status: 'doing', startDate: '2026-12-20' });
    const s = eventSpec(t, [], ctx)!;
    expect(s.start).toBe('2026-12-20');
    expect(s.end).toBe('2026-12-24');
    // 予定日を過ぎてから始めたときは予定日だけ
    expect(eventSpec({ ...t, startDate: '2026-12-26' }, [], ctx)!.start).toBe('2026-12-24');
    // 出荷系は作業中でも出荷予定日だけ
    expect(eventSpec(task({ status: 'doing', startDate: '2026-12-20' }), [], ctx)!.start).toBe('2026-12-24');
  });

  it('終わったものは先頭に✓を付け、キャンセルは載せない', () => {
    expect(eventSpec(task({ status: 'shipped' }), [item()], ctx)!.title).toBe('✓山田商店 ミカン 5kg×10');
    expect(eventSpec(task({ status: 'done' }), [item()], ctx)!.title.startsWith('✓')).toBe(false);
    expect(eventSpec(task({ type: 'work', title: '剪定', status: 'done' }), [], ctx)!.title.startsWith('✓')).toBe(true);
    expect(eventSpec(task({ status: 'cancelled' }), [item()], ctx)).toBeNull();
  });

  it('時刻のあるものは、その時刻の位置に出す', () => {
    const w = (p: Partial<Task>) => eventSpec(task({ type: 'work', title: '会議', customerName: '', shippingMethod: '', ...p }), [], ctx)!;
    const both = w({ startTime: '08:00', deliveryTime: '09:00', status: 'doing', startDate: '2026-12-20' });
    expect([both.title, both.start, both.end, both.time]).toEqual(['会議', '2026-12-24', '2026-12-24', { from: '08:00', to: '09:00' }]);
    expect(w({ deliveryTime: '15:00' })).toMatchObject({ title: '15:00まで 会議', time: { from: '14:00', to: '15:00' } });
    expect(w({ startTime: '13:30' })).toMatchObject({ title: '13:30から 会議', time: { from: '13:30', to: '14:30' } });
    expect(w({ startTime: '23:30' }).time).toEqual({ from: '23:30', to: '24:00' });
    expect(w({ deliveryTime: '00:30' }).time).toEqual({ from: '00:00', to: '00:30' });
    expect(w({ deliveryTime: '00:00' }).time).toBeUndefined();
    expect(w({}).time).toBeUndefined();
    // 引取・配達は、納品日の、時刻の前の1時間
    const p = eventSpec(task({ shippingMethod: 'pickup', deliveryDate: '2026-12-25', deliveryTime: '10:30' }), [], ctx)!;
    expect(p).toMatchObject({ title: '山田商店', start: '2026-12-25', end: '2026-12-25', time: { from: '09:30', to: '10:30' } });
    // ヤマトの時間帯と仮登録は終日
    expect(eventSpec(task({ deliveryTime: '14-16' }), [], ctx)!.time).toBeUndefined();
    expect(eventSpec(task({ status: 'draft', shippingMethod: 'pickup', deliveryTime: '10:30', orderDate: '2026-12-20' }), [], ctx)!.time).toBeUndefined();
  });

  it('日付の形が正しくないものは載せない', () => {
    expect(eventSpec(task({ shipDate: '2026-12-23T15:00:00.000Z' }), [], ctx)).toBeNull();
    const w = task({ type: 'work', title: '剪定', status: 'doing', startDate: 'Sun Dec 20 2026' });
    expect(eventSpec(w, [], ctx)!.start).toBe('2026-12-24');
  });

  it('アプリのURLがなければリンクを入れない', () => {
    expect(eventSpec(task(), [], { ...ctx, appUrl: '' })!.description).not.toContain('#/task/');
  });
});

describe('eventRef / parseEventRefs', () => {
  it('部門IDと予定IDを「|」でつなぎ、戻せる', () => {
    expect(eventRef('kaju', 'abc@google.com')).toBe('kaju|abc@google.com');
    expect(parseEventRefs('kaju|abc@google.com')).toEqual([{ department: 'kaju', eventId: 'abc@google.com' }]);
    expect(eventRef('kaju', '')).toBe('');
  });

  it('「|」のない古い値は、部門に分ける前のカレンダーの予定として扱う', () => {
    expect(parseEventRefs('abc@google.com')).toEqual([{ department: '', eventId: 'abc@google.com' }]);
    expect(parseEventRefs('')).toEqual([]);
  });
});

describe('taskUrl', () => {
  it('末尾の / や # を整える', () => {
    expect(taskUrl('https://a.example/app', 'T1')).toBe('https://a.example/app/#/task/T1');
    expect(taskUrl('https://a.example/app/#/', 'T1')).toBe('https://a.example/app/#/task/T1');
  });
});
