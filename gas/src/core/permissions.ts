// 役割ごとにできること。
import type { Role } from './types';

const RANK: Record<Role, number> = { staff: 1, lead: 2, admin: 3 };

/** role が required 以上の権限を持つか */
export function hasRole(role: Role, required: Role): boolean {
  return RANK[role] >= RANK[required];
}

export function isRole(v: unknown): v is Role {
  return v === 'admin' || v === 'lead' || v === 'staff';
}
