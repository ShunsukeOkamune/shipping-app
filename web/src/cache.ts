// 前回読み込んだ内容を端末に覚えておき、次に開いたときすぐ表示する（そのあと最新に読み直す）。
// GAS は1回の通信に2〜3秒かかるため、待たずに画面を出すための工夫。
import { NS } from './ns';

const PREFIX = `${NS}cache.`;

export function getCached<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function setCached(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // 容量いっぱいなどで保存できなくても、表示には困らない
  }
}

/** 覚えている内容すべて（取引先・品名の候補を集めるのに使う） */
export function cachedValues(): unknown[] {
  const out: unknown[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX)) out.push(getCached(k.slice(PREFIX.length)));
  }
  return out;
}

/** 削除したタスクを、覚えている一覧と詳細から取り除く（消えたカードが一瞬出ないように） */
export function forgetTask(id: string): void {
  removeCached(`detail.${id}`);
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(PREFIX)) continue;
    const key = k.slice(PREFIX.length);
    const v = getCached<{ tasks?: { id: string }[] }>(key);
    if (Array.isArray(v?.tasks) && v.tasks.some((t) => t.id === id)) setCached(key, { ...v, tasks: v.tasks.filter((t) => t.id !== id) });
  }
}

export function removeCached(key: string): void {
  localStorage.removeItem(PREFIX + key);
}

/** ログアウト・ログイン時に消す（別の人の内容を出さないため） */
export function clearCache(): void {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX)) localStorage.removeItem(k);
  }
}
