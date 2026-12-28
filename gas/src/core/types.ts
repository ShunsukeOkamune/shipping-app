// アプリ全体で使う型。GASに依存しない。

export type Role = 'admin' | 'lead' | 'staff';

/** 「共通」の部門。会社全体のタスク用で、「自分の部門だけ」にしていても全員に見える（2026-12-23） */
export const COMMON_DEPARTMENT = 'common';

export const ROLE_LABELS: Record<Role, string> = {
  admin: '管理者',
  lead: '主担当',
  staff: 'スタッフ',
};

export interface Staff {
  id: string;
  name: string;
  departments: string[];
  role: Role;
  pinHash: string;
  pinSalt: string;
  active: boolean;
  failedCount: number;
  lockedUntil: string; // ISO文字列。空ならロックなし
  createdAt: string;
  updatedAt: string;
  version: number;
  /** 「自分だけ」のタスクを出すカレンダーを共有する、本人のGoogleのアドレス。本人の画面にだけ出す */
  googleEmail?: string;
}

export interface Session {
  tokenHash: string; // トークンそのものは保存せず、ハッシュだけ持つ
  staffId: string;
  deviceId: string;
  createdAt: string;
  expiresAt: string;
}

export interface Department {
  id: string;
  name: string;
  color: string;
  sort: number;
  /** 登録画面で最初に選んでおく出荷方法（空は未定） */
  defaultShippingMethod?: string;
}

export interface ShippingMethod {
  id: string;
  name: string;
  sort: number;
  active: boolean;
}

/** 種別：受注・社内注文・業務タスク（画面の名前は workflow.ts の TYPE_LABELS） */
export type TaskType = 'order' | 'own' | 'work';

/**
 * 状態。シートには英字で持ち、画面で日本語にする。
 * todo=未着手 doing=作業中 done=作業完了 shipped=処理済（出荷のみ） cancelled=キャンセル
 * draft=仮登録（出荷予定日などが決まっていない注文。本登録すると未着手になる）
 */
export type TaskStatus = 'todo' | 'doing' | 'done' | 'shipped' | 'cancelled' | 'draft';

/** 共有範囲：空は全員、private は関係者だけ、self は自分だけ */
export type Visibility = '' | 'private' | 'self';

export function isVisibility(v: unknown): v is Visibility {
  return v === '' || v === 'private' || v === 'self';
}

export interface Task {
  id: string;
  type: TaskType;
  title: string;
  department: string;
  status: TaskStatus;
  /** 出荷予定日（作業タスクは予定日）。YYYY-MM-DD */
  shipDate: string;
  /** 作業タスクを作業中にした日。YYYY-MM-DD */
  startDate: string;
  deliveryDate: string;
  orderDate: string;
  /** 取引先（受注出荷のみ） */
  customerName: string;
  /** 送り先の名前（宛名）。住所・電話は持たない（現場モニターにも表示する） */
  shipToName: string;
  shippingMethod: string;
  /** 時間指定（ヤマト・佐川は「AM」「14-16」など、引取・配達は「10:30」など）。業務タスクは「何時まで」。空はなし */
  deliveryTime: string;
  /** 業務タスクの「何時から」（HH:MM）。空はなし。列がないころの行では undefined */
  startTime?: string;
  /** 共有範囲：空は全員、private は関係者だけ（登録した人・担当者・管理者）、self は登録した人だけ。業務タスクだけ */
  visibility?: Visibility;
  /** 並び順（core/workflow.ts の orderKey）。0 は登録した時刻の順 */
  sortKey: number;
  assignees: string[];
  channel: string;
  sourceLink: string;
  fieldNote: string;
  freeeOrderId: string;
  freeeDeliveryId: string;
  freeeSyncStatus: string;
  calendarEventId: string;
  createdBy: string;
  createdAt: string;
  completedBy: string;
  completedAt: string;
  updatedAt: string;
  version: number;
  /** 登録したときの送信の番号。電波がなく、あとで送り直したときに二重に登録しないため */
  requestId?: string;
}

export interface TaskItem {
  id: string;
  taskId: string;
  itemName: string;
  /** 入り量（例：5kg箱の 5）。0 は未入力 */
  packSize: number;
  unit: string;
  /** 数量（入り量があれば箱などの数、なければ単位の数） */
  quantity: number;
  packageCount: number;
  spare: number;
  freeeOrderLineId: string;
}

export interface Device {
  id: string;
  name: string;
  department: string;
  keyHash: string;
  active: boolean;
  createdAt: string;
}

export interface AuditEntry {
  at: string;
  who: string;
  action: string;
  taskId: string;
  before: string;
  after: string;
}

/** 画面に返してよい担当者の情報（PINのハッシュなどは含めない） */
export interface StaffPublic {
  id: string;
  name: string;
  departments: string[];
  role: Role;
  active: boolean;
  locked: boolean;
}

export interface ApiRequest {
  action: string;
  token?: string;
  payload?: unknown;
  clientRequestId?: string;
}

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNKNOWN_ACTION'
  | 'AUTH_REQUIRED'
  | 'AUTH_FAILED'
  | 'LOCKED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VALIDATION'
  | 'SERVER_ERROR';

export interface ApiError {
  code: ErrorCode;
  message: string;
}

export interface ApiResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: ApiError;
}

/** 処理の途中で投げる、利用者に見せてよいエラー */
export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}
