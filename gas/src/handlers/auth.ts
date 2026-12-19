// ログイン・ログアウト・セッションの確認。
import type { Deps } from '../core/deps';
import { afterFailure, isLocked, isValidPinFormat, verifyPin } from '../core/pin';
import { AppError, type Device, type Staff } from '../core/types';
import { toPublic } from './staffView';

export const SESSION_DAYS = 30;
/** モニター端末のセッション。端末は置きっぱなしなので長めにする */
export const MONITOR_SESSION_DAYS = 365;

/** 操作した人または端末。履歴の who に id を残す */
export interface Actor {
  id: string;
  name: string;
}

/**
 * ログイン中の相手。担当者なら staff、現場モニターなら device が入る。
 * device で入れるのは、ルートで monitor: true にした操作だけ。
 */
export interface AuthContext {
  staff: Staff;
  device: null;
  actor: Actor;
}
export interface DeviceContext {
  staff: null;
  device: Device;
  actor: Actor;
}
export type AnyContext = AuthContext | DeviceContext;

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

/**
 * トークンから担当者（allowDevice なら現場モニターも）を特定する。
 * 無効・期限切れ・担当者や端末が無効ならエラー。
 */
export function authenticate(deps: Deps, token: unknown): AuthContext;
export function authenticate(deps: Deps, token: unknown, allowDevice: true): AnyContext;
export function authenticate(deps: Deps, token: unknown, allowDevice = false): AnyContext {
  if (typeof token !== 'string' || !token) {
    throw new AppError('AUTH_REQUIRED', 'ログインしてください');
  }
  const hash = deps.crypto.sha256Hex(token);
  const session = deps.db.sessions.find((s) => s.tokenHash === hash);
  const now = deps.now();
  if (!session || new Date(session.expiresAt).getTime() <= now.getTime()) {
    throw new AppError('AUTH_REQUIRED', 'ログインの有効期限が切れました。もう一度ログインしてください');
  }
  if (session.deviceId) {
    const device = deps.db.devices.find((d) => d.id === session.deviceId);
    if (!device || !device.active) {
      throw new AppError('AUTH_REQUIRED', 'このモニター端末は使えなくなりました。管理者に確認してください');
    }
    if (!allowDevice) throw new AppError('FORBIDDEN', 'モニター端末ではこの操作はできません');
    return { staff: null, device, actor: { id: device.id, name: device.name } };
  }
  const staff = deps.db.staff.find((s) => s.id === session.staffId);
  if (!staff || !staff.active) {
    throw new AppError('AUTH_REQUIRED', 'このアカウントは使えなくなりました。管理者に確認してください');
  }
  return { staff, device: null, actor: { id: staff.id, name: staff.name } };
}

/** モニター端末の鍵でログインし、端末用のトークンを返す */
export function monitorLogin(deps: Deps, payload: unknown) {
  const p = (payload ?? {}) as { key?: unknown };
  if (typeof p.key !== 'string' || p.key.length < 20) {
    throw new AppError('AUTH_FAILED', 'モニター端末の鍵が正しくありません');
  }
  const keyHash = deps.crypto.sha256Hex(p.key);
  const device = deps.db.devices.find((d) => d.keyHash === keyHash);
  if (!device || !device.active) {
    throw new AppError('AUTH_FAILED', 'モニター端末の鍵が正しくないか、使えなくなっています。管理者に確認してください');
  }
  const now = deps.now();
  deps.db.sessions.remove((s) => new Date(s.expiresAt).getTime() <= now.getTime());
  const token = deps.crypto.randomHex(32);
  deps.db.sessions.insert({
    tokenHash: deps.crypto.sha256Hex(token),
    staffId: '',
    deviceId: device.id,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + MONITOR_SESSION_DAYS * 86_400_000).toISOString(),
  });
  return { token, device: { id: device.id, name: device.name, department: device.department } };
}

export function monitorMe(ctx: AnyContext) {
  if (!ctx.device) throw new AppError('FORBIDDEN', 'モニター端末ではありません');
  return { device: { id: ctx.device.id, name: ctx.device.name, department: ctx.device.department } };
}

/** 端末のセッションをすべて消す（端末の無効化・鍵の再発行のとき） */
export function revokeDeviceSessions(deps: Deps, deviceId: string): number {
  return deps.db.sessions.remove((s) => s.deviceId === deviceId);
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
  return deps.db.sessions.remove((s) => !!s.staffId && s.staffId === staffId);
}
