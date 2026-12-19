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
