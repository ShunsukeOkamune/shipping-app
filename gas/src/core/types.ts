// アプリ全体で使う型。GASに依存しない。

export type Role = 'admin' | 'lead' | 'staff';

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
}

export interface ShippingMethod {
  id: string;
  name: string;
  sort: number;
  active: boolean;
}

/** 種別：受注出荷・自社出荷・作業タスク */
export type TaskType = 'order' | 'own' | 'work';

/**
 * 状態。シートには英字で持ち、画面で日本語にする。
 * review=要確認 confirmed=受注確定 preparing=準備中 packed=梱包済 shipped=発送済
 * todo=未着手 doing=作業中 done=完了 cancelled=キャンセル
 */
export type TaskStatus =
  | 'review'
  | 'confirmed'
  | 'preparing'
  | 'packed'
  | 'shipped'
  | 'todo'
  | 'doing'
  | 'done'
  | 'cancelled';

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
  customerName: string;
  shipTo: string;
  shippingMethod: string;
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
}

export interface TaskItem {
  id: string;
  taskId: string;
  itemName: string;
  quantity: number;
  unit: string;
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
