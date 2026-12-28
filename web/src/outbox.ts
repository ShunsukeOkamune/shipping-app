// 未送信の箱：保存する操作を端末に書いてから、順番に送る（2026-12-28 岡宗さんの指示）。
// 電波がないときや、送る前にアプリを閉じたときも残り、つながったら・次に開いたときに自動で送る。
import { ApiError, call, getToken, isDown, newRequestId, onNet } from './api';
import { NS } from './ns';
import { advance, discard as drop, isLive, nextEntry, retryDelay, type Entry } from './outboxCore';

export type { Entry };
export { isLive };

const KEY = `${NS}outbox`;
/** 箱の中身が変わったときの合図 */
export const OUTBOX_EVENT = 'shipping:outbox';

let ownerOf: () => string = () => '';
let cached: Entry[] | null = null;
/** 端末に書けないときは、開いている間だけ覚える */
let memoryOnly = false;
let sending = '';
let waiters: (() => void)[] = [];

function read(fresh = false): Entry[] {
  if (cached && (!fresh || memoryOnly)) return cached;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    cached = Array.isArray(v) ? (v as Entry[]) : [];
  } catch {
    cached = [];
  }
  return cached;
}

function emit(): void {
  const w = waiters;
  waiters = [];
  w.forEach((f) => f());
  window.dispatchEvent(new Event(OUTBOX_EVENT));
}

function change(fn: (list: Entry[]) => Entry[]): void {
  cached = fn(read(true));
  const text = JSON.stringify(cached);
  try {
    localStorage.setItem(KEY, text);
    memoryOnly = false;
  } catch {
    // いっぱいなら、読み直せる詳細の控えを消して場所を空ける
    for (const k of Object.keys(localStorage)) if (k.startsWith(`${NS}cache.detail.`)) localStorage.removeItem(k);
    try {
      localStorage.setItem(KEY, text);
      memoryOnly = false;
    } catch {
      memoryOnly = true;
    }
  }
  emit();
}

const patchEntry = (id: string, p: Partial<Entry>) => change((l) => l.map((e) => (e.id === id ? { ...e, ...p } : e)));

/** 今ログインしている人の分 */
export function entries(): Entry[] {
  const owner = ownerOf();
  return owner ? read().filter((e) => e.owner === owner) : [];
}

export const findEntry = (id: string): Entry | undefined => entries().find((e) => e.id === id);
export const isSending = (id: string): boolean => sending === id;
/** このタスクの保存が、まだ終わっていないか */
export const isSaving = (taskId: string): boolean => entries().some((e) => e.taskId === taskId && isLive(e));

/** このタスクの保存が終わるまで待つ */
export async function waitSaving(taskId: string): Promise<void> {
  while (isSaving(taskId)) await new Promise<void>((r) => waiters.push(r));
}

type NewEntry = Pick<Entry, 'action' | 'payload' | 'taskId' | 'base' | 'label' | 'what'> & Partial<Entry>;

/** 箱に入れて、送り始める。同じタスクの操作が待っていれば、版はそれに合わせる */
export function enqueue(x: NewEntry): Entry {
  const prev = x.taskId ? entries().filter((e) => e.taskId === x.taskId && isLive(e)).pop() : undefined;
  const e: Entry = { ...x, id: newRequestId(), requestId: newRequestId(), owner: ownerOf(), base: prev?.base ?? x.base, at: Date.now(), tries: isDown() ? 1 : 0, serverTries: 0 };
  change((l) => [...l, e]);
  void pump();
  return e;
}

export function removeEntry(id: string): void {
  change((l) => l.filter((e) => e.id !== id));
}

export function discardEntry(id: string): void {
  if (!isSending(id)) change((l) => drop(l, id));
}

export function holdEntry(id: string): void {
  patchEntry(id, { held: true });
}

/** 止めていたもの・送れなかったものを、もう一度送る。登録だけは、二重にならないよう同じ番号のまま送る */
export function resendEntry(id: string): void {
  const e = findEntry(id);
  if (!e) return;
  patchEntry(id, { held: false, error: undefined, errorCode: undefined, serverTries: 0, ...(e.action === 'tasks.create' ? {} : { requestId: newRequestId() }) });
  kick();
}

