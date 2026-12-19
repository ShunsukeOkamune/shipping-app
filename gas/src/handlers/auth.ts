// ログイン・ログアウト・セッションの確認。
import type { Deps } from '../core/deps';
import { afterFailure, isLocked, isValidPinFormat, verifyPin } from '../core/pin';
import { AppError, type Staff } from '../core/types';
import { toPublic } from './staffView';

export const SESSION_DAYS = 30;

export interface AuthContext {
  staff: Staff;
}

export function staffList(deps: Deps) {
  return deps.db.staff
    .all()
    .filter((s) => s.active)
    .map((s) => ({ id: s.id, name: s.name, departments: s.departments }));
}

export function login(deps: Deps, payload: unknown) {
  const p = (payload ?? {}) as { staffId?: unknown; pin?: unknown };
  if (typeof p.staffId !== 'string' || !isValidPinFormat(p.pin)) {
    throw new AppError('AUTH_FAILED', '名前かPINが正しくありません');
  }
  const now = deps.now();
  const staff = deps.db.staff.find((s) => s.id === p.staffId);
  if (!staff || !staff.active) {
    throw new AppError('AUTH_FAILED', '名前かPINが正しくありません');
  }
  if (isLocked(staff.lockedUntil, now)) {
    throw new AppError(
      'LOCKED',
      'PINを続けて間違えたため、しばらくログインできません。15分ほど待ってからもう一度お試しください',
    );
  }
  if (!verifyPin(deps.crypto, p.pin, staff.pinSalt, deps.pepper, staff.pinHash)) {
    const f = afterFailure(staff.failedCount, now);
    deps.db.staff.update(staff.id, f);
    if (f.lockedUntil) {
      throw new AppError(
        'LOCKED',
        'PINを5回間違えたため、15分間ログインできません。分からない場合は管理者に再発行を頼んでください',
      );
    }
    throw new AppError('AUTH_FAILED', '名前かPINが正しくありません');
  }

  if (staff.failedCount !== 0 || staff.lockedUntil) {
    deps.db.staff.update(staff.id, { failedCount: 0, lockedUntil: '' });
  }
  // 期限切れのセッションはついでに掃除する
  deps.db.sessions.remove((s) => new Date(s.expiresAt).getTime() <= now.getTime());

  const token = deps.crypto.randomHex(32);
  deps.db.sessions.insert({
    tokenHash: deps.crypto.sha256Hex(token),
    staffId: staff.id,
    deviceId: '',
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString(),
  });
  return { token, staff: toPublic(staff, now) };
}

/** トークンから担当者を特定する。無効・期限切れ・担当者が無効ならエラー */
export function authenticate(deps: Deps, token: unknown): AuthContext {
  if (typeof token !== 'string' || !token) {
    throw new AppError('AUTH_REQUIRED', 'ログインしてください');
  }
  const hash = deps.crypto.sha256Hex(token);
  const session = deps.db.sessions.find((s) => s.tokenHash === hash);
  const now = deps.now();
  if (!session || !session.staffId || new Date(session.expiresAt).getTime() <= now.getTime()) {
    throw new AppError('AUTH_REQUIRED', 'ログインの有効期限が切れました。もう一度ログインしてください');
  }
  const staff = deps.db.staff.find((s) => s.id === session.staffId);
  if (!staff || !staff.active) {
    throw new AppError('AUTH_REQUIRED', 'このアカウントは使えなくなりました。管理者に確認してください');
  }
  return { staff };
}

export function logout(deps: Deps, token: unknown) {
  if (typeof token === 'string' && token) {
    const hash = deps.crypto.sha256Hex(token);
    deps.db.sessions.remove((s) => s.tokenHash === hash);
  }
  return {};
}

export function me(deps: Deps, ctx: AuthContext) {
  return { staff: toPublic(ctx.staff, deps.now()) };
}

/** 担当者のセッションをすべて消す（無効化・PIN再発行のとき） */
export function revokeSessions(deps: Deps, staffId: string): number {
  return deps.db.sessions.remove((s) => s.staffId === staffId);
}
