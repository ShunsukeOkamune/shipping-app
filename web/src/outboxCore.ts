// 未送信の箱（outbox）の決まりごと。画面や通信に依存しない部分だけを置き、gas/test/outbox.test.ts で確かめる。

/** 送る1件。端末（localStorage）に保存するので、文字や数だけでできている */
export interface Entry {
  id: string;
  /** サーバーが二重登録を見分ける番号。送り直しでも変えない */
  requestId: string;
  /** 登録した人（担当者の番号か、モニターなら device:番号）。ほかの人のログイン中には送らない */
  owner: string;
  action: string;
  payload: Record<string, unknown>;
  /** 対象のタスク。新規登録・並べ替え・報告は空 */
  taskId: string;
  /** 送る前の版（サーバーの値）。同じタスクの前の操作が送れるたびに進める */
  base: number;
  /** 送るときに version を付ける操作か（変更・削除） */
  versioned?: boolean;
  /** 送り終わるまで画面に重ねる内容 */
  patch?: Record<string, unknown>;
  /** 画面に出す名前と、何をしたか */
  label: string;
  what: string;
  /** 送れたときのお知らせ */
  done?: string;
  /** 入力画面に戻すための情報（新規登録・変更だけ） */
  form?: { route: string; values: Record<string, unknown>; learn?: unknown[] };
  at: number;
  /** 通信できずに待った回数・サーバーのエラーでやり直した回数 */
  tries: number;
  serverTries: number;
  /** 送ったが受け付けられなかった理由。本人が直すか消すまで残す */
  error?: string;
  errorCode?: string;
  /** 入力画面で直している途中。その間は送らない */
  held?: boolean;
}

/** これから送るもの */
export const isLive = (e: Entry): boolean => !e.error && !e.held;

/** 次に送る1件。押した順に送る */
export function nextEntry(list: Entry[], owner: string): Entry | undefined {
  return list.find((e) => e.owner === owner && isLive(e));
}

/**
 * sent が送れて、タスクの版が version になった。待っている同じタスクの操作の版を進める。
 * 版が1つより多く進んでいたら、間にほかの人の変更が入っている。そのときは進めず、サーバーに「ほかの人が変更した」と判断させる
 */
export function advance(list: Entry[], sent: Entry, version: unknown): Entry[] {
  if (!sent.taskId || typeof version !== 'number' || version > sent.base + 1) return list;
  return list.map((e) => (e.taskId === sent.taskId && e.id !== sent.id ? { ...e, base: Math.max(e.base, version) } : e));
}

/** 待っている操作を、押した順にタスクへ重ねる */
export function overlay<T extends { id: string }>(t: T, list: Entry[]): T {
  let out = t;
  for (const e of list) if (e.taskId === t.id && isLive(e) && e.patch) out = { ...out, ...e.patch };
  return out;
}

/** 1件をやめる。同じタスクへのあとの操作は、前の操作が済んでいる前提なので一緒にやめる */
export function discard(list: Entry[], id: string): Entry[] {
  const at = list.findIndex((e) => e.id === id);
  if (at < 0) return list;
  const { taskId } = list[at];
  return list.filter((e, i) => i !== at && !(i > at && taskId && e.taskId === taskId));
}

/** 送り直すまでの秒数。だんだん長くする */
export const retryDelay = (n: number): number => [5, 15, 30, 60][Math.min(n, 3)] * 1000;
