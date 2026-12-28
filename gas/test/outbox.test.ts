// 未送信の箱：送る順番、版の進め方、重ね方、やめ方と、サーバー側の二重登録防止。
import { describe, expect, it } from 'vitest';
import { advance, discard, nextEntry, overlay, type Entry } from '../../web/src/outboxCore';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

const entry = (id: string, x: Partial<Entry> = {}): Entry => ({
  id, requestId: id, owner: 'S1', action: 'tasks.transition', payload: {}, taskId: 'T1', base: 3, label: '', what: '', at: 0, tries: 0, serverTries: 0, ...x,
});

describe('未送信の箱', () => {
  it('押した順に送る。ほかの人の分・直している途中・受け付けられなかったものは飛ばす', () => {
    const list = [entry('a', { owner: 'S2' }), entry('b', { held: true }), entry('c', { error: 'だめ' }), entry('d'), entry('e')];
    expect(nextEntry(list, 'S1')?.id).toBe('d');
    expect(nextEntry(list, 'S3')).toBeUndefined();
  });

  it('自分の操作で進んだ分だけ、次の操作の版を進める', () => {
    const [a, b, c] = [entry('a'), entry('b'), entry('c', { taskId: 'T2' })];
    expect(advance([a, b, c], a, 4).map((e) => e.base)).toEqual([3, 4, 3]);
  });

  it('間にほかの人の変更が入っていたら版を進めない（サーバーが「ほかの人が変更した」と判断する）', () => {
    const [a, b] = [entry('a'), entry('b')];
    expect(advance([a, b], a, 5)[1].base).toBe(3);
  });

  it('待っている操作を、押した順に重ねる', () => {
    const t = { id: 'T1', status: 'todo', title: '前' };
    const list = [entry('a', { patch: { title: '後', status: 'doing' } }), entry('b', { patch: { status: 'done' } }), entry('c', { error: 'x', patch: { title: '出ない' } })];
    expect(overlay(t, list)).toEqual({ id: 'T1', status: 'done', title: '後' });
  });

  it('やめると、同じタスクへのあとの操作も一緒にやめる', () => {
    const list = [entry('a'), entry('b', { taskId: 'T2' }), entry('c'), entry('n1', { taskId: '' }), entry('n2', { taskId: '' })];
    expect(discard(list, 'a').map((e) => e.id)).toEqual(['b', 'n1', 'n2']);
    expect(discard(list, 'c').map((e) => e.id)).toEqual(['a', 'b', 'n1', 'n2']);
    expect(discard(list, 'n1').map((e) => e.id)).toEqual(['a', 'b', 'c', 'n2']);
  });
});

it('同じ番号の登録は、短期保存が消えたあとに送り直しても1件だけ', () => {
  const { deps } = makeDeps();
  const { staff, pin } = createStaff(deps, null, { name: '果樹', departments: ['kaju'], role: 'staff' });
  const other = createStaff(deps, null, { name: '別の人', departments: ['kaju'], role: 'staff' });
  const login = (id: string, p: string) => (handle(JSON.stringify({ action: 'auth.login', payload: { staffId: id, pin: p } }), deps, makePlatform()) as any).data.token as string;
  const send = (token: string) =>
    handle(
      JSON.stringify({ action: 'tasks.create', token, clientRequestId: 'same-1', payload: { type: 'own', title: 'テスト', department: 'kaju', shipDate: '2026-12-20', items: [{ itemName: 'ゆず' }] } }),
      deps,
      makePlatform(), // 毎回新しくして、6時間たって記録が消えた状態にする
    ) as any;
  const token = login(staff.id, pin);
  const first = send(token);
  const second = send(token);
  expect(first.ok && second.ok).toBe(true);
  expect(second.data.id).toBe(first.data.id);
  expect(second.data.items).toHaveLength(1);
  expect(deps.db.tasks.all()).toHaveLength(1);
  // 番号が同じでも、別の人の登録は別のもの
  expect(send(login(other.staff.id, other.pin)).data.id).not.toBe(first.data.id);
});
