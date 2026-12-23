// 役割ごとにできること。
import type { Role, Task } from './types';

const RANK: Record<Role, number> = { staff: 1, lead: 2, admin: 3 };

/** role が required 以上の権限を持つか */
export function hasRole(role: Role, required: Role): boolean {
  return RANK[role] >= RANK[required];
}

/**
 * そのタスクを見られるか（2026-12-23 岡宗さんの指示）。
 * 「関係者だけ」は、登録した人・担当者・管理者だけ。「自分だけ」は登録した人だけで、管理者にも見せない。現場モニター（staff が null）には出さない
 */
export function canSee(t: Pick<Task, 'visibility' | 'createdBy' | 'assignees'>, staff: { id: string; role: Role } | null): boolean {
  if (!t.visibility) return true;
  if (t.visibility === 'self') return !!staff && t.createdBy === staff.id;
  return !!staff && (staff.role === 'admin' || t.createdBy === staff.id || t.assignees.includes(staff.id));
}

export function isRole(v: unknown): v is Role {
  return v === 'admin' || v === 'lead' || v === 'staff';
}
