import { isLocked } from '../core/pin';
import type { Staff, StaffPublic } from '../core/types';

export function toPublic(s: Staff, now: Date): StaffPublic {
  return {
    id: s.id,
    name: s.name,
    departments: s.departments,
    role: s.role,
    active: s.active,
    locked: isLocked(s.lockedUntil, now),
  };
}
