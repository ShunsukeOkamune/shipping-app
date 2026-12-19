// 工程のルール（状態は 未着手→作業中→完了→出荷済み。作業タスクは完了まで）。
import { describe, expect, it } from 'vitest';
import {
  canCancel,
  isClosed,
  isCompleted,
  isDateString,
  jstDate,
  nextStatuses,
  normalizeStatus,
  previousStatus,
  selectableStatuses,
} from '../src/core/workflow';

describe('工程', () => {
  it('出荷は 未着手→作業中→完了→出荷済み、作業は 未着手→作業中→完了', () => {
    expect(selectableStatuses({ type: 'order', status: 'todo' })).toEqual(['todo', 'doing', 'done', 'shipped']);
    expect(selectableStatuses({ type: 'own', status: 'done' })).toEqual(['todo', 'doing', 'done', 'shipped']);
    expect(selectableStatuses({ type: 'work', status: 'doing' })).toEqual(['todo', 'doing', 'done']);
    expect(selectableStatuses({ type: 'order', status: 'cancelled' })).toEqual([]);
  });
  it('次の状態（モニターのボタン）', () => {
    expect(nextStatuses('order', 'todo')).toEqual(['doing']);
    expect(nextStatuses('order', 'done')).toEqual(['shipped']);
    expect(nextStatuses('order', 'shipped')).toEqual([]);
    expect(nextStatuses('work', 'done')).toEqual([]);
    expect(nextStatuses('order', 'cancelled')).toEqual([]);
  });
  it('出荷の「完了」はまだ終わっていない。作業の「完了」は終わり', () => {
    expect(isClosed({ type: 'order', status: 'done' })).toBe(false);
    expect(isClosed({ type: 'order', status: 'shipped' })).toBe(true);
    expect(isClosed({ type: 'work', status: 'done' })).toBe(true);
    expect(isClosed({ type: 'work', status: 'cancelled' })).toBe(true);
    expect(isCompleted({ type: 'own', status: 'shipped' })).toBe(true);
    expect(isCompleted({ type: 'own', status: 'done' })).toBe(false);
  });
  it('1段戻す。キャンセルからはキャンセル前の状態に戻す', () => {
    expect(previousStatus({ type: 'order', status: 'shipped' })).toBe('done');
    expect(previousStatus({ type: 'work', status: 'done' })).toBe('doing');
    expect(previousStatus({ type: 'order', status: 'todo' })).toBeNull();
    expect(previousStatus({ type: 'order', status: 'cancelled' }, { cancelledFrom: 'done' })).toBe('done');
    expect(previousStatus({ type: 'order', status: 'cancelled' }, { cancelledFrom: null })).toBeNull();
  });
  it('キャンセルは終わる前だけ', () => {
    expect(canCancel({ type: 'order', status: 'done' })).toBe(true);
    expect(canCancel({ type: 'work', status: 'doing' })).toBe(true);
    expect(canCancel({ type: 'order', status: 'shipped' })).toBe(false);
    expect(canCancel({ type: 'work', status: 'done' })).toBe(false);
    expect(canCancel({ type: 'order', status: 'cancelled' })).toBe(false);
  });
  it('以前の状態名を読み替える', () => {
    expect(normalizeStatus('confirmed')).toBe('todo');
    expect(normalizeStatus('preparing')).toBe('doing');
    expect(normalizeStatus('packed')).toBe('done');
    expect(normalizeStatus('shipped')).toBe('shipped');
  });
});

describe('日付', () => {
  it('日本時間の日付', () => {
    expect(jstDate(new Date('2026-12-19T15:30:00Z'))).toBe('2026-12-20');
    expect(jstDate(new Date('2026-12-19T14:59:00Z'))).toBe('2026-12-19');
  });
  it('日付の形式を確かめる', () => {
    expect(isDateString('2026-12-20')).toBe(true);
    expect(isDateString('2026-02-30')).toBe(false);
    expect(isDateString('20261220')).toBe(false);
  });
});
