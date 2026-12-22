// 音声入力で使う名前の候補と、聞き違いの直し方を覚える処理。
// 候補はシートに別に持たず、登録済みのタスクから毎回数える（登録した時点で候補に入る）。
import type { Deps, VoiceWord } from '../core/deps';
import { nameKey } from '../core/voice';
import { AppError } from '../core/types';
import { normalizeStatus } from '../core/workflow';

const MAX_NAMES = 500;
const MAX_WORDS = 1000;
const MAX_LEN = 100;

const KINDS: VoiceWord['kind'][] = ['name', 'item'];

/** よく使う順に並べる */
function ranked(count: Map<string, number>): string[] {
  return Array.from(count.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_NAMES)
    .map(([name]) => name);
}

function collect(deps: Deps): { people: string[]; items: string[] } {
  const people = new Map<string, number>();
  const items = new Map<string, number>();
  const add = (m: Map<string, number>, v: string) => {
    const s = (v ?? '').trim();
    if (s) m.set(s, (m.get(s) ?? 0) + 1);
  };
  const live = new Set<string>();
  for (const t of deps.db.tasks.all()) {
    if (t.type === 'work' || normalizeStatus(t.status) === 'cancelled') continue;
    live.add(t.id);
    add(people, t.type === 'order' ? t.customerName : t.title);
    add(people, t.shipToName);
  }
  for (const i of deps.db.taskItems.all()) if (live.has(i.taskId)) add(items, i.itemName);
  // 直して覚えた名前は、もとの注文を削除しても候補に残す（テストの注文で言葉を育てられるように）
  for (const w of deps.db.voiceWords.all()) add(w.kind === 'item' ? items : people, w.correct);
  return { people: ranked(people), items: ranked(items) };
}

export function voiceNames(deps: Deps) {
  const words = deps.db.voiceWords
    .all()
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, MAX_WORDS)
    .map(({ kind, heard, correct }) => ({ kind, heard, correct }));
  return { ...collect(deps), words };
}

/** 「聞こえた言葉 → 正しい名前」を覚える。同じ言葉をもう一度直したら、新しい方に置き換える */
export function voiceLearn(deps: Deps, payload: unknown) {
  const list = (payload as { words?: unknown } | null)?.words;
  if (!Array.isArray(list) || list.length > 60) throw new AppError('VALIDATION', '覚える言葉の形式が正しくありません');
  const known = collect(deps);
  let learned = 0;
  for (const w of list as Partial<VoiceWord>[]) {
    const kind = KINDS.find((k) => k === w?.kind);
    const heard = typeof w?.heard === 'string' ? w.heard.trim() : '';
    const correct = typeof w?.correct === 'string' ? w.correct.trim() : '';
    const key = nameKey(heard);
    if (!kind || !key || !correct || heard.length > MAX_LEN || correct.length > MAX_LEN) continue;
    const names = kind === 'item' ? known.items : known.people;
    // 登録に使われていない名前へは直さない。登録済みの名前を別の名前に直すこともしない（注文先を選び直しただけのとき）
    if (key === nameKey(correct) || !names.some((n) => n === correct || n.startsWith(`${correct} `))) continue;
    if (names.some((n) => nameKey(n) === key)) continue;
    const id = `${kind}:${key}`;
    const cur = deps.db.voiceWords.find((x) => x.id === id);
    const updatedAt = deps.now().toISOString();
    if (cur) deps.db.voiceWords.update(id, { heard, correct, count: cur.correct === correct ? cur.count + 1 : 1, updatedAt });
    else deps.db.voiceWords.insert({ id, kind, heard, correct, count: 1, updatedAt });
    learned++;
  }
  return { learned };
}
