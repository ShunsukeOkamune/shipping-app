// 管理者向け：担当者の追加・変更・無効化・PIN再発行。
import type { Deps } from '../core/deps';
import { isRole } from '../core/permissions';
import { generatePin, hashPin } from '../core/pin';
import { AppError, type Staff } from '../core/types';
import { revokeSessions, type AuthContext } from './auth';
import { revokePush } from './notices';
import { resyncStaffCalendar } from './selfCalendar';
import { toPublic } from './staffView';

function audit(deps: Deps, ctx: AuthContext | null, action: string, before: unknown, after: unknown) {
  deps.db.auditLog.insert({
    at: deps.now().toISOString(),
    who: ctx ? ctx.actor.id : 'editor', // editor＝GASのエディタから実行
    action,
    taskId: '',
    before: before === undefined ? '' : JSON.stringify(before),
    after: after === undefined ? '' : JSON.stringify(after),
  });
}

function validDepartments(deps: Deps, v: unknown): string[] {
  if (!Array.isArray(v)) throw new AppError('VALIDATION', '所属部門を選んでください');
  const ids = new Set(deps.db.departments.all().map((d) => d.id));
  const list = v.filter((x): x is string => typeof x === 'string' && ids.has(x));
  if (list.length !== v.length) throw new AppError('VALIDATION', '所属部門の指定が正しくありません');
  return Array.from(new Set(list));
}

function validName(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw new AppError('VALIDATION', '名前を入力してください');
  const name = v.trim();
  if (name.length > 40) throw new AppError('VALIDATION', '名前は40文字以内にしてください');
  return name;
}

function getStaff(deps: Deps, id: unknown): Staff {
  const s = typeof id === 'string' ? deps.db.staff.find((x) => x.id === id) : undefined;
  if (!s) throw new AppError('NOT_FOUND', '担当者が見つかりません');
  return s;
}

function checkVersion(s: Staff, version: unknown) {
  if (version !== undefined && version !== s.version) {
    throw new AppError(
      'CONFLICT',
      'ほかの人が先に変更しました。画面を読み込み直してからもう一度操作してください',
    );
  }
}

function nextStaffId(deps: Deps): string {
  let max = 0;
  for (const s of deps.db.staff.all()) {
    const n = Number(/^S(\d+)$/.exec(s.id)?.[1] ?? 0);
    if (n > max) max = n;
  }
  return `S${String(max + 1).padStart(3, '0')}`;
}

/** 管理者の一覧（無効な人も含む） */
export function listStaff(deps: Deps) {
  const now = deps.now();
  return deps.db.staff.all().map((s) => ({ ...toPublic(s, now), version: s.version }));
}

/** 担当者を追加し、最初のPINを1回だけ返す */
export function createStaff(deps: Deps, ctx: AuthContext | null, payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const name = validName(p.name);
  const departments = validDepartments(deps, p.departments);
  if (!isRole(p.role)) throw new AppError('VALIDATION', '役割を選んでください');
  if (deps.db.staff.find((s) => s.active && s.name === name)) {
    throw new AppError('VALIDATION', '同じ名前の担当者がすでにいます');
  }
  const now = deps.now().toISOString();
  const pin = generatePin(deps.crypto);
  const salt = deps.crypto.randomHex(16);
  const staff: Staff = {
    id: nextStaffId(deps),
    name,
    departments,
    role: p.role,
    pinHash: hashPin(deps.crypto, pin, salt, deps.pepper),
    pinSalt: salt,
    active: true,
    failedCount: 0,
    lockedUntil: '',
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  deps.db.staff.insert(staff);
  if (ctx) audit(deps, ctx, 'admin.staff.create', undefined, { id: staff.id, name, departments, role: p.role });
  return { staff: toPublic(staff, deps.now()), pin };
}

export function updateStaff(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const s = getStaff(deps, p.id);
  checkVersion(s, p.version);
  const name = validName(p.name);
  const departments = validDepartments(deps, p.departments);
  if (!isRole(p.role)) throw new AppError('VALIDATION', '役割を選んでください');
  if (s.id === ctx.staff.id && p.role !== 'admin') {
    throw new AppError('VALIDATION', '自分自身の管理者権限は外せません');
  }
  if (deps.db.staff.find((x) => x.id !== s.id && x.active && x.name === name)) {
    throw new AppError('VALIDATION', '同じ名前の担当者がすでにいます');
  }
  const patch = {
    name,
    departments,
    role: p.role,
    updatedAt: deps.now().toISOString(),
    version: s.version + 1,
  };
  deps.db.staff.update(s.id, patch);
  audit(
    deps,
    ctx,
    'admin.staff.update',
    { name: s.name, departments: s.departments, role: s.role },
    { name, departments, role: p.role },
  );
  if (p.role !== s.role) resyncStaffCalendar(deps, { ...s, ...patch });
  return { staff: { ...toPublic({ ...s, ...patch }, deps.now()), version: patch.version } };
}

/** 有効・無効の切り替え。無効にすると、その人のログインはすぐに切れる */
export function setStaffActive(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const s = getStaff(deps, p.id);
  checkVersion(s, p.version);
  if (typeof p.active !== 'boolean') throw new AppError('BAD_REQUEST', 'active の指定がありません');
  if (s.id === ctx.staff.id && !p.active) {
    throw new AppError('VALIDATION', '自分自身は無効にできません');
  }
  const patch = { active: p.active, updatedAt: deps.now().toISOString(), version: s.version + 1 };
  deps.db.staff.update(s.id, patch);
  let revoked = 0;
  if (!p.active) {
    revoked = revokeSessions(deps, s.id);
    revokePush(deps, s.id);
  }
  audit(deps, ctx, p.active ? 'admin.staff.enable' : 'admin.staff.disable', { active: s.active }, { active: p.active });
  // 無効にした人のカレンダーに、「関係者だけ」の予定を残さない
  if (p.active !== s.active) resyncStaffCalendar(deps, { ...s, ...patch });
  return { staff: { ...toPublic({ ...s, ...patch }, deps.now()), version: patch.version }, revoked };
}

/** PINを再発行する。ロックも解除し、その人のログインは切れる */
export function resetPin(deps: Deps, ctx: AuthContext | null, payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const s = getStaff(deps, p.id);
  const pin = generatePin(deps.crypto);
  const salt = deps.crypto.randomHex(16);
  const patch = {
    pinHash: hashPin(deps.crypto, pin, salt, deps.pepper),
    pinSalt: salt,
    failedCount: 0,
    lockedUntil: '',
    updatedAt: deps.now().toISOString(),
    version: s.version + 1,
  };
  deps.db.staff.update(s.id, patch);
  if (s.id !== ctx?.staff.id) {
    revokeSessions(deps, s.id);
    revokePush(deps, s.id);
  }
  audit(deps, ctx, 'admin.staff.resetPin', undefined, { id: s.id });
  return { staff: { ...toPublic({ ...s, ...patch }, deps.now()), version: patch.version }, pin };
}

/**
 * 管理者がPINを忘れてログインできないとき用（GASのエディタから実行する）。
 * 有効な管理者が1人ならその人、何人もいれば name で選ぶ。決められなければ names だけ返す。
 */
export function recoverAdminPin(deps: Deps, name: string): { names: string[]; result?: ReturnType<typeof resetPin> } {
  const admins = deps.db.staff.all().filter((s) => s.active && s.role === 'admin');
  const names = admins.map((s) => s.name);
  const hit = name ? admins.filter((s) => s.name === name) : admins;
  return hit.length === 1 ? { names, result: resetPin(deps, null, { id: hit[0].id }) } : { names };
}