interface Hooks {
  /** 送れた。箱から出す前に呼ぶ。left は残りの件数 */
  sent: (e: Entry, result: unknown, left: number) => void;
  /** 受け付けられなかった。箱には理由を付けて残してある */
  failed: (e: Entry, message: string) => void;
  /** 通信できず、端末に残した（1件につき最初の1回） */
  deferred: (e: Entry) => void;
  /** 受け付けられなかったが、実はもう済んでいるときは結果を返す */
  recover: (e: Entry, err: ApiError) => Promise<unknown>;
  /** 箱が空になった */
  drained: () => void;
}
let hooks: Hooks;

let running = false;
let timer = 0;
let waits = 0;

function later(ms: number): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => void pump(), ms);
}

/** すぐ送ってみる（つながったとき・画面に戻ったとき） */
export function kick(): void {
  clearTimeout(timer);
  void pump();
}

/** 先頭から1件ずつ送る。送れなければ、間をあけてやり直す */
async function pump(): Promise<void> {
  if (running || !getToken() || !nextEntry(read(), ownerOf())) return;
  if (!navigator.onLine) {
    // つながったら online の合図で送る
    const e = nextEntry(read(), ownerOf())!;
    if (!e.tries) {
      patchEntry(e.id, { tries: 1 });
      hooks.deferred(e);
    }
    return later(retryDelay(3));
  }
  running = true;
  try {
    await alone(async () => {
      for (;;) {
        const e = nextEntry(read(true), ownerOf());
        if (!e || !getToken()) return;
        if (!(await sendOne(e))) return;
      }
    });
  } finally {
    running = false;
    sending = '';
    emit();
  }
}

/** 同じ端末で2つの画面を開いていても、送るのは片方だけにする */
async function alone(fn: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return fn();
  await navigator.locks.request(KEY, { ifAvailable: true }, async (lock) => {
    if (lock) return fn();
    later(retryDelay(0));
  });
}

async function sendOne(e: Entry): Promise<boolean> {
  sending = e.id;
  emit();
  let result: unknown;
  try {
    result = await call(e.action, e.versioned ? { ...e.payload, version: e.base } : e.payload, { write: true, requestId: e.requestId });
  } catch (x) {
    const err = x instanceof ApiError ? x : new ApiError('NETWORK', '通信できませんでした');
    sending = '';
    if (err.code === 'AUTH_REQUIRED') {
      // ログインし直したら送る。サーバーは「ログイン切れ」という返事も覚えているので、番号を変える（何も保存されていないので安全）
      patchEntry(e.id, { requestId: newRequestId() });
      return false;
    }
    if (err.code === 'NETWORK' || err.code === 'CONFIG') {
      patchEntry(e.id, { tries: e.tries + 1 });
      if (!e.tries) hooks.deferred(e);
      later(retryDelay(waits++));
      return false;
    }
    if (err.code === 'SERVER_ERROR' && e.serverTries < 2) {
      // 混み合っているときなど。少し待ってやり直す
      patchEntry(e.id, { serverTries: e.serverTries + 1 });
      later(3_000);
      return false;
    }
    const done = await hooks.recover(e, err).catch(() => undefined);
    if (done === undefined) {
      patchEntry(e.id, { error: err.message, errorCode: err.code });
      hooks.failed(findEntry(e.id) ?? e, err.message);
      return true;
    }
    result = done;
  }
  sending = '';
  waits = 0;
  const left = entries().filter((y) => y.id !== e.id && isLive(y)).length;
  hooks.sent(e, result, left);
  change((l) => advance(l, e, (result as { version?: unknown } | null)?.version).filter((y) => y.id !== e.id));
  if (!left) hooks.drained();
  return true;
}

export function startOutbox(owner: () => string, h: Hooks): void {
  ownerOf = owner;
  hooks = h;
  window.addEventListener('storage', (ev) => {
    if (ev.key !== KEY) return;
    cached = null;
    emit();
  });
  window.addEventListener('online', kick);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') kick();
  });
  onNet(() => {
    if (!isDown()) kick();
    emit();
  });
  kick();
}
