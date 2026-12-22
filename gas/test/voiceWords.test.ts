// 音声入力の候補と、聞き違いの直し方を覚える処理
import { describe, expect, it } from 'vitest';
import { voiceLearn, voiceNames } from '../src/handlers/voice';
import { makeDeps } from './helpers';

function setup() {
  const x = makeDeps();
  const task = (id: string, o: object) => x.db.tasks.insert({ id, type: 'order', status: 'todo', title: '', customerName: '', shipToName: '', ...o });
  const item = (id: string, taskId: string, itemName: string) => x.db.taskItems.insert({ id, taskId, itemName });
  task('T1', { customerName: '佐藤園芸', shipToName: '武田芳翠園' });
  task('T2', { customerName: '佐藤園芸' });
  task('T3', { type: 'own', title: '店舗客注' });
  task('T4', { type: 'work', title: '草刈り' });
  task('T5', { customerName: 'やめた商店', status: 'cancelled' });
  item('i1', 'T1', 'ベニシダ 10.5ポット');
  item('i2', 'T2', '花良治');
  item('i3', 'T5', '消した品');
  return x;
}

describe('音声入力の候補', () => {
  it('登録済みの取引先・納品先・品名を、よく使う順に返す（業務タスクとキャンセルは除く）', () => {
    const { deps } = setup();
    expect(voiceNames(deps)).toEqual({
      people: ['佐藤園芸', '武田芳翠園', '店舗客注'],
      items: ['ベニシダ 10.5ポット', '花良治'],
      words: [],
    });
  });

  it('直した名前を覚え、同じ言葉は新しい方に置き換える', () => {
    const { deps, db } = setup();
    expect(voiceLearn(deps, { words: [{ kind: 'item', heard: 'けらじ', correct: '花良治' }, { kind: 'name', heard: '砂糖園芸', correct: '佐藤園芸' }] })).toEqual({ learned: 2 });
    voiceLearn(deps, { words: [{ kind: 'name', heard: '砂糖園芸さん', correct: '武田芳翠園' }] });
    expect(db.voiceWords.rows).toHaveLength(2);
    expect(voiceNames(deps).words).toContainEqual({ kind: 'name', heard: '砂糖園芸さん', correct: '武田芳翠園' });
    // 品名は、うしろに規格が付いた登録でも認める
    expect(voiceLearn(deps, { words: [{ kind: 'item', heard: '紅羊歯', correct: 'ベニシダ' }] })).toEqual({ learned: 1 });
  });

  it('取り違えになるものは覚えない', () => {
    const { deps } = setup();
    const words = [
      { kind: 'name', heard: '佐藤園芸', correct: '武田芳翠園' }, // 登録済みの名前から選び直しただけ
      { kind: 'name', heard: 'さとう', correct: '登録のない店' },
      { kind: 'name', heard: '(株)佐藤園芸', correct: '佐藤園芸' }, // もともと同じ名前とみなす
      { kind: 'x', heard: 'a', correct: '花良治' },
      null,
    ];
    expect(voiceLearn(deps, { words })).toEqual({ learned: 0 });
    expect(() => voiceLearn(deps, {})).toThrow();
  });
});

it('直して覚えた名前は、もとの注文を消しても候補に残る', () => {
  const { deps, db } = setup();
  voiceLearn(deps, { words: [{ kind: 'item', heard: 'けらじ', correct: '花良治' }] });
  db.tasks.remove((t: { id: string }) => t.id === 'T2');
  expect(voiceNames(deps).items).toContain('花良治');
});
