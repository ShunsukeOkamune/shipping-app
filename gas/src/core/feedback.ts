// 不具合・要望の種類と、対応の状態（画面とサーバーで同じものを使う）。

export const FEEDBACK_KINDS = { bug: '不具合報告', improve: '改善希望', request: '機能追加希望', other: 'その他' } as const;
export type FeedbackKind = keyof typeof FEEDBACK_KINDS;

export const FEEDBACK_STATUSES = { open: '未対応', doing: '対応中', done: '対応済' } as const;
export type FeedbackStatus = keyof typeof FEEDBACK_STATUSES;

/** Feedback シートの1行 */
export interface Feedback {
  id: string;
  kind: FeedbackKind;
  body: string;
  /** 送った端末の種類と画面の版（不具合を調べるため） */
  device: string;
  staffId: string;
  status: FeedbackStatus;
  reply: string;
  createdAt: string;
  updatedAt: string;
}
