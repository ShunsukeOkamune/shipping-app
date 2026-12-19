// 工程のルール（進める・戻す・キャンセル）と日付の扱い。
import { describe, expect, it } from 'vitest';
import { canCancel, isDateString, jstDate, nextStatuses, previousStatus } from '../src/core/workflow';

describe('進める', () => {
  it('受注出荷は 受注確定→準備中→梱包済→発送済', () => {
    expect(nextStatuses('order', 'confirmed')).toEqual(['preparing']);
    expect(nextStatuses('order', 'preparing')).toEqual(['packed']);
    expect(nextStatuses('order', 'packed')).toEqual(['shipped']);
    expect(nextStatuses('order', 'shipped')).toEqual([]);
  });
  it('自社出荷は 準備中→梱包済→発送済', () => {
    expect(nextStatuses('own', 'preparing')).toEqual(['packed']);
    expect(nextStatuses('own', 'packed')).toEqual(['shipped']);
  });
  it('作業タスクは未着手から作業中にも、いきなり完了にもできる', () => {
    expect(nextStatuses('work', 'todo')).toEqual(['doing', 'done']);
    expect(nextStatuses('work', 'doing')).toEqual(['done']);
    expect(nextStatuses('work', 'done')).toEqual([]);
  });
  it('キャンセルからは進めない', () => {
    expect(nextStatuses('order', 'cancelled')).toEqual([]);
  });
});

describe('1段戻す', () => {
  it('ひとつ前の工程に戻る', () => {
    expect(previousStatus('order', 'shipped')).toBe('packed');
    expect(previousStatus('order', 'preparing')).toBe('confirmed');
    expect(previousStatus('own', 'packed')).toBe('preparing');
  });
  it('手入力の受注出荷は受注確定より前（要確認）には戻らない', () => {
    expect(previousStatus('order', 'confirmed')).toBeNull();
    expect(previousStatus('own', 'preparing')).toBeNull();
    expect(previousStatus('work', 'todo')).toBeNull();
  });
  it('作業タスクの完了は、作業中を経ていれば作業中、飛ばしていれば未着手に戻る', () => {
    expect(previousStatus('work', 'done', { startDate: '2026-12-19' })).toBe('doing');
    expect(previousStatus('work', 'done', { startDate: '' })).toBe('todo');
  });
  it('キャンセルはキャンセル前の状態に戻る', () => {
    expect(previousStatus('order', 'cancelled', { cancelledFrom: 'packed' })).toBe('packed');
    expect(previousStatus('order', 'cancelled', { cancelledFrom: null })).toBeNull();
  });
});

describe('キャンセル', () => {
  it('発送前・完了前ならキャンセルできる', () => {
    expect(canCancel('order', 'packed')).toBe(true);
    expect(canCancel('own', 'preparing')).toBe(true);
    expect(canCancel('work', 'doing')).toBe(true);
  });
  it('発送済・完了・キャンセル済はキャンセルできない', () => {
    expect(canCancel('order', 'shipped')).toBe(false);
    expect(canCancel('work', 'done')).toBe(false);
    expect(canCancel('order', 'cancelled')).toBe(false);
  });
});

describe('日付', () => {
  it('日本時間の日付にする（UTCでは前日でも、日本では翌日）', () => {
    expect(jstDate(new Date('2026-12-19T15:30:00Z'))).toBe('2026-12-20');
    expect(jstDate(new Date('2026-12-19T14:59:59Z'))).toBe('2026-12-19');
  });
  it('YYYY-MM-DD の正しい日付だけを受け付ける', () => {
    expect(isDateString('2026-12-20')).toBe(true);
    expect(isDateString('2026-02-30')).toBe(false);
    expect(isDateString('2026/12/20')).toBe(false);
    expect(isDateString('')).toBe(false);
  });
});
